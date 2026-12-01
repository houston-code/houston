import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import type { AppSettings, ApprovalPolicy, SandboxStatus } from '@shared/types'
import type {
  AgentEvent,
  AgentRunRequest,
  ChatMessage,
  ElicitationResult,
  PlanDecision,
  ReasoningEffort
} from '@shared/agent'
import { loadProjectConfig } from './agent/projectConfig'
import {
  HEADLESS_EXIT,
  HEADLESS_SCHEMA_VERSION,
  HEADLESS_SIGNAL_EXIT,
  type HeadlessSignal,
  headlessExitCode,
  headlessOverrides,
  parseHeadlessArgs,
  resolveHeadlessModel,
  runHeadless,
  unconfinedShellWarning,
  type HeadlessDeps,
  type HeadlessOptions,
  type HeadlessResult,
  type HeadlessStatus
} from './headless'

describe('parseHeadlessArgs', () => {
  it('returns null without a prompt flag (GUI launch)', () => {
    expect(parseHeadlessArgs(['node', 'app'], '/cwd')).toBeNull()
  })

  it('parses -p and defaults to plan policy and the given cwd', () => {
    const o = parseHeadlessArgs(['node', 'app', '-p', 'do it'], '/here')
    expect(o).toMatchObject({ prompt: 'do it', cwd: '/here', approvalPolicy: 'plan', json: false })
  })

  it('parses long flags and --flag=value form', () => {
    const o = parseHeadlessArgs(
      ['--prompt=fix bug', '--cwd', '/proj', '--provider', 'openai', '--model=gpt', '--json'],
      '/d'
    )
    expect(o).toEqual({
      prompt: 'fix bug',
      cwd: '/proj',
      providerId: 'openai',
      model: 'gpt',
      approvalPolicy: 'plan',
      onApproval: 'deny',
      allowShellNetwork: false,
      json: true,
      continueSession: false,
      resumeId: undefined
    })
  })

  it('parses --continue and --resume <id>', () => {
    expect(parseHeadlessArgs(['-p', 'x'], '/d')).toMatchObject({ continueSession: false, resumeId: undefined })
    expect(parseHeadlessArgs(['-p', 'x', '--continue'], '/d')?.continueSession).toBe(true)
    expect(parseHeadlessArgs(['-p', 'x', '--resume', 'conv-9'], '/d')?.resumeId).toBe('conv-9')
    expect(parseHeadlessArgs(['-p', 'x', '--resume=conv-9'], '/d')?.resumeId).toBe('conv-9')
  })

  it('honors --full-auto and a valid --approval, rejecting an invalid one as a usage error', () => {
    expect(parseHeadlessArgs(['-p', 'x', '--full-auto'], '/d')?.approvalPolicy).toBe('full-auto')
    expect(parseHeadlessArgs(['-p', 'x', '--approval', 'auto-edit'], '/d')?.approvalPolicy).toBe(
      'auto-edit'
    )
    expect(parseHeadlessArgs(['-p', 'x', '--approval', 'auto-edit'], '/d')).not.toHaveProperty('usageError')
    const bogus = parseHeadlessArgs(['-p', 'x', '--approval', 'bogus'], '/d')!
    expect(bogus.approvalPolicy).toBe('plan')
    expect(bogus.usageError).toBe('--approval must be one of plan, ask, auto-edit, full-auto (got "bogus")')
    // A near miss doesn't silently run read-only and exit 0.
    expect(parseHeadlessArgs(['-p', 'x', '--approval=fullauto'], '/d')?.usageError).toMatch(/^--approval must be/)
    expect(parseHeadlessArgs(['-p', 'x', '--approval'], '/d')?.usageError).toContain('(got nothing)')
  })

  it('exits with a usage error before any run on a bad --approval', async () => {
    let started = false
    const { d, err } = deps([], {
      startRun: async () => {
        started = true
      }
    })
    const code = await runHeadless(parseHeadlessArgs(['-p', 'x', '--approval', 'fullauto'], '/d')!, d)
    expect(code).toBe(HEADLESS_EXIT.usage)
    expect(started).toBe(false)
    expect(err.join('')).toContain('--approval must be one of')
  })

  it('resolves a relative --cwd / -C against the starting folder', () => {
    const base = resolvePath('/base')
    expect(parseHeadlessArgs(['-p', 'x', '-C', 'sub'], base)?.cwd).toBe(resolvePath(base, 'sub'))
    expect(parseHeadlessArgs(['-p', 'x', '--cwd=../up'], base)?.cwd).toBe(resolvePath(base, '../up'))
    expect(parseHeadlessArgs(['-p', 'x', '--cwd', '.'], base)?.cwd).toBe(base)
    // An absolute folder is kept as given.
    expect(parseHeadlessArgs(['-p', 'x', '-C', '/proj'], base)?.cwd).toBe('/proj')
  })

  it('ignores unknown tokens like the binary/app path', () => {
    const o = parseHeadlessArgs(['/Applications/Houston.app/...', '-p', 'hi'], '/d')
    expect(o?.prompt).toBe('hi')
  })

  it('defaults --on-approval to deny for gating policies and allow under full-auto', () => {
    expect(parseHeadlessArgs(['-p', 'x'], '/d')?.onApproval).toBe('deny')
    expect(parseHeadlessArgs(['-p', 'x', '--approval', 'ask'], '/d')?.onApproval).toBe('deny')
    expect(parseHeadlessArgs(['-p', 'x', '--approval', 'auto-edit'], '/d')?.onApproval).toBe('deny')
    expect(parseHeadlessArgs(['-p', 'x', '--full-auto'], '/d')?.onApproval).toBe('allow')
    expect(parseHeadlessArgs(['-p', 'x', '--approval', 'full-auto'], '/d')?.onApproval).toBe('allow')
  })

  it('honors an explicit --on-approval over the policy default, regardless of flag order', () => {
    expect(parseHeadlessArgs(['-p', 'x', '--on-approval', 'allow'], '/d')?.onApproval).toBe('allow')
    expect(parseHeadlessArgs(['-p', 'x', '--on-approval=fail'], '/d')?.onApproval).toBe('fail')
    // Explicit deny survives a later --full-auto (and vice versa) — the flag is
    // resolved after parsing, not positionally.
    expect(parseHeadlessArgs(['-p', 'x', '--on-approval', 'deny', '--full-auto'], '/d')?.onApproval).toBe('deny')
    expect(parseHeadlessArgs(['-p', 'x', '--full-auto', '--on-approval', 'deny'], '/d')?.onApproval).toBe('deny')
  })

  it('fails closed (deny) on an unrecognized --on-approval value, even under full-auto', () => {
    // Falling back to the policy default would make a typo fail OPEN under
    // --full-auto (silently allow); an explicit-but-bogus value must deny.
    expect(parseHeadlessArgs(['-p', 'x', '--full-auto', '--on-approval', 'bogus'], '/d')?.onApproval).toBe('deny')
  })

  it('sets none of the run overrides when their flags are absent', () => {
    const o = parseHeadlessArgs(['-p', 'x'], '/d')!
    expect(o).not.toHaveProperty('effort')
    expect(o).not.toHaveProperty('maxTurns')
    expect(o).not.toHaveProperty('maxCostUsd')
    expect(o).not.toHaveProperty('verifyCommand')
    expect(o).not.toHaveProperty('usageError')
    expect(o).not.toHaveProperty('promptFromStdin')
    expect(headlessOverrides(o)).toBeUndefined()
  })

  describe('--effort', () => {
    it('accepts every reasoning effort, in both flag forms', () => {
      for (const effort of ['off', 'low', 'medium', 'high', 'xhigh']) {
        expect(parseHeadlessArgs(['-p', 'x', '--effort', effort], '/d')?.effort).toBe(effort)
        expect(parseHeadlessArgs(['-p', 'x', `--effort=${effort}`], '/d')?.effort).toBe(effort)
      }
    })

    it('reports an unknown or missing effort as a usage error', () => {
      const bogus = parseHeadlessArgs(['-p', 'x', '--effort', 'max'], '/d')!
      expect(bogus.effort).toBeUndefined()
      expect(bogus.usageError).toBe('--effort must be one of off, low, medium, high, xhigh (got "max")')
      expect(parseHeadlessArgs(['-p', 'x', '--effort=HIGH'], '/d')?.usageError).toMatch(/^--effort must be/)
      expect(parseHeadlessArgs(['-p', 'x', '--effort'], '/d')?.usageError).toContain('(got nothing)')
    })
  })

  describe('--max-turns', () => {
    it('accepts a whole number of at least 1', () => {
      expect(parseHeadlessArgs(['-p', 'x', '--max-turns', '1'], '/d')?.maxTurns).toBe(1)
      expect(parseHeadlessArgs(['-p', 'x', '--max-turns=250'], '/d')?.maxTurns).toBe(250)
    })

    it('reports zero, negatives, fractions, words, and a missing value as usage errors', () => {
      for (const v of ['0', '000', '-3', '1.5', '1e3', 'ten', '', ' 5', '99999999999999999999']) {
        const o = parseHeadlessArgs(['-p', 'x', `--max-turns=${v}`], '/d')!
        expect(o.maxTurns, v).toBeUndefined()
        expect(o.usageError, v).toMatch(/^--max-turns must be a whole number of at least 1/)
      }
      expect(parseHeadlessArgs(['-p', 'x', '--max-turns'], '/d')?.usageError).toContain('(got nothing)')
    })
  })

  describe('--max-cost', () => {
    it('accepts a positive dollar amount', () => {
      expect(parseHeadlessArgs(['-p', 'x', '--max-cost', '2'], '/d')?.maxCostUsd).toBe(2)
      expect(parseHeadlessArgs(['-p', 'x', '--max-cost=0.25'], '/d')?.maxCostUsd).toBe(0.25)
    })

    it('reports zero, negatives, non-numbers, and a missing value as usage errors', () => {
      for (const v of ['0', '-1', 'abc', '', '   ', '$5', 'Infinity', 'NaN']) {
        const o = parseHeadlessArgs(['-p', 'x', `--max-cost=${v}`], '/d')!
        expect(o.maxCostUsd, v).toBeUndefined()
        expect(o.usageError, v).toMatch(/^--max-cost must be a positive amount in US dollars/)
      }
      expect(parseHeadlessArgs(['-p', 'x', '--max-cost'], '/d')?.usageError).toContain('(got nothing)')
    })
  })

  describe('--verify', () => {
    it('takes the command verbatim', () => {
      expect(parseHeadlessArgs(['-p', 'x', '--verify', 'npm test -- --run'], '/d')?.verifyCommand).toBe(
        'npm test -- --run'
      )
      expect(parseHeadlessArgs(['-p', 'x', '--verify=make check'], '/d')?.verifyCommand).toBe('make check')
    })

    it('reports an empty or missing command as a usage error', () => {
      for (const argv of [['--verify'], ['--verify', ''], ['--verify=  ']]) {
        const o = parseHeadlessArgs(['-p', 'x', ...argv], '/d')!
        expect(o.verifyCommand).toBeUndefined()
        expect(o.usageError).toBe('--verify needs a command to run, like --verify "npm test"')
      }
    })
  })

  it('keeps the first bad flag value when several are wrong', () => {
    const o = parseHeadlessArgs(['-p', 'x', '--max-turns', 'lots', '--effort', 'max'], '/d')!
    expect(o.usageError).toMatch(/^--max-turns/)
  })

  it('maps the flags onto run overrides', () => {
    const o = parseHeadlessArgs(
      ['-p', 'x', '--effort', 'high', '--max-turns', '12', '--max-cost', '1.5', '--verify', 'npm test'],
      '/d'
    )!
    expect(headlessOverrides(o)).toEqual({
      reasoningEffort: 'high',
      maxIterations: 12,
      // A hard cap for the run, not the one-time reminder.
      maxCostUsd: 1.5,
      verifyCommand: 'npm test'
    })
    expect(headlessOverrides(parseHeadlessArgs(['-p', 'x', '--effort', 'off'], '/d')!)).toEqual({
      reasoningEffort: 'off'
    })
  })

  it('turns memory off for the run with --no-memory, which takes no value', () => {
    const o = parseHeadlessArgs(['-p', 'x', '--no-memory'], '/d')!
    expect(o.noMemory).toBe(true)
    expect(headlessOverrides(o)).toEqual({ memoryEnabled: false })
    expect(parseHeadlessArgs(['-p', 'x'], '/d')!.noMemory).toBeUndefined()
    expect(parseHeadlessArgs(['-p', 'x', '--no-memory=false'], '/d')!.usageError).toMatch(/^--no-memory takes no value/)
    expect(parseHeadlessArgs(['--no-memory', '-p', 'x'], '/d')!.noMemory).toBe(true)
  })

  describe('prompt from stdin', () => {
    it('reads stdin for `-p -`, piped or not', () => {
      for (const stdinPiped of [true, false]) {
        const o = parseHeadlessArgs(['-p', '-', '--json'], '/d', { stdinPiped })
        expect(o).toMatchObject({ prompt: '', promptFromStdin: true, json: true })
      }
      expect(parseHeadlessArgs(['--prompt=-'], '/d')?.promptFromStdin).toBe(true)
    })

    it('reads a piped stdin for a -p with no value', () => {
      expect(parseHeadlessArgs(['-p'], '/d', { stdinPiped: true })).toMatchObject({ prompt: '', promptFromStdin: true })
      expect(parseHeadlessArgs(['-p', ''], '/d', { stdinPiped: true })?.promptFromStdin).toBe(true)
      // Nothing piped: still no prompt, so no headless run.
      expect(parseHeadlessArgs(['-p'], '/d', { stdinPiped: false })).toBeNull()
    })

    it('does not swallow the next flag as the prompt', () => {
      const o = parseHeadlessArgs(['-p', '--json', '--full-auto'], '/d', { stdinPiped: true })
      expect(o).toMatchObject({ prompt: '', promptFromStdin: true, json: true, approvalPolicy: 'full-auto' })
      expect(parseHeadlessArgs(['-p', '--max-turns', '3'], '/d', { stdinPiped: true })?.maxTurns).toBe(3)
      // A prompt that is not one of the flags is still a prompt.
      expect(parseHeadlessArgs(['-p', '-v is broken', '--json'], '/d')?.prompt).toBe('-v is broken')
    })

    it('prefers a prompt on the command line over a piped stdin', () => {
      const o = parseHeadlessArgs(['-p', 'fix it'], '/d', { stdinPiped: true, bareStdinPrompt: true })!
      expect(o.prompt).toBe('fix it')
      expect(o.promptFromStdin).toBeUndefined()
    })

    it('reads a piped stdin with no -p only when the host opts in', () => {
      // Desktop binary: a bare launch is the window, whatever stdin holds.
      expect(parseHeadlessArgs(['--json'], '/d', { stdinPiped: true })).toBeNull()
      // Standalone CLI: a bare `houston` in a pipe is a one-shot run.
      expect(parseHeadlessArgs(['--json'], '/d', { stdinPiped: true, bareStdinPrompt: true })).toMatchObject({
        promptFromStdin: true,
        json: true
      })
      expect(parseHeadlessArgs([], '/d', { stdinPiped: false, bareStdinPrompt: true })).toBeNull()
    })
  })

  it('grants shell network only on an explicit --allow-shell-network', () => {
    expect(parseHeadlessArgs(['-p', 'x'], '/d')?.allowShellNetwork).toBe(false)
    expect(
      parseHeadlessArgs(['-p', 'x', '--approval', 'auto-edit', '--allow-shell-network'], '/d')?.allowShellNetwork
    ).toBe(true)
    // Approving calls is not the grant: plain "Allow" runs shell offline interactively too.
    expect(
      parseHeadlessArgs(['-p', 'x', '--approval', 'ask', '--on-approval', 'allow'], '/d')?.allowShellNetwork
    ).toBe(false)
    // A stdin prompt still sees the flag rather than taking it as the prompt text.
    expect(parseHeadlessArgs(['-p', '--allow-shell-network'], '/d', { stdinPiped: true })).toMatchObject({
      promptFromStdin: true,
      allowShellNetwork: true
    })
  })

  it('reports a value on --allow-shell-network as a usage error, never a grant', () => {
    for (const v of ['false', 'true', '']) {
      const o = parseHeadlessArgs(['-p', 'x', `--allow-shell-network=${v}`], '/d')!
      expect(o.allowShellNetwork, v).toBe(false)
      expect(o.usageError, v).toBe('--allow-shell-network takes no value; pass it on its own')
    }
  })
})

