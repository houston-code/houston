import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { evaluate, evaluateIf, type Value } from './test/actions-expression'

/**
 * What each caller of the shared alert (alert-on-failure.yml) reports for the ways its jobs
 * can end. The case that motivated this: a matrix job with a leg GitHub never gave a runner
 * reports `abandoned`, not `failure`, so a caller checking only for `failure` told the alert
 * the run was green while the run itself ended red, and nobody heard about it.
 *
 * eval-live.yml is left out: it reports per leg with its own rules, which
 * eval-live-workflow.test.ts covers.
 */
const workflows = resolve(dirname(fileURLToPath(import.meta.url)), '../../.github/workflows')

const callers = readdirSync(workflows)
  .filter((f) => f.endsWith('.yml') && f !== 'eval-live.yml')
  .flatMap((file) => {
    const doc = load(readFileSync(resolve(workflows, file), 'utf8')) as any
    return Object.entries(doc.jobs as Record<string, any>)
      .filter(([, job]) => job.uses === './.github/workflows/alert-on-failure.yml')
      .map(([name, job]) => ({ label: `${file} ${name}`, job }))
  })

/**
 * The alert's `if:` and `failed` input for a run whose `needs` ended with these results. They
 * go to the job's real needs in order (any it has left over were skipped), and past those to
 * made-up names, so a caller that names its needs one by one is read the same way as one that
 * checks `needs.*`.
 */
function report(job: any, results: string[] | Record<string, string>): { runs: boolean; failed: Value } {
  const names: string[] = [job.needs ?? []].flat()
  const byName = Array.isArray(results)
    ? Object.fromEntries(results.map((result, i) => [names[i] ?? `job${i}`, result]))
    : results
  const needs = Object.fromEntries(
    [...new Set([...names, ...Object.keys(byName)])].map((name) => [name, { result: byName[name] ?? 'skipped' }]),
  )
  const event_name = String(job.if).includes("'schedule'") ? 'schedule' : 'push'
  const ctx = { contexts: { needs, github: { event_name }, inputs: {} } }
  return { runs: evaluateIf(job.if, ctx), failed: evaluate(job.with.failed, ctx) }
}

describe('callers of the shared alert', () => {
  it('finds every caller', () => {
    expect(callers.map((c) => c.label).sort()).toEqual([
      'ci-heal.yml alert',
      'ci.yml alert',
      'dependabot-digest.yml alert',
      'memory-soak.yml alert',
      'model-drift.yml alert',
      'native-vuln-scan.yml alert',
      'provider-canary.yml alert',
    ])
  })

  describe.each(callers)('$label', ({ job }) => {
    it('reports green when every job succeeded or was skipped', () => {
      expect(report(job, ['success', 'skipped'])).toEqual({ runs: true, failed: false })
    })

    it('reports failed when a job failed', () => {
      expect(report(job, ['success', 'failure'])).toEqual({ runs: true, failed: true })
    })

    it('reports failed when a matrix leg never got a runner (`abandoned`)', () => {
      expect(report(job, ['success', 'abandoned', 'skipped'])).toEqual({ runs: true, failed: true })
    })

    it('stays out of a cancelled run, which is neither red nor green', () => {
      expect(report(job, ['success', 'cancelled']).runs).toBe(false)
    })
  })
})

/**
 * ci.yml's post-merge run refreshes the build caches. Its macOS leg often gets no runner when
 * the hosted pool is full, which breaks nothing, so that alone must not file an issue; any
 * other job's `abandoned`, or a cache leg that ran and failed, still does.
 */
describe('ci.yml alert', () => {
  const { job } = callers.find((c) => c.label === 'ci.yml alert')!
  const needs: string[] = job.needs

  it('stays green when only a warm-caches leg never got a runner', () => {
    expect(report(job, { test: 'success', plan: 'success', 'warm-caches': 'abandoned' })).toEqual({
      runs: true,
      failed: false,
    })
  })

  it('reports failed when a warm-caches leg ran and failed', () => {
    expect(report(job, { test: 'success', 'warm-caches': 'failure' }).failed).toBe(true)
  })

  it.each(needs.filter((n) => n !== 'warm-caches'))('reports failed when `%s` was abandoned', (name) => {
    expect(report(job, { [name]: 'abandoned', 'warm-caches': 'success' }).failed).toBe(true)
  })

  it('reports failed when another job was abandoned alongside warm-caches', () => {
    expect(report(job, { build: 'abandoned', 'warm-caches': 'abandoned' }).failed).toBe(true)
  })
})

/**
 * A soak leg GitHub never gave a runner is run once more. The alert follows the retry: an
 * issue for a run whose every leg passed in the end would report a memory regression that
 * isn't there.
 */
describe('memory-soak.yml alert', () => {
  const { job } = callers.find((c) => c.label === 'memory-soak.yml alert')!
  const lost = { soak: 'abandoned', 'soak-retry-plan': 'success' }

  it('stays green when the leg that got no runner passed on its retry', () => {
    expect(report(job, { ...lost, 'soak-retry': 'success' })).toEqual({ runs: true, failed: false })
  })

  it.each(['failure', 'abandoned'])('reports failed when the retry ended in `%s`', (result) => {
    expect(report(job, { ...lost, 'soak-retry': result })).toEqual({ runs: true, failed: true })
  })

  it('reports failed when a leg failed and nothing was retried', () => {
    expect(report(job, { soak: 'failure', 'soak-retry-plan': 'success', 'soak-retry': 'skipped' }).failed).toBe(true)
  })

  it('reports failed when the retry could not be planned', () => {
    expect(report(job, { soak: 'abandoned', 'soak-retry-plan': 'failure' }).failed).toBe(true)
  })
})