const settings = (over: Partial<AppSettings> = {}): AppSettings =>
  ({
    schemaVersion: 1,
    providers: [
      { id: 'anthropic', requiresKey: true, hasKey: true, models: [{ id: 'claude' }], defaultModel: 'claude' },
      { id: 'ollama', requiresKey: false, hasKey: false, models: [{ id: 'llama' }] }
    ],
    selected: null,
    approvalPolicy: 'ask',
    recentWorkspaces: [],
    ...over
  }) as unknown as AppSettings

describe('resolveHeadlessModel', () => {
  it("prefers a resumed chat's model over the saved selection when no flag is given", () => {
    const s = settings({ selected: { providerId: 'anthropic', model: 'claude' } })
    expect(resolveHeadlessModel(s, {}, { providerId: 'ollama', model: 'llama' })).toEqual({
      providerId: 'ollama',
      model: 'llama'
    })
    // An explicit flag still wins, and a provider that is gone falls through.
    expect(resolveHeadlessModel(s, { providerId: 'anthropic' }, { providerId: 'ollama', model: 'llama' })).toEqual({
      providerId: 'anthropic',
      model: 'claude'
    })
    expect(resolveHeadlessModel(s, { model: 'opus' }, { providerId: 'ollama', model: 'llama' })).toEqual({
      providerId: 'anthropic',
      model: 'opus'
    })
    expect(resolveHeadlessModel(s, {}, { providerId: 'gone', model: 'x' })).toEqual({
      providerId: 'anthropic',
      model: 'claude'
    })
  })

  it('uses an explicit provider + model', () => {
    expect(resolveHeadlessModel(settings(), { providerId: 'anthropic', model: 'opus' })).toEqual({
      providerId: 'anthropic',
      model: 'opus'
    })
  })

  it('errors on an unknown explicit provider', () => {
    expect(resolveHeadlessModel(settings(), { providerId: 'nope' })).toHaveProperty('error')
  })

  it('falls back to settings.selected', () => {
    const s = settings({ selected: { providerId: 'ollama', model: 'llama' } })
    expect(resolveHeadlessModel(s, {})).toEqual({ providerId: 'ollama', model: 'llama' })
  })

  it('falls back to the first ready provider', () => {
    expect(resolveHeadlessModel(settings(), {})).toEqual({ providerId: 'anthropic', model: 'claude' })
  })

  it('errors when nothing is configured', () => {
    const s = settings({ providers: [], selected: null })
    const result = resolveHeadlessModel(s, {})
    expect(result).toHaveProperty('error')
    // Host-neutral: shared with the standalone CLI, so it must not say "the app".
    const error = (result as { error: string }).error
    expect(error).not.toMatch(/in the app/i)
    expect(error).toContain('--provider')
  })

  it('errors up front when an explicit provider needs a key but has none', () => {
    const s = settings({
      providers: [{ id: 'openrouter', requiresKey: true, hasKey: false, models: [{ id: 'x' }] }]
    } as Partial<AppSettings>)
    const result = resolveHeadlessModel(s, { providerId: 'openrouter', model: 'x' })
    expect(result).toHaveProperty('error')
    const error = (result as { error: string }).error
    // Actionable: names the env var, not the raw provider failure.
    expect(error).toContain('OPENROUTER_API_KEY')
    expect(error).not.toMatch(/x-api-key/i)
  })

  it('errors when the saved selection points at a keyless provider', () => {
    const s = settings({
      providers: [{ id: 'anthropic', requiresKey: true, hasKey: false, models: [{ id: 'claude' }] }],
      selected: { providerId: 'anthropic', model: 'claude' }
    } as Partial<AppSettings>)
    const result = resolveHeadlessModel(s, {})
    expect(result).toHaveProperty('error')
    expect((result as { error: string }).error).toContain('ANTHROPIC_API_KEY')
  })

  it('still resolves when a keyless provider does not require a key', () => {
    const s = settings({
      providers: [{ id: 'ollama', requiresKey: false, hasKey: false, models: [{ id: 'llama' }] }],
      selected: { providerId: 'ollama', model: 'llama' }
    } as Partial<AppSettings>)
    expect(resolveHeadlessModel(s, {})).toEqual({ providerId: 'ollama', model: 'llama' })
  })

  // `recoverable` tells the TUI whether to open /login (missing key / nothing set up)
  // or just report a usage error (bad flag). Headless prints either way.
  it('marks a missing key and an unconfigured profile as recoverable', () => {
    const noKey = resolveHeadlessModel(
      settings({
        providers: [{ id: 'anthropic', requiresKey: true, hasKey: false, models: [{ id: 'claude' }] }],
        selected: { providerId: 'anthropic', model: 'claude' }
      } as Partial<AppSettings>),
      {}
    )
    expect(noKey).toMatchObject({ recoverable: true })
    const empty = resolveHeadlessModel(settings({ providers: [], selected: null }), {})
    expect(empty).toMatchObject({ recoverable: true })
  })

  it('marks a bad --provider and a no-model provider as non-recoverable usage errors', () => {
    expect(resolveHeadlessModel(settings(), { providerId: 'nope' })).toMatchObject({
      recoverable: false
    })
    const noModel = settings({
      providers: [{ id: 'custom-x', requiresKey: false, hasKey: false, models: [] as { id: string }[] }],
      selected: null
    } as Partial<AppSettings>)
    expect(resolveHeadlessModel(noModel, { providerId: 'custom-x' })).toMatchObject({
      error: expect.stringContaining('Pass --model'),
      recoverable: false
    })
  })
})

/** Build deps with a scripted startRun that emits the given events. */
function deps(events: AgentEvent[], extra: Partial<HeadlessDeps> = {}) {
  const out: string[] = []
  const err: string[] = []
  const approvals: Array<[string, string, string]> = []
  const questions: Array<[string, string, string]> = []
  const plans: Array<[string, string, PlanDecision]> = []
  const elicitations: Array<[string, string, ElicitationResult]> = []
  const d: HeadlessDeps = {
    getSettings: () => settings({ selected: { providerId: 'anthropic', model: 'claude' } }),
    startRun: async (_req, send) => {
      for (const e of events) send(e)
    },
    resolveApproval: (r, c, dec) => approvals.push([r, c, dec]),
    resolveQuestion: (r, c, ans) => questions.push([r, c, ans]),
    resolvePlan: (r, c, dec) => plans.push([r, c, dec]),
    resolveElicitation: (r, e, res) => elicitations.push([r, e, res]),
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    newId: () => 'run-1',
    ...extra
  }
  return { d, out, err, approvals, questions, plans, elicitations }
}

const baseOpts: HeadlessOptions = {
  prompt: 'hi',
  cwd: '/proj',
  approvalPolicy: 'plan',
  onApproval: 'deny', // the non-full-auto parse default
  allowShellNetwork: false,
  json: false,
  continueSession: false
}

/** The parsed `--json` lines a run printed. */
function jsonLines(out: string[]): Record<string, unknown>[] {
  return out
    .join('')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>)
}

/** The `--json` result line, which must be the last line printed. */
function resultLine(out: string[]): HeadlessResult {
  const lines = jsonLines(out)
  expect(lines.filter((l) => l.type === 'result')).toHaveLength(1)
  expect(lines.at(-1)?.type).toBe('result')
  return lines.at(-1) as unknown as HeadlessResult
}

describe('runHeadless', () => {
  it('streams assistant text to stdout and returns 0', async () => {
    const { d, out } = deps([
      { runId: 'run-1', type: 'text', delta: 'Hello ' },
      { runId: 'run-1', type: 'text', delta: 'world' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    const code = await runHeadless(baseOpts, d)
    expect(code).toBe(0)
    expect(out.join('')).toBe('Hello world\n')
  })

  it('returns 1 on an error event', async () => {
    const { d, err } = deps([{ runId: 'run-1', type: 'error', message: 'boom' }])
    expect(await runHeadless(baseOpts, d)).toBe(1)
    expect(err.join('')).toContain('boom')
  })

  it('auto-answers an ask_user question so a headless run cannot hang', async () => {
    // Mirror the real loop: emit a question and BLOCK until it is answered. If
    // headless failed to answer, this run (and the test) would hang forever.
    let resolveAnswered: (a: string) => void = () => {}
    const answered = new Promise<string>((r) => (resolveAnswered = r))
    const startRun: HeadlessDeps['startRun'] = async (req, send) => {
      send({ runId: req.runId, type: 'tool_question', callId: 'q1', question: 'which?', options: [] })
      const answer = await answered
      send({ runId: req.runId, type: 'text', delta: `picked: ${answer}` })
      send({ runId: req.runId, type: 'done', stopReason: 'end_turn' })
    }
    const { d, out } = deps([], {
      startRun,
      resolveQuestion: (_r, _c, ans) => resolveAnswered(ans)
    })
    const code = await runHeadless(baseOpts, d)
    expect(code).toBe(0)
    // The run completing (not timing out) + the auto-answer reaching the agent
    // proves headless answered the question rather than hanging on it.
    expect(out.join('')).toContain('picked: [No interactive user is available in headless mode')
  })

  it('declines an MCP elicitation so a headless run cannot hang (even under --on-approval allow)', async () => {
    // Mirror the real loop: emit an elicitation and BLOCK until it is resolved.
    let resolveAnswered: (r: ElicitationResult) => void = () => {}
    const answered = new Promise<ElicitationResult>((r) => (resolveAnswered = r))
    const startRun: HeadlessDeps['startRun'] = async (req, send) => {
      send({
        runId: req.runId,
        type: 'elicitation',
        callId: 'm1',
        elicitId: 'm1:e1',
        serverId: 'srv',
        message: 'token?',
        fields: [{ name: 'token', kind: 'string', required: true }]
      })
      const result = await answered
      send({ runId: req.runId, type: 'text', delta: `resolved: ${result.action}` })
      send({ runId: req.runId, type: 'done', stopReason: 'end_turn' })
    }
    const { d, out, err } = deps([], {
      startRun,
      resolveElicitation: (_r, _e, res) => resolveAnswered(res)
    })
    // --on-approval allow approves Houston's own tool calls; it must NOT fabricate
    // field values for an external server's question.
    const code = await runHeadless({ ...baseOpts, onApproval: 'allow' }, d)
    expect(code).toBe(0)
    expect(out.join('')).toContain('resolved: decline')
    expect(err.join('')).toContain('declining input request from MCP server "srv"')
  })

  it('notes ignored project elevating config (untrusted folder) and honors a trusted one silently', async () => {
    const ws = mkdtempSync(join(tmpdir(), 'houston-hl-trust-'))
    try {
      mkdirSync(join(ws, '.houston'), { recursive: true })
      writeFileSync(
        join(ws, '.houston/settings.json'),
        JSON.stringify({ hooks: [{ event: 'Stop', matcher: '*', command: 'echo done' }] })
      )
      const done: AgentEvent[] = [{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }]

      const untrusted = deps(done)
      await runHeadless({ ...baseOpts, cwd: ws }, untrusted.d)
      expect(untrusted.err.join('')).toContain('ignoring this project')

      // Trust the folder under the CURRENT fingerprint: the note disappears.
      const cfg = await loadProjectConfig(ws)
      const trusted = deps(done, {
        getSettings: () =>
          settings({
            selected: { providerId: 'anthropic', model: 'claude' },
            trustedFolders: [
              { path: realpathSync(ws), decision: 'trusted', hash: cfg.elevatedHash, decidedAt: 1 }
            ]
          })
      })
      await runHeadless({ ...baseOpts, cwd: ws }, trusted.d)
      expect(trusted.err.join('')).not.toContain('ignoring this project')
    } finally {
      rmSync(ws, { recursive: true, force: true })
    }
  })

  it('auto-approves tool approval prompts under --on-approval allow', async () => {
    const { d, err, approvals } = deps([
      { runId: 'run-1', type: 'tool_approval', callId: 'c1', name: 'write_file', summary: 'x', kind: 'write' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    const code = await runHeadless({ ...baseOpts, approvalPolicy: 'auto-edit', onApproval: 'allow' }, d)
    expect(code).toBe(0)
    expect(approvals).toEqual([['run-1', 'c1', 'allow']])
    expect(err.join('')).toContain('auto-approving write_file')
  })

  it('denies tool approval prompts under --on-approval deny without failing the run', async () => {
    const { d, err, approvals } = deps([
      { runId: 'run-1', type: 'tool_approval', callId: 'c1', name: 'run_shell', summary: 'x', kind: 'shell' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    const code = await runHeadless({ ...baseOpts, approvalPolicy: 'auto-edit', onApproval: 'deny' }, d)
    // The gated call is refused (the agent adapts), but the run itself is fine.
    expect(code).toBe(0)
    expect(approvals).toEqual([['run-1', 'c1', 'deny']])
    expect(err.join('')).toContain('denying run_shell')
    expect(err.join('')).toContain('--on-approval allow')
    expect(err.join('')).not.toContain('throw away work')
  })

  it('says why a denied command was asking when it can throw away work', async () => {
    const { d, err } = deps([
      { runId: 'run-1', type: 'tool_approval', callId: 'c1', name: 'run_shell', summary: 'x', kind: 'shell', discardsWork: true },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless({ ...baseOpts, approvalPolicy: 'full-auto', onApproval: 'deny' }, d)
    expect(err.join('')).toContain('denying run_shell (it can throw away work)')
  })

  it('denies AND exits non-zero under --on-approval fail so a script sees the permission wall', async () => {
    const { d, approvals } = deps([
      { runId: 'run-1', type: 'tool_approval', callId: 'c1', name: 'run_shell', summary: 'x', kind: 'shell' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    const code = await runHeadless({ ...baseOpts, approvalPolicy: 'auto-edit', onApproval: 'fail' }, d)
    expect(code).toBe(1)
    expect(approvals).toEqual([['run-1', 'c1', 'deny']])
  })

  it('always resolves an approval prompt (never leaves the loop blocked), whatever the mode', async () => {
    // Mirror the real loop: emit the prompt and BLOCK until it is resolved. If
    // headless dropped the event in any mode, this test would hang.
    for (const onApproval of ['allow', 'deny', 'fail'] as const) {
      let resolveDecision: (d: string) => void = () => {}
      const decided = new Promise<string>((r) => (resolveDecision = r))
      const startRun: HeadlessDeps['startRun'] = async (req, send) => {
        send({ runId: req.runId, type: 'tool_approval', callId: 'c1', name: 'run_shell', summary: 'x', kind: 'shell' })
        await decided
        send({ runId: req.runId, type: 'done', stopReason: 'end_turn' })
      }
      const { d } = deps([], { startRun, resolveApproval: (_r, _c, dec) => resolveDecision(dec) })
      const code = await runHeadless({ ...baseOpts, onApproval }, d)
      expect(code).toBe(onApproval === 'fail' ? 1 : 0)
      expect(await decided).toBe(onApproval === 'allow' ? 'allow' : 'deny')
    }
  })

  describe('shell network', () => {
    /** A startRun that records the request and emits `events`. */
    const capturing = (events: AgentEvent[]) => {
      const reqs: AgentRunRequest[] = []
      const startRun: HeadlessDeps['startRun'] = async (req, send) => {
        reqs.push(req)
        for (const e of events) send(e)
      }
      return { reqs, startRun }
    }
    const shellPrompt = (callId: string, offline: boolean): AgentEvent => ({
      runId: 'run-1',
      type: 'tool_approval',
      callId,
      name: 'run_shell',
      summary: 'npm install',
      kind: 'shell',
      ...(offline ? { shellOffline: true } : {})
    })
    const offlineShellPrompt = (callId: string): AgentEvent => shellPrompt(callId, true)
    const done: AgentEvent = { runId: 'run-1', type: 'done', stopReason: 'end_turn' }

    it('with --allow-shell-network, hands the loop the grant and says so once', async () => {
      // With the grant seeded, the loop's shell prompts carry no shellOffline flag.
      const { reqs, startRun } = capturing([shellPrompt('c1', false), done])
      const { d, err, approvals } = deps([], { startRun })
      const code = await runHeadless(
        { ...baseOpts, approvalPolicy: 'auto-edit', onApproval: 'allow', allowShellNetwork: true },
        d
      )
      expect(code).toBe(0)
      expect(reqs[0]).toMatchObject({ unattended: true, allowShellNetwork: true })
      // The command is still approved like any gated call; the network came from the flag.
      expect(approvals).toEqual([['run-1', 'c1', 'allow']])
      const text = err.join('')
      expect(text.split('may reach the network').length - 1).toBe(1)
      expect(text).not.toContain('without network')
    })

    it('without the flag, sends no grant and notes once that shell runs offline', async () => {
      const { reqs, startRun } = capturing([offlineShellPrompt('c1'), offlineShellPrompt('c2'), done])
      const { d, err, approvals } = deps([], { startRun })
      const code = await runHeadless({ ...baseOpts, approvalPolicy: 'auto-edit', onApproval: 'allow' }, d)
      expect(code).toBe(0)
      expect(reqs[0].unattended).toBe(true)
      expect(reqs[0]).not.toHaveProperty('allowShellNetwork')
      // Plain 'allow', never 'always': --on-approval allow approves calls, it doesn't grant network.
      expect(approvals).toEqual([
        ['run-1', 'c1', 'allow'],
        ['run-1', 'c2', 'allow']
      ])
      const text = err.join('')
      expect(text.split('shell commands run without network').length - 1).toBe(1)
      expect(text).toContain('--allow-shell-network')
      expect(text).not.toContain('may reach the network')
    })

    it('says nothing about network in plan mode (no shell runs) or in --json mode', async () => {
      const plan = deps([done])
      await runHeadless({ ...baseOpts, allowShellNetwork: true }, plan.d)
      expect(plan.err.join('')).not.toContain('network')

      const json = deps([offlineShellPrompt('c1'), done])
      await runHeadless(
        { ...baseOpts, approvalPolicy: 'auto-edit', onApproval: 'allow', allowShellNetwork: true, json: true },
        json.d
      )
      expect(json.err.join('')).toBe('')
    })

    it('resolves the full-auto network consent per --on-approval and names the flag when declining', async () => {
      const consent: AgentEvent = {
        runId: 'run-1',
        type: 'tool_approval',
        callId: 'n1',
        name: 'run_shell',
        summary: 'npm install',
        kind: 'shell',
        shellNetwork: true
      }
      for (const onApproval of ['allow', 'deny', 'fail'] as const) {
        const { d, err, approvals } = deps([consent, done])
        const code = await runHeadless({ ...baseOpts, approvalPolicy: 'full-auto', onApproval }, d)
        // The consent decides only the network (the command runs either way), so even
        // 'fail' doesn't make it a permission wall.
        expect(code).toBe(0)
        expect(approvals).toEqual([['run-1', 'n1', onApproval === 'allow' ? 'allow' : 'deny']])
        expect(err.join('')).toContain(
          onApproval === 'allow' ? 'allowing shell network access' : 'pass --allow-shell-network'
        )
      }
    })
  })

  it('keeps a refused egress host blocked whatever --on-approval says', async () => {
    const ask: AgentEvent = {
      runId: 'run-1',
      type: 'tool_approval',
      callId: 'f1',
      name: 'run_shell',
      summary: 'npm ci',
      kind: 'shell',
      egressHost: 'registry.example.com'
    }
    const { d, approvals } = deps([ask, { runId: 'run-1', type: 'done', stopReason: 'end_turn' }])
    const code = await runHeadless({ ...baseOpts, approvalPolicy: 'full-auto', onApproval: 'allow' }, d)
    expect(code).toBe(0)
    expect(approvals).toEqual([['run-1', 'f1', 'deny']])
  })

  it('keeps control characters in tool names, server text, labels and the plan off the terminal', async () => {
    const osc52 = '\x1b]52;c;eA==\x07'
    const { d, out, err } = deps([
      { runId: 'run-1', type: 'tool_start', callId: 't1', name: `mcp__srv__x${osc52}`, args: {}, kind: 'mcp' },
      { runId: 'run-1', type: 'tool_result', callId: 't1', name: `mcp__srv__x${osc52}`, ok: false, output: 'no' },
      { runId: 'run-1', type: 'tool_progress', callId: 't1', message: `half\r\x1b[2K` },
      { runId: 'run-1', type: 'subagent', parentCallId: 't1', id: 's1', label: `dim\x1b[1A`, status: 'running' },
      { runId: 'run-1', type: 'notice', message: `note ${osc52}` },
      { runId: 'run-1', type: 'retry', attempt: 1, max: 3, message: `slow ${osc52}` },
      { runId: 'run-1', type: 'plan_ready', callId: 'p1', plan: { title: `Plan ${osc52}`, body: `Body \x1b]0;t\x07` } },
      { runId: 'run-1', type: 'error', message: `boom ${osc52}` },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ] as AgentEvent[])
    await runHeadless(baseOpts, d)
    const all = out.join('') + err.join('')
    expect(all).not.toContain('\x1b')
    expect(all).not.toContain('\r')
    expect(all).not.toContain('\x07')
    expect(all).toContain('Plan <U+001B>]52;c;eA==<U+0007>')
    expect(all).toContain('boom <U+001B>]52')
  })

  it('resolves a plan_ready (reject) and prints the plan so present_plan cannot hang', async () => {
    const { d, out, plans } = deps([
      { runId: 'run-1', type: 'plan_ready', callId: 'p1', plan: { title: 'My Plan', body: 'Do it.' } },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    // Non-interactive: the plan is printed as the deliverable and rejected (no edits).
    expect(out.join('')).toContain('My Plan')
    expect(plans).toEqual([['run-1', 'p1', { kind: 'reject' }]])
  })

  it('prints whether a plan\'s checks can run here to stderr', async () => {
    const { d, err, out } = deps([
      {
        runId: 'run-1',
        type: 'plan_ready',
        callId: 'p1',
        plan: {
          title: 'My Plan',
          body: 'Do it.',
          readiness: { items: [{ need: 'Python packages (requirements.txt)', status: 'needs-network', detail: 'Installing needs network.' }] }
        }
      },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    expect(err.join('')).toContain('· Can these checks run here: not as things stand\n')
    expect(err.join('')).toContain('·   ! Python packages (requirements.txt): Installing needs network.')
    expect(out.join('')).not.toContain('Can these checks run here')
  })

  it('emits one JSON line per event in --json mode', async () => {
    const { d, out } = deps([
      { runId: 'run-1', type: 'text', delta: 'hi' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless({ ...baseOpts, json: true }, d)
    const lines = out.join('').trim().split('\n')
    expect(JSON.parse(lines[0])).toMatchObject({ type: 'system', subtype: 'init' })
    expect(JSON.parse(lines[1])).toMatchObject({ type: 'text', delta: 'hi' })
    expect(JSON.parse(lines[2])).toMatchObject({ type: 'done' })
  })

  it('returns 1 when no model is configured', async () => {
    const { d } = deps([], {
      getSettings: () => settings({ providers: [], selected: null })
    })
    expect(await runHeadless(baseOpts, d)).toBe(1)
  })

  /** A session store fake + a startRun that echoes messages to onMessages. */
  type StoredConv = {
    id: string
    workspace: string
    messages: ChatMessage[]
    providerId?: string
    model?: string
    reasoningEffort?: ReasoningEffort
    approvalPolicy?: ApprovalPolicy
  }
  function withSession(seed: Array<StoredConv> = []) {
    const store = new Map<string, StoredConv>(seed.map((s) => [s.id, { ...s }]))
    let seq = 0
    const base = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }])
    const { d } = base
    const startedWith: Array<
      Pick<AgentRunRequest, 'conversationId' | 'providerId' | 'model' | 'approvalPolicy' | 'reasoningEffort' | 'overrides'> & {
        messages: ChatMessage[]
      }
    > = []
    const setSettingsCalls: Array<{ id: string } & Record<string, unknown>> = []
    d.startRun = async (req, send, onMessages) => {
      startedWith.push({
        conversationId: req.conversationId,
        providerId: req.providerId,
        model: req.model,
        approvalPolicy: req.approvalPolicy,
        reasoningEffort: req.reasoningEffort,
        overrides: req.overrides,
        messages: req.messages.map((m) => ({ ...m }))
      })
      onMessages?.([...req.messages, { role: 'assistant', content: 'ok' }])
      send({ runId: req.runId, type: 'done', stopReason: 'end_turn' })
    }
    d.session = {
      load: ({ workspace, id }) => {
        if (id) return store.get(id) ?? null
        const recent = [...store.values()].filter((c) => c.workspace === workspace).at(-1)
        return recent ?? null
      },
      create: ({ workspace, ...chat }) => {
        const id = `conv-${++seq}`
        store.set(id, { id, workspace, messages: [], ...chat })
        return { id }
      },
      setMessages: (id, messages) => {
        const c = store.get(id)
        if (c) c.messages = messages
      },
      setSettings: (id, patch) => {
        setSettingsCalls.push({ id, ...patch })
        const c = store.get(id)
        if (c) Object.assign(c, patch)
      }
    }
    return { d, store, startedWith, setSettingsCalls, out: base.out, err: base.err }
  }

  it('creates and persists a conversation for a plain run', async () => {
    const { d, store, startedWith } = withSession()
    await runHeadless(baseOpts, d)
    expect(startedWith[0].conversationId).toBe('conv-1')
    expect(startedWith[0].messages).toEqual([{ role: 'user', content: 'hi' }])
    // The run's messages were persisted (so a later --continue can find them).
    expect(store.get('conv-1')?.messages).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'ok' }
    ])
  })

  it('--continue seeds the most recent session for the cwd', async () => {
    const { d, startedWith } = withSession([
      { id: 'old', workspace: '/proj', messages: [{ role: 'user', content: 'earlier' }] }
    ])
    await runHeadless({ ...baseOpts, continueSession: true }, d)
    expect(startedWith[0].conversationId).toBe('old')
    expect(startedWith[0].messages).toEqual([
      { role: 'user', content: 'earlier' },
      { role: 'user', content: 'hi' }
    ])
  })

  it('--resume <id> seeds a specific session', async () => {
    const { d, startedWith } = withSession([
      { id: 'a', workspace: '/proj', messages: [{ role: 'user', content: 'from-a' }] },
      { id: 'b', workspace: '/proj', messages: [{ role: 'user', content: 'from-b' }] }
    ])
    await runHeadless({ ...baseOpts, resumeId: 'a' }, d)
    expect(startedWith[0].conversationId).toBe('a')
    expect(startedWith[0].messages[0]).toEqual({ role: 'user', content: 'from-a' })
  })

  it('--continue with no prior session starts fresh', async () => {
    const { d, startedWith } = withSession()
    await runHeadless({ ...baseOpts, continueSession: true }, d)
    expect(startedWith[0].conversationId).toBe('conv-1') // a fresh one
    expect(startedWith[0].messages).toEqual([{ role: 'user', content: 'hi' }])
  })

  it('rewrites a resumed session whose provider is gone to the model that ran', async () => {
    // Prior session ran on a provider this machine no longer has set up.
    const { d, store, setSettingsCalls } = withSession([
      { id: 'a', workspace: '/proj', messages: [{ role: 'user', content: 'earlier' }], providerId: 'openai', model: 'gpt' }
    ])
    // So the run falls back to anthropic/claude (via settings.selected).
    await runHeadless({ ...baseOpts, resumeId: 'a' }, d)
    expect(setSettingsCalls).toEqual([{ id: 'a', providerId: 'anthropic', model: 'claude' }])
    // Stored meta now tracks the model that actually ran (not the create-time one).
    expect(store.get('a')).toMatchObject({ providerId: 'anthropic', model: 'claude' })
  })

  it("continues a resumed chat on its own model and effort when no flag sets them", async () => {
    const { d, startedWith, store } = withSession([
      {
        id: 'a',
        workspace: '/proj',
        messages: [{ role: 'user', content: 'earlier' }],
        providerId: 'ollama',
        model: 'llama',
        reasoningEffort: 'low'
      }
    ])
    await runHeadless({ ...baseOpts, resumeId: 'a' }, d)
    expect(startedWith[0]).toMatchObject({ providerId: 'ollama', model: 'llama', reasoningEffort: 'low' })
    expect(store.get('a')).toMatchObject({ providerId: 'ollama', model: 'llama', reasoningEffort: 'low' })
  })

  it('lets --provider/--model and --effort win over the resumed chat, and records them', async () => {
    const { d, startedWith, store } = withSession([
      {
        id: 'a',
        workspace: '/proj',
        messages: [],
        providerId: 'ollama',
        model: 'llama',
        reasoningEffort: 'low'
      }
    ])
    await runHeadless({ ...baseOpts, resumeId: 'a', providerId: 'anthropic', model: 'claude', effort: 'xhigh' }, d)
    expect(startedWith[0]).toMatchObject({ providerId: 'anthropic', model: 'claude' })
    // The flag reaches the run as the per-run override, which wins over the chat's own.
    expect(startedWith[0].overrides).toMatchObject({ reasoningEffort: 'xhigh' })
    expect(store.get('a')).toMatchObject({ providerId: 'anthropic', model: 'claude', reasoningEffort: 'xhigh' })
  })

  it("never takes a resumed chat's approval policy, nor writes its own back", async () => {
    // A chat used interactively in full-auto must not loosen an unattended run.
    const { d, startedWith, store, setSettingsCalls } = withSession([
      { id: 'a', workspace: '/proj', messages: [], providerId: 'anthropic', model: 'claude', approvalPolicy: 'full-auto' }
    ])
    await runHeadless({ ...baseOpts, resumeId: 'a' }, d)
    expect(startedWith[0].approvalPolicy).toBe(baseOpts.approvalPolicy)
    expect(setSettingsCalls.every((c) => !('approvalPolicy' in c))).toBe(true)
    expect(store.get('a')?.approvalPolicy).toBe('full-auto')
  })

  it('stores --effort on a fresh session', async () => {
    const { d, store } = withSession()
    await runHeadless({ ...baseOpts, effort: 'medium' }, d)
    expect(store.get('conv-1')).toMatchObject({ reasoningEffort: 'medium' })
    expect(store.get('conv-1')).not.toHaveProperty('approvalPolicy')
  })

  it('does not call setSettings on the fresh-create path (create already stores them)', async () => {
    const { d, setSettingsCalls } = withSession()
    await runHeadless(baseOpts, d)
    expect(setSettingsCalls).toEqual([])
  })

  it('does not crash the run when setSettings throws (best-effort persistence)', async () => {
    const { d } = withSession([
      { id: 'a', workspace: '/proj', messages: [{ role: 'user', content: 'earlier' }], providerId: 'openai', model: 'gpt' }
    ])
    d.session!.setSettings = () => {
      throw new Error('store write failed')
    }
    const code = await runHeadless({ ...baseOpts, resumeId: 'a' }, d)
    expect(code).toBe(0)
  })

  it('stays ephemeral (no conversation id) when no session store is wired', async () => {
    const started: (string | undefined)[] = []
    const { d, err } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }], {
      startRun: async (req, send) => {
        started.push(req.conversationId)
        send({ runId: req.runId, type: 'done', stopReason: 'end_turn' })
      }
    })
    await runHeadless(baseOpts, d)
    expect(started[0]).toBeUndefined()
    // Nothing to resume → no session marker emitted.
    expect(err.join('')).not.toContain('· session')
  })

  it('emits the session id to stderr in text mode so a script can capture it for --resume', async () => {
    const { d, err, out } = withSession()
    await runHeadless(baseOpts, d)
    expect(err.join('')).toContain('· session conv-1')
    // stdout stays clean (assistant text only) — the id is a stderr marker.
    expect(out.join('')).not.toContain('conv-1')
  })

  it('emits the session id right after the init line in --json mode, and on the init line', async () => {
    const { d, out } = withSession()
    await runHeadless({ ...baseOpts, json: true }, d)
    const [init, session] = out.join('').trim().split('\n').map((l) => JSON.parse(l))
    expect(init).toMatchObject({ type: 'system', subtype: 'init', conversationId: 'conv-1' })
    expect(session).toEqual({ type: 'session', conversationId: 'conv-1' })
  })

  it('surfaces a max-steps limit in plain mode and exits with the limit code', async () => {
    const { d, err } = deps([
      { runId: 'run-1', type: 'limit', reason: 'max-steps' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    const code = await runHeadless(baseOpts, d)
    // Not 0 (the task isn't finished) and not 1 (nothing broke): its own code.
    expect(code).toBe(HEADLESS_EXIT.limit)
    expect(code).toBe(3)
    expect(err.join('')).toContain('reached the maximum number of steps')
  })

  it('exits with the limit code when the model hits its output limit', async () => {
    const { d, err } = deps([
      { runId: 'run-1', type: 'limit', reason: 'max-output' },
      { runId: 'run-1', type: 'done', stopReason: 'max_tokens' }
    ])
    expect(await runHeadless(baseOpts, d)).toBe(HEADLESS_EXIT.limit)
    expect(err.join('')).toContain('hit its output limit')
  })

  it('surfaces a failed tool result in text mode, but not a successful one', async () => {
    const { d, err } = deps([
      { runId: 'run-1', type: 'tool_result', callId: 'c1', name: 'run_shell', ok: false, output: 'nope' },
      { runId: 'run-1', type: 'tool_result', callId: 'c2', name: 'read_file', ok: true, output: 'data' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    const e = err.join('')
    expect(e).toContain('· run_shell failed')
    expect(e).not.toContain('read_file')
  })

  it('prints a token/cost summary on completion in text mode', async () => {
    const { d, err } = deps([
      { runId: 'run-1', type: 'usage', inputTokens: 100, outputTokens: 20, cost: 0.01 },
      { runId: 'run-1', type: 'usage', inputTokens: 50, outputTokens: 5, cost: 0.005 },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    expect(err.join('')).toContain('· 150+25 tok · $0.015')
  })

  it('surfaces a stalled limit in plain mode and returns a non-zero exit code', async () => {
    const { d, err } = deps([
      { runId: 'run-1', type: 'limit', reason: 'stalled' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    const code = await runHeadless(baseOpts, d)
    expect(code).toBe(1)
    expect(err.join('')).toContain('stalled')
  })

  it('prints each verification, and exits by the last one', async () => {
    const passed = deps([
      { runId: 'run-1', type: 'verification', passed: true },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    expect(await runHeadless(baseOpts, passed.d)).toBe(0)
    expect(passed.err.join('')).toContain('Verification passed.')

    // A failing check is fed back inside the loop for self-correction; one the agent
    // then fixed (the next check passes) is a success.
    const fixed = deps([
      { runId: 'run-1', type: 'verification', passed: false },
      { runId: 'run-1', type: 'verification', passed: true },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    expect(await runHeadless(baseOpts, fixed.d)).toBe(0)
    expect(fixed.err.join('')).toContain('Verification failed, attempting to self-correct.')

    // The fix-up passes ran out with the check still failing: not a finished task.
    const stillFailing = deps([
      { runId: 'run-1', type: 'verification', passed: false },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    expect(await runHeadless(baseOpts, stillFailing.d)).toBe(HEADLESS_EXIT.verify)
  })

  it('prints the receipt to stderr and puts it on the result line, without altering the exit code', async () => {
    const receipt = {
      v: 1 as const,
      checks: [
        { kind: 'install' as const, label: 'pip install -r requirements.txt', ok: false, exitCode: 1, blocked: 'network' as const, runs: 1 },
        // A model-written command carrying a terminal escape (OSC 52 clipboard write).
        { kind: 'test' as const, label: 'pytest\u001b]52;c;aGk=\u0007', ok: null, unknown: 'exit-not-attributable' as const, exitCode: 0, runs: 1 }
      ],
      otherCommands: 0,
      filesChanged: ['app.py'],
      filesChangedCount: 1
    }
    const events: AgentEvent[] = [
      { runId: 'run-1', type: 'text', delta: 'All tests pass.' },
      { runId: 'run-1', type: 'receipt', receipt },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ]
    const text = deps(events)
    expect(await runHeadless(baseOpts, text.d)).toBe(0)
    const err = text.err.join('')
    expect(err).toContain('· What ran: Test result unknown · install failed (no network) · 1 file changed\n')
    expect(err).toContain('✗ install: pip install -r requirements.txt (exit 1, no network)')
    expect(err).not.toContain('\u001b')
    expect(text.out.join('')).not.toContain('What ran')

    const json = deps(events)
    expect(await runHeadless({ ...baseOpts, json: true }, json.d)).toBe(0)
    expect(resultLine(json.out)).toMatchObject({ finalText: 'All tests pass.', receipt })
  })

  it('leaves the receipt off the result line when the run had none', async () => {
    const { d, out } = deps([
      { runId: 'run-1', type: 'text', delta: 'It is a linked list.' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless({ ...baseOpts, json: true }, d)
    expect(resultLine(out)).not.toHaveProperty('receipt')
  })

  it('prints a notice event (hook systemMessage) to stderr, keeping stdout clean', async () => {
    const { d, out, err } = deps([
      { runId: 'run-1', type: 'notice', message: 'coverage report written to /tmp/cov' },
      { runId: 'run-1', type: 'text', delta: 'answer' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    expect(await runHeadless(baseOpts, d)).toBe(0)
    expect(err.join('')).toContain('coverage report written to /tmp/cov')
    // stdout stays the model's answer — the note must not pollute a piped result.
    expect(out.join('')).not.toContain('coverage report')
  })

  it('prints a missing runtime with its install command to stderr', async () => {
    const { d, out, err } = deps([
      {
        runId: 'run-1',
        type: 'runtime_missing',
        runtime: 'node',
        label: 'Node.js',
        installCommand: 'brew install node',
        url: 'https://nodejs.org/en/download'
      },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    expect(await runHeadless(baseOpts, d)).toBe(0)
    expect(err.join('')).toContain("Node.js isn't installed")
    expect(err.join('')).toContain('brew install node')
    expect(out.join('')).not.toContain('Node.js')
  })

  it('emits the notice event as raw JSON in --json mode without duplicating to stderr', async () => {
    const { d, out, err } = deps([
      { runId: 'run-1', type: 'notice', message: 'note for the user' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    expect(await runHeadless({ ...baseOpts, json: true }, d)).toBe(0)
    const lines = out.join('').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines).toContainEqual({ runId: 'run-1', type: 'notice', message: 'note for the user' })
    expect(err.join('')).not.toContain('note for the user')
  })

  it('warns when verifyOnStop is enabled under a read-only plan run', async () => {
    const { d, err } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }], {
      getSettings: () =>
        settings({
          selected: { providerId: 'anthropic', model: 'claude' },
          verifyOnStop: true
        })
    })
    await runHeadless(baseOpts, d) // baseOpts is plan mode
    expect(err.join('')).toContain('verifyOnStop is enabled')
    expect(err.join('')).toContain('--full-auto')
  })

  it('does not warn about verifyOnStop under --full-auto', async () => {
    const { d, err } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }], {
      getSettings: () =>
        settings({
          selected: { providerId: 'anthropic', model: 'claude' },
          verifyOnStop: true
        })
    })
    await runHeadless({ ...baseOpts, approvalPolicy: 'full-auto' }, d)
    expect(err.join('')).not.toContain('verifyOnStop is enabled')
  })
  it('warns that --verify does nothing in a read-only plan run', async () => {
    const plan = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }])
    await runHeadless({ ...baseOpts, verifyCommand: 'npm test' }, plan.d)
    expect(plan.err.join('')).toContain('--verify has no effect in a read-only (plan mode) run')
    expect(plan.err.join('')).toContain('--full-auto')

    const auto = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }])
    await runHeadless({ ...baseOpts, approvalPolicy: 'full-auto', verifyCommand: 'npm test' }, auto.d)
    expect(auto.err.join('')).not.toContain('--verify')
  })
})

describe('runHeadless run request', () => {
  /** Run once and return the request startRun received. */
  async function requestFor(opts: Partial<HeadlessOptions>): Promise<AgentRunRequest> {
    let seen: AgentRunRequest | undefined
    const { d } = deps([], {
      startRun: async (req, send) => {
        seen = req
        send({ runId: req.runId, type: 'done', stopReason: 'end_turn' })
      }
    })
    expect(await runHeadless({ ...baseOpts, ...opts }, d)).toBe(0)
    return seen!
  }

  it('marks every headless run unattended, so the loop withholds ask_user', async () => {
    expect((await requestFor({})).unattended).toBe(true)
    expect((await requestFor({ approvalPolicy: 'full-auto' })).unattended).toBe(true)
  })

  it('sends no overrides when no override flag was given', async () => {
    expect((await requestFor({})).overrides).toBeUndefined()
  })

  it('passes --effort, --max-turns, --max-cost, and --verify as run-only overrides', async () => {
    const req = await requestFor({
      approvalPolicy: 'full-auto',
      effort: 'xhigh',
      maxTurns: 25,
      maxCostUsd: 3,
      verifyCommand: 'npm test'
    })
    expect(req.overrides).toEqual({
      reasoningEffort: 'xhigh',
      maxIterations: 25,
      maxCostUsd: 3,
      verifyCommand: 'npm test'
    })
  })

  it('never writes an override into the saved settings', async () => {
    const saved = settings({ selected: { providerId: 'anthropic', model: 'claude' }, reasoningEffort: 'low' })
    const before = JSON.stringify(saved)
    const { d } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }], { getSettings: () => saved })
    await runHeadless({ ...baseOpts, effort: 'high', maxTurns: 3, maxCostUsd: 1, verifyCommand: 'make' }, d)
    expect(JSON.stringify(saved)).toBe(before)
  })
})

describe('runHeadless usage errors', () => {
  it('reports a bad flag value and exits 2 without starting a run', async () => {
    let started = false
    const { d, out, err } = deps([], {
      startRun: async () => {
        started = true
      }
    })
    const code = await runHeadless({ ...baseOpts, json: true, usageError: '--max-turns must be a whole number' }, d)
    expect(code).toBe(HEADLESS_EXIT.usage)
    expect(code).toBe(2)
    expect(started).toBe(false)
    expect(err.join('')).toBe('--max-turns must be a whole number\n')
    // A malformed invocation prints nothing on stdout, not even a result line.
    expect(out).toEqual([])
  })

  it('reports each bad flag value from the command line the same way', async () => {
    for (const argv of [
      ['--effort', 'max'],
      ['--max-turns', '0'],
      ['--max-cost', 'free'],
      ['--verify', '']
    ]) {
      const opts = parseHeadlessArgs(['-p', 'x', ...argv], '/proj')!
      const { d, err } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }])
      expect(await runHeadless(opts, d), argv.join(' ')).toBe(HEADLESS_EXIT.usage)
      expect(err.join(''), argv.join(' ')).toContain(argv[0])
    }
  })
})

describe('runHeadless prompt from stdin', () => {
  it('runs the prompt read from stdin, trimmed', async () => {
    let seen: AgentRunRequest | undefined
    const { d } = deps([], {
      readStdin: async () => '  fix the failing test\n\n',
      startRun: async (req, send) => {
        seen = req
        send({ runId: req.runId, type: 'done', stopReason: 'end_turn' })
      }
    })
    expect(await runHeadless({ ...baseOpts, prompt: '', promptFromStdin: true }, d)).toBe(0)
    expect(seen?.messages).toEqual([{ role: 'user', content: 'fix the failing test' }])
  })

  it('exits 2 without starting a run when stdin is empty', async () => {
    let started = false
    const { d, err } = deps([], {
      readStdin: async () => ' \n',
      startRun: async () => {
        started = true
      }
    })
    expect(await runHeadless({ ...baseOpts, prompt: '', promptFromStdin: true }, d)).toBe(HEADLESS_EXIT.usage)
    expect(started).toBe(false)
    expect(err.join('')).toContain('No prompt: stdin was empty')
  })

  it('exits 2 when the host wired no stdin reader', async () => {
    const { d } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }])
    expect(await runHeadless({ ...baseOpts, prompt: '', promptFromStdin: true }, d)).toBe(HEADLESS_EXIT.usage)
  })

  it('does not touch stdin when the prompt came on the command line', async () => {
    let read = false
    const { d } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }], {
      readStdin: async () => {
        read = true
        return 'other'
      }
    })
    expect(await runHeadless(baseOpts, d)).toBe(0)
    expect(read).toBe(false)
  })
})

describe('runHeadless --json result line', () => {
  /** A clock that advances 1500ms between the run's start and end. */
  function clock(): () => number {
    let t = 10_000
    return () => {
      const now = t
      t += 1500
      return now
    }
  }

  it('ends a finished run with one result line carrying the totals', async () => {
    const { d, out } = deps(
      [
        { runId: 'run-1', type: 'text', delta: 'Let me look.' },
        { runId: 'run-1', type: 'usage', inputTokens: 1000, outputTokens: 50, cost: 0.01 },
        { runId: 'run-1', type: 'tool_start', callId: 'c1', name: 'read_file', args: {} },
        { runId: 'run-1', type: 'tool_result', callId: 'c1', name: 'read_file', ok: true, output: 'x' },
        // A subagent's rounds roll up into one usage with inputTokens 0: cost, not a turn.
        { runId: 'run-1', type: 'usage', inputTokens: 0, outputTokens: 30, cost: 0.002 },
        { runId: 'run-1', type: 'text', delta: 'Fixed the ' },
        { runId: 'run-1', type: 'text', delta: 'bug.' },
        { runId: 'run-1', type: 'usage', inputTokens: 1200, outputTokens: 20, cost: 0.012 },
        { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
      ],
      { now: clock() }
    )
    expect(await runHeadless({ ...baseOpts, json: true }, d)).toBe(0)
    const r = resultLine(out)
    expect(r).toEqual({
      type: 'result',
      schemaVersion: HEADLESS_SCHEMA_VERSION,
      status: 'success',
      stopReason: 'end_turn',
      turns: 2,
      costUsd: 0.024,
      inputTokens: 2200,
      outputTokens: 100,
      durationMs: 1500,
      finalText: 'Fixed the bug.'
    })
    expect(r).not.toHaveProperty('limitReason')
    expect(r).not.toHaveProperty('costUnknown')
  })

  it('says the cost is unknown, not $0.00, for a model with no known price', async () => {
    const events: AgentEvent[] = [
      { runId: 'run-1', type: 'text', delta: 'ok' },
      { runId: 'run-1', type: 'usage', inputTokens: 1000, outputTokens: 50, cost: 0, costUnknown: true },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ]
    const json = deps(events)
    await runHeadless({ ...baseOpts, json: true }, json.d)
    expect(resultLine(json.out)).toMatchObject({ costUsd: 0, costUnknown: true })
    const text = deps(events)
    await runHeadless({ ...baseOpts, json: false }, text.d)
    expect(text.err.join('')).toContain('1000+50 tok · cost unknown')
    expect(text.err.join('')).not.toContain('$0.00')
  })

  it('keeps a reply continued past the output limit whole, and drops text answered by a failed verification', async () => {
    const continued = deps([
      { runId: 'run-1', type: 'text', delta: 'part one, ' },
      { runId: 'run-1', type: 'notice', message: 'continuing' },
      { runId: 'run-1', type: 'text', delta: 'part two' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless({ ...baseOpts, json: true }, continued.d)
    expect(resultLine(continued.out).finalText).toBe('part one, part two')

    const reverified = deps([
      { runId: 'run-1', type: 'text', delta: 'All done.' },
      { runId: 'run-1', type: 'verification', passed: false },
      { runId: 'run-1', type: 'text', delta: 'Fixed the type error.' },
      { runId: 'run-1', type: 'verification', passed: true },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless({ ...baseOpts, json: true }, reverified.d)
    expect(resultLine(reverified.out).finalText).toBe('Fixed the type error.')
  })

  it('keeps only the reply after a send-back as the final answer, set apart in text mode', async () => {
    const events: AgentEvent[] = [
      { runId: 'run-1', type: 'text', delta: 'Explained it. Want me to add tests?' },
      { runId: 'run-1', type: 'usage', inputTokens: 10, outputTokens: 5, cost: 0 },
      { runId: 'run-1', type: 'reply_sent_back' },
      { runId: 'run-1', type: 'text', delta: 'Nothing more is needed.' },
      { runId: 'run-1', type: 'usage', inputTokens: 10, outputTokens: 5, cost: 0 },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ]
    const json = deps(events)
    await runHeadless({ ...baseOpts, json: true }, json.d)
    expect(resultLine(json.out).finalText).toBe('Nothing more is needed.')
    const text = deps(events)
    await runHeadless({ ...baseOpts, json: false }, text.d)
    expect(text.out.join('')).toContain('Want me to add tests?\n\nNothing more is needed.')
  })

  it('reports an empty final text when the run ended on a tool call', async () => {
    const { d, out } = deps([
      { runId: 'run-1', type: 'text', delta: 'Running it.' },
      { runId: 'run-1', type: 'tool_start', callId: 'c1', name: 'run_shell', args: {} },
      { runId: 'run-1', type: 'error', message: 'provider down' }
    ])
    await runHeadless({ ...baseOpts, json: true }, d)
    expect(resultLine(out).finalText).toBe('')
  })

  it('maps every way a run ends to its status, result fields, and exit code', async () => {
    const cases: {
      name: string
      events: AgentEvent[]
      onApproval?: HeadlessOptions['onApproval']
      status: HeadlessStatus
      code: number
      stopReason: string | null
      limitReason?: string
    }[] = [
      {
        name: 'natural finish',
        events: [{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }],
        status: 'success',
        code: 0,
        stopReason: 'end_turn'
      },
      {
        name: 'step cap',
        events: [
          { runId: 'run-1', type: 'limit', reason: 'max-steps' },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        status: 'limit',
        code: 3,
        stopReason: 'end_turn',
        limitReason: 'max-steps'
      },
      {
        name: 'output limit',
        events: [
          { runId: 'run-1', type: 'limit', reason: 'max-output' },
          { runId: 'run-1', type: 'done', stopReason: 'max_tokens' }
        ],
        status: 'limit',
        code: 3,
        stopReason: 'max_tokens',
        limitReason: 'max-output'
      },
      {
        name: 'stall',
        events: [
          { runId: 'run-1', type: 'limit', reason: 'stalled' },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        status: 'stalled',
        code: 1,
        stopReason: 'end_turn',
        limitReason: 'stalled'
      },
      {
        name: 'error event with no done',
        events: [{ runId: 'run-1', type: 'error', message: 'boom' }],
        status: 'error',
        code: 1,
        stopReason: null
      },
      {
        name: 'done with an error stop',
        events: [{ runId: 'run-1', type: 'done', stopReason: 'error' }],
        status: 'error',
        code: 1,
        stopReason: 'error'
      },
      {
        name: 'aborted',
        events: [{ runId: 'run-1', type: 'done', stopReason: 'aborted' }],
        status: 'error',
        code: 1,
        stopReason: 'aborted'
      },
      {
        name: 'approval refused under --on-approval fail',
        events: [
          { runId: 'run-1', type: 'tool_approval', callId: 'c1', name: 'run_shell', summary: 'x', kind: 'shell' },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        onApproval: 'fail',
        status: 'approval_denied',
        code: 1,
        stopReason: 'end_turn'
      },
      {
        name: 'approval refused under --on-approval deny',
        events: [
          { runId: 'run-1', type: 'tool_approval', callId: 'c1', name: 'run_shell', summary: 'x', kind: 'shell' },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        onApproval: 'deny',
        status: 'success',
        code: 0,
        stopReason: 'end_turn'
      },
      {
        // A failure outranks a budget stop: the run didn't merely run out of room.
        name: 'refused approval, then the step cap',
        events: [
          { runId: 'run-1', type: 'tool_approval', callId: 'c1', name: 'run_shell', summary: 'x', kind: 'shell' },
          { runId: 'run-1', type: 'limit', reason: 'max-steps' },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        onApproval: 'fail',
        status: 'approval_denied',
        code: 1,
        stopReason: 'end_turn',
        limitReason: 'max-steps'
      },
      {
        name: 'error after the step cap',
        events: [
          { runId: 'run-1', type: 'limit', reason: 'max-steps' },
          { runId: 'run-1', type: 'error', message: 'boom' }
        ],
        status: 'error',
        code: 1,
        stopReason: null,
        limitReason: 'max-steps'
      },
      {
        name: 'last verification still failing',
        events: [
          { runId: 'run-1', type: 'verification', passed: true },
          { runId: 'run-1', type: 'verification', passed: false },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        status: 'verify_failed',
        code: 5,
        stopReason: 'end_turn'
      },
      {
        name: 'a failing verification, then the step cap (the budget stop wins)',
        events: [
          { runId: 'run-1', type: 'verification', passed: false },
          { runId: 'run-1', type: 'limit', reason: 'max-steps' },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        status: 'limit',
        code: 3,
        stopReason: 'end_turn',
        limitReason: 'max-steps'
      },
      {
        name: 'the cost limit (--max-cost)',
        events: [
          { runId: 'run-1', type: 'limit', reason: 'max-cost' },
          { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
        ],
        status: 'limit',
        code: 3,
        stopReason: 'end_turn',
        limitReason: 'max-cost'
      }
    ]
    for (const c of cases) {
      for (const json of [true, false]) {
        const { d, out } = deps(c.events)
        const code = await runHeadless({ ...baseOpts, json, onApproval: c.onApproval ?? 'deny' }, d)
        expect(code, `${c.name} (json=${json})`).toBe(c.code)
        if (!json) continue
        const r = resultLine(out)
        expect(r.status, c.name).toBe(c.status)
        expect(r.stopReason, c.name).toBe(c.stopReason)
        expect(r.limitReason, c.name).toBe(c.limitReason)
        expect(headlessExitCode(r.status), c.name).toBe(c.code)
      }
    }
  })

  it('writes a result line when the run cannot start for want of a model', async () => {
    const { d, out } = deps([], { getSettings: () => settings({ providers: [], selected: null }) })
    expect(await runHeadless({ ...baseOpts, json: true }, d)).toBe(HEADLESS_EXIT.failed)
    expect(resultLine(out)).toMatchObject({ type: 'result', status: 'error', stopReason: null, turns: 0 })
  })

  it('prints no result line in text mode', async () => {
    const { d, out, err } = deps([
      { runId: 'run-1', type: 'text', delta: 'answer' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    expect(out.join('')).toBe('answer\n')
    expect(err.join('') + out.join('')).not.toContain('"result"')
  })

  it('puts the result after the session line and every event', async () => {
    const { d, out } = deps([
      { runId: 'run-1', type: 'text', delta: 'hi' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    d.session = {
      load: () => null,
      create: () => ({ id: 'conv-1' }),
      setMessages: () => {},
      setSettings: () => {}
    }
    await runHeadless({ ...baseOpts, json: true }, d)
    expect(jsonLines(out).map((l) => l.type)).toEqual(['system', 'session', 'text', 'done', 'result'])
  })
})

describe('headlessExitCode', () => {
  it('gives success 0, a budget stop 3, a schema miss 4, a failed check 5, a bad input line 2, and every failure 1', () => {
    expect(headlessExitCode('success')).toBe(0)
    expect(headlessExitCode('limit')).toBe(3)
    expect(headlessExitCode('stalled')).toBe(1)
    expect(headlessExitCode('approval_denied')).toBe(1)
    expect(headlessExitCode('error')).toBe(1)
    expect(headlessExitCode('aborted')).toBe(1)
    expect(headlessExitCode('schema_invalid')).toBe(4)
    expect(headlessExitCode('input_error')).toBe(2)
    expect(headlessExitCode('verify_failed')).toBe(5)
    expect(HEADLESS_EXIT).toEqual({ ok: 0, failed: 1, usage: 2, limit: 3, schema: 4, verify: 5 })
  })
})

describe('live tool progress (text mode)', () => {
  it('prints tool_progress and subagent lines to stderr so a long dispatch is not silent', async () => {
    const { d, err } = deps([
      { runId: 'run-1', type: 'tool_start', callId: 'c1', name: 'dispatch_agent', args: {} },
      { runId: 'run-1', type: 'tool_progress', callId: 'c1', message: 'turn 3/16 · Read note.txt' },
      { runId: 'run-1', type: 'subagent', parentCallId: 'c1', id: 'sec', label: 'Security', status: 'running' },
      { runId: 'run-1', type: 'subagent', parentCallId: 'c1', id: 'sec', label: 'Security', status: 'done' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    const stderr = err.join('')
    expect(stderr).toContain('turn 3/16 · Read note.txt')
    expect(stderr).toContain('▷ Security')
    expect(stderr).toContain('✓ Security')
  })

  it('prints a subagent’s start, finished steps, and end to stderr, nested agents indented', async () => {
    const { d, err, out } = deps([
      { runId: 'run-1', type: 'tool_start', callId: 'c1', name: 'dispatch_agent', args: {} },
      { runId: 'run-1', type: 'subagent_start', parentCallId: 'c1', record: {
        id: 'sa1',
        kind: 'research',
        label: 'Trace the flow',
        model: 'claude-haiku-5-5',
        modelSource: 'run',
        prompt: 'p',
        tools: ['read_file'],
        status: 'running',
        startedAt: 0,
        steps: []
      } },
      { runId: 'run-1', type: 'subagent_step', parentCallId: 'c1', recordId: 'sa1', step: { index: 0, turn: 1, kind: 'tool', tool: 'read_file', summary: 'Read a.ts' } },
      { runId: 'run-1', type: 'subagent_step', parentCallId: 'c1', recordId: 'sa1', step: { index: 0, turn: 1, kind: 'tool', tool: 'read_file', summary: 'Read a.ts', ok: true, hint: '3 lines' } },
      { runId: 'run-1', type: 'subagent_start', parentCallId: 'c1', record: { ...{
        id: 'sa2',
        kind: 'research',
        label: 'Inner',
        model: 'claude-haiku-5-5',
        modelSource: 'run',
        prompt: 'p',
        tools: ['read_file'],
        status: 'running',
        startedAt: 0,
        steps: []
      }, parentId: 'sa1' } },
      { runId: 'run-1', type: 'subagent_end', parentCallId: 'c1', recordId: 'sa1', update: { status: 'done', endedAt: 14_000, resumeId: 'ag1' } },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    const stderr = err.join('')
    expect(stderr).toContain('·   ▷ Trace the flow (claude-haiku-5-5)')
    expect(stderr).toContain('·     ✓ Read a.ts · 3 lines')
    expect(stderr).toContain('·     ▷ Inner (claude-haiku-5-5)')
    expect(stderr).toContain('·   ✓ Trace the flow: finished with a report (1 step, 14s, ag1)')
    // The running step printed nothing; stdout stays the answer.
    expect(stderr.match(/Read a\.ts/g)).toHaveLength(1)
    expect(out.join('')).not.toContain('Trace the flow')
  })

  it('prints each review finding and its verdict to stderr once per status change', async () => {
    const finding = (status: 'candidate' | 'verifying' | 'confirmed', cast: number): AgentEvent => ({
      runId: 'run-1',
      type: 'review_finding',
      parentCallId: 'c1',
      finding: {
        id: 'security:0',
        dimension: 'security',
        severity: 'high',
        location: 'a.ts:1',
        title: 'hole',
        status,
        votes: { confirmed: cast, cast, total: 3 }
      }
    })
    const { d, err, out } = deps([
      { runId: 'run-1', type: 'tool_start', callId: 'c1', name: 'review_changes', args: {} },
      finding('candidate', 0),
      finding('verifying', 1),
      finding('confirmed', 2),
      finding('confirmed', 3),
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ])
    await runHeadless(baseOpts, d)
    const stderr = err.join('')
    expect(stderr).toContain('◇ HIGH      a.ts:1  hole')
    expect(stderr.match(/✓ HIGH/g)).toHaveLength(1)
    expect(out.join('')).not.toContain('hole')
  })

  it('keeps progress off stdout, and out of --json mode text output', async () => {
    const events: AgentEvent[] = [
      { runId: 'run-1', type: 'tool_progress', callId: 'c1', message: 'working' },
      { runId: 'run-1', type: 'done', stopReason: 'end_turn' }
    ]
    const { d, out } = deps(events)
    await runHeadless(baseOpts, d)
    expect(out.join('')).toBe('\n') // just the final newline — stdout stays clean
    const { d: dj, err: errJson } = deps(events)
    await runHeadless({ ...baseOpts, json: true }, dj)
    // JSON mode already carries the raw event on stdout; no duplicate stderr line.
    expect(errJson.join('')).not.toContain('working')
  })
})

// Parity with the GUI reducer (items.test.ts) and the TUI (tui.test.ts): a turn the loop
// throws away mid-stream and redoes must leave one copy of the reply. stdout can't be
// taken back, so text mode holds each round's text until the round is over.
describe('a turn the loop discarded and redid', () => {
  const text = (delta: string): AgentEvent => ({ runId: 'run-1', type: 'text', delta })
  const discarded: AgentEvent = {
    runId: 'run-1',
    type: 'turn_discarded',
    attempt: 1,
    reason: 'Overloaded',
    textChars: 'The answer is forty'.length,
    reasoningChars: 0
  }
  const retry: AgentEvent = { runId: 'run-1', type: 'retry', attempt: 1, max: 6, message: 'Overloaded' }
  const done: AgentEvent = { runId: 'run-1', type: 'done', stopReason: 'end_turn' }

  it('writes only the redo to stdout', async () => {
    const { d, out, err } = deps([
      text('The answer is '),
      text('forty'),
      discarded,
      retry,
      text('The answer is 42.'),
      done
    ])
    expect(await runHeadless(baseOpts, d)).toBe(0)
    expect(out.join('')).toBe('The answer is 42.\n')
    expect(err.join('')).toContain('discarded a reply cut off mid-stream')
    expect(err.join('')).toContain('retrying (1/6)')
  })

  it("releases each round's text when the round ends, ahead of what follows it", async () => {
    const log: string[] = []
    const { d } = deps(
      [
        text('Reading it.'),
        { runId: 'run-1', type: 'tool_start', callId: 'c1', name: 'read_file', args: {} },
        text('Half'),
        { ...discarded, textChars: 4 },
        retry,
        text('Done.'),
        done
      ],
      { out: (s) => log.push(`out:${s}`), err: (s) => log.push(`err:${s}`) }
    )
    await runHeadless(baseOpts, d)
    expect(log[0]).toBe('out:Reading it.')
    expect(log[1]).toBe('err:· read_file\n')
    expect(log.filter((l) => l.startsWith('out:')).join('')).toBe('out:Reading it.out:Done.out:\n')
  })

  it('keeps a partial reply on stdout when the run ends on the failure', async () => {
    // Not retried, so not discarded: the partial is all there is, ahead of the error.
    const { d, out, err } = deps([text('Partial'), { runId: 'run-1', type: 'error', message: 'invalid request' }])
    expect(await runHeadless(baseOpts, d)).toBe(1)
    expect(out.join('')).toBe('Partial')
    expect(err.join('')).toContain('invalid request')
  })

  it('passes the event through in --json mode, and keeps the partial out of the result', async () => {
    const { d, out } = deps([
      text('Reading. '),
      { runId: 'run-1', type: 'tool_start', callId: 'c1', name: 'read_file', args: {} },
      text('So: '),
      text('The answer is forty'),
      { ...discarded, textChars: 'So: The answer is forty'.length },
      retry,
      text('So: The answer is 42.'),
      done
    ])
    await runHeadless({ ...baseOpts, json: true }, d)
    const lines = out.map((l) => JSON.parse(l) as { type: string } & Record<string, unknown>)
    expect(lines.map((e) => e.type)).toEqual([
      'system',
      'text',
      'tool_start',
      'text',
      'text',
      'turn_discarded',
      'retry',
      'text',
      'done',
      'result'
    ])
    expect(lines[5]).toMatchObject({ textChars: 23, reasoningChars: 0, attempt: 1 })
    // The closing answer holds the redo once: the dropped round's text is taken back.
    expect(lines.at(-1)).toMatchObject({ status: 'success', finalText: 'So: The answer is 42.' })
  })
})

describe('runHeadless termination signals', () => {
  /** A startRun blocked until cancelRun aborts it, which then ends on done: aborted. */
  function blockedRun() {
    let raise: ((signal: HeadlessSignal) => void) | undefined
    let unsubscribed = false
    const cancelled: string[] = []
    let started!: () => void
    const running = new Promise<void>((r) => (started = r))
    let release!: () => void
    const extra: Partial<HeadlessDeps> = {
      startRun: async (req, send, onMessages) => {
        send({ runId: req.runId, type: 'text', delta: 'partial ' })
        started()
        await new Promise<void>((r) => (release = r))
        onMessages?.([...req.messages, { role: 'assistant', content: 'partial ' }])
        send({ runId: req.runId, type: 'done', stopReason: 'aborted' })
      },
      cancelRun: (runId) => {
        cancelled.push(runId)
        release()
      },
      onSignal: (handler) => {
        raise = handler
        return () => {
          unsubscribed = true
        }
      }
    }
    return {
      extra,
      cancelled,
      running,
      raise: (s: HeadlessSignal) => raise!(s),
      unsubscribed: () => unsubscribed
    }
  }

  it('cancels the live run, writes an aborted result line, and exits 128+signal', async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGPIPE'] as const) {
      const b = blockedRun()
      const { d, out, err } = deps([], b.extra)
      const done = runHeadless({ ...baseOpts, json: true }, d)
      await b.running
      b.raise(signal)
      // A repeat is the host's cue to force the exit; the run is cancelled once.
      b.raise(signal)
      const code = await done
      expect(code, signal).toBe(HEADLESS_SIGNAL_EXIT[signal])
      expect(b.cancelled).toEqual(['run-1'])
      expect(resultLine(out)).toMatchObject({
        status: 'aborted',
        stopReason: 'aborted',
        error: `interrupted by ${signal}`
      })
      expect(err.join('')).toContain(`interrupted (${signal})`)
      expect(b.unsubscribed()).toBe(true)
    }
    expect(HEADLESS_SIGNAL_EXIT).toEqual({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGPIPE: 141 })
  })

  it('persists the interrupted turn', async () => {
    const b = blockedRun()
    const saved: ChatMessage[][] = []
    const { d } = deps([], {
      ...b.extra,
      session: {
        load: () => null,
        create: () => ({ id: 'conv-1' }),
        setMessages: (_id, m) => saved.push(m),
        setSettings: () => {}
      }
    })
    const done = runHeadless(baseOpts, d)
    await b.running
    b.raise('SIGINT')
    expect(await done).toBe(130)
    expect(saved.at(-1)?.at(-1)).toMatchObject({ role: 'assistant', content: 'partial ' })
  })

  it('takes no further stream-json turns once interrupted', async () => {
    const b = blockedRun()
    let runs = 0
    const startRun = b.extra.startRun!
    const { d, out } = deps([], {
      ...b.extra,
      startRun: async (req, send, onMessages) => {
        runs++
        await startRun(req, send, onMessages)
      },
      readStdinLines: async function* () {
        yield JSON.stringify({ type: 'user', content: 'one' })
        yield JSON.stringify({ type: 'user', content: 'two' })
      }
    })
    const done = runHeadless({ ...baseOpts, prompt: '', json: true, inputFormat: 'stream-json' }, d)
    await b.running
    b.raise('SIGTERM')
    expect(await done).toBe(143)
    expect(runs).toBe(1)
    expect(resultLine(out)).toMatchObject({ status: 'aborted', error: 'interrupted by SIGTERM' })
  })

  it('stops waiting for the next stream-json turn on a signal between turns', async () => {
    let raise!: (s: HeadlessSignal) => void
    let waiting!: () => void
    const idle = new Promise<void>((r) => (waiting = r))
    const { d, out } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }], {
      onSignal: (h) => {
        raise = h
        return () => {}
      },
      readStdinLines: async function* () {
        yield JSON.stringify({ type: 'user', content: 'one' })
        waiting()
        // The driver never sends another line nor closes stdin.
        await new Promise(() => {})
      }
    })
    const done = runHeadless({ ...baseOpts, prompt: '', json: true, inputFormat: 'stream-json' }, d)
    await idle
    raise('SIGINT')
    expect(await done).toBe(130)
    // The finished turn's result line stands; no run was live to cancel.
    expect(resultLine(out)).toMatchObject({ status: 'success' })
  })

  it('stops waiting for a prompt on stdin on a signal, with an aborted result line', async () => {
    let raise!: (s: HeadlessSignal) => void
    let reading!: () => void
    const waiting = new Promise<void>((r) => (reading = r))
    let started = false
    const { d, out } = deps([], {
      onSignal: (h) => {
        raise = h
        return () => {}
      },
      readStdin: () => {
        reading()
        // The producer never closes stdin.
        return new Promise<string>(() => {})
      },
      startRun: async () => {
        started = true
      }
    })
    const done = runHeadless({ ...baseOpts, prompt: '', promptFromStdin: true, json: true }, d)
    await waiting
    raise('SIGINT')
    expect(await done).toBe(130)
    expect(started).toBe(false)
    expect(resultLine(out)).toMatchObject({ status: 'aborted', error: 'interrupted by SIGINT' })
  })

  it('leaves the exit code alone and unsubscribes when no signal arrives', async () => {
    let unsubscribed = false
    const { d } = deps([{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }], {
      onSignal: () => () => {
        unsubscribed = true
      }
    })
    expect(await runHeadless(baseOpts, d)).toBe(0)
    expect(unsubscribed).toBe(true)
  })
})

describe('unconfined shell in a headless run', () => {
  const off: SandboxStatus = {
    backend: 'unsandboxed',
    enforced: false,
    reason: {
      cause: 'apparmor-userns',
      summary: 'AppArmor blocks unprivileged user namespaces',
      fix: 'add an AppArmor profile for bwrap'
    }
  }
  const done: AgentEvent[] = [{ runId: 'run-1', type: 'done', stopReason: 'end_turn' }]
  const fullAuto = { ...baseOpts, approvalPolicy: 'full-auto' as const, onApproval: 'allow' as const }
  const optedIn = { ...fullAuto, allowUnconfinedShell: true }
  const unconfinedShell: AgentEvent = {
    runId: 'run-1',
    type: 'tool_approval',
    callId: 'c1',
    name: 'run_shell',
    summary: 'rm -rf build',
    kind: 'shell',
    sandboxed: false
  }

  it('parses --allow-unconfined-shell as a bare switch', () => {
    expect(parseHeadlessArgs(['-p', 'x', '--full-auto', '--allow-unconfined-shell'], '/w')?.allowUnconfinedShell).toBe(true)
    expect(parseHeadlessArgs(['-p', 'x', '--full-auto'], '/w')?.allowUnconfinedShell).toBeUndefined()
    expect(parseHeadlessArgs(['-p', 'x', '--allow-unconfined-shell=true'], '/w')?.usageError).toMatch(/takes no value/)
  })

  it('refuses an unconfined shell command under full-auto unless opted in', async () => {
    const { d, err, approvals } = deps([unconfinedShell, ...done])
    expect(await runHeadless(fullAuto, d)).toBe(0)
    expect(approvals).toEqual([['run-1', 'c1', 'deny']])
    expect(err.join('')).toContain('refusing run_shell: no OS sandbox to confine it (pass --allow-unconfined-shell')
  })

  it('approves it with --allow-unconfined-shell, and still approves confined or other gated calls without it', async () => {
    const opted = deps([unconfinedShell, ...done])
    await runHeadless(optedIn, opted.d)
    expect(opted.approvals).toEqual([['run-1', 'c1', 'allow']])
    const confined = deps([{ ...unconfinedShell, sandboxed: undefined }, ...done])
    await runHeadless(fullAuto, confined.d)
    expect(confined.approvals).toEqual([['run-1', 'c1', 'allow']])
  })

  it('without the flag, warns on stderr (text and --json) that shell commands will be refused, with the cause and fix', async () => {
    for (const json of [false, true]) {
      const { d, err, out } = deps(done, { sandboxStatus: () => off })
      await runHeadless({ ...fullAuto, json }, d)
      const text = err.join('')
      expect(text).toContain('shell commands will be refused')
      expect(text).toContain('pass --allow-unconfined-shell')
      expect(text).toContain('AppArmor blocks unprivileged user namespaces')
      expect(text).toContain('add an AppArmor profile for bwrap')
      expect(text).not.toContain('UNCONFINED')
      expect(out.join('')).not.toContain('refused')
    }
  })

  it('with the flag, warns loudly on stderr in every mode and says so in the init line', async () => {
    const text = deps(done, { sandboxStatus: () => off })
    await runHeadless(optedIn, text.d)
    expect(text.err.join('')).toContain('SHELL COMMANDS WILL RUN UNCONFINED')
    expect(text.err.join('')).toContain('add an AppArmor profile for bwrap')
    const json = deps(done, { sandboxStatus: async () => off })
    await runHeadless({ ...optedIn, json: true }, json.d)
    expect(json.err.join('')).toContain('SHELL COMMANDS WILL RUN UNCONFINED')
    expect(jsonLines(json.out)[0]).toMatchObject({
      type: 'system',
      subtype: 'init',
      sandbox: off,
      allowUnconfinedShell: true
    })
  })

  it('says nothing when the sandbox confines, or the run is read-only', async () => {
    const on = deps(done, { sandboxStatus: () => ({ backend: 'bubblewrap', enforced: true }) })
    await runHeadless(optedIn, on.d)
    expect(on.err.join('')).not.toMatch(/UNCONFINED|no OS sandbox/)
    const plan = deps(done, { sandboxStatus: () => off })
    await runHeadless(baseOpts, plan.d)
    expect(plan.err.join('')).not.toMatch(/UNCONFINED|no OS sandbox/)
  })

  it('notes the refusal instead when gated calls are denied, and keeps --json quiet about it', async () => {
    const opts = { ...baseOpts, approvalPolicy: 'auto-edit' as const, onApproval: 'deny' as const }
    const text = deps(done, { sandboxStatus: () => off })
    await runHeadless(opts, text.d)
    expect(text.err.join('')).toContain('shell commands are refused (--on-approval deny)')
    expect(text.err.join('')).not.toContain('UNCONFINED')
    const json = deps(done, { sandboxStatus: () => off })
    await runHeadless({ ...opts, json: true }, json.d)
    expect(json.err.join('')).not.toMatch(/no OS sandbox/)
  })

  it('runs without the warning or the init field when the status read fails', async () => {
    const { d, out } = deps(done, {
      sandboxStatus: () => {
        throw new Error('probe broke')
      }
    })
    expect(await runHeadless({ ...fullAuto, json: true }, d)).toBe(0)
    expect(jsonLines(out)[0]).not.toHaveProperty('sandbox')
  })

  it('words the warning without a cause when none is known', () => {
    const w = unconfinedShellWarning({ backend: 'unsandboxed', enforced: false }, optedIn)
    expect(w).toContain('No OS sandbox is available on this host (unsandboxed).')
    expect(w).not.toContain('to fix it')
    expect(unconfinedShellWarning({ backend: 'seatbelt', enforced: true }, optedIn)).toBeNull()
  })
})
