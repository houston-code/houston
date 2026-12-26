import { describe, it, expect } from 'vitest'
import {
  accumulateModelUsage,
  contextPercent,
  contextWindowFor,
  isPriced,
  formatCost,
  formatTokens,
  formatUsd,
  modelCapabilities,
  modelPricing,
  resolveCapabilities,
  resolveContextWindow,
  resolvePricing,
  resolveToolSupport,
  sessionUsageFromConversation,
  turnCostUsd,
  unattributedUsage
} from './usage'
import type { ModelUsage } from './agent'

describe('formatTokens', () => {
  it('shows small counts verbatim', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(1)).toBe('1')
    expect(formatTokens(812)).toBe('812')
    expect(formatTokens(999)).toBe('999')
  })

  it('uses k for thousands and drops trailing .0', () => {
    expect(formatTokens(1000)).toBe('1k')
    expect(formatTokens(1500)).toBe('1.5k')
    expect(formatTokens(12_345)).toBe('12.3k')
    expect(formatTokens(999_949)).toBe('999.9k')
  })

  it('rolls a count that would round to 1000k (or 1000) over to the next unit', () => {
    expect(formatTokens(999_950)).toBe('1M')
    expect(formatTokens(999_999)).toBe('1M')
    expect(formatTokens(999.6)).toBe('1k')
  })

  it('uses M for millions', () => {
    expect(formatTokens(1_000_000)).toBe('1M')
    expect(formatTokens(2_500_000)).toBe('2.5M')
  })

  it('clamps negative and non-finite inputs to 0', () => {
    expect(formatTokens(-5)).toBe('0')
    expect(formatTokens(NaN)).toBe('0')
    expect(formatTokens(Infinity)).toBe('0')
  })

  it('rounds fractional small counts', () => {
    expect(formatTokens(12.6)).toBe('13')
  })
})

describe('contextWindowFor', () => {
  it('gives 1M-window Claude families their full window and the rest 200K', () => {
    expect(contextWindowFor('claude-fable-5')).toBe(1_000_000)
    expect(contextWindowFor('claude-opus-4-8')).toBe(1_000_000)
    expect(contextWindowFor('claude-opus-4-7')).toBe(1_000_000)
    expect(contextWindowFor('claude-sonnet-4-6')).toBe(1_000_000)
    expect(contextWindowFor('claude-haiku-4-5')).toBe(200_000) // Haiku 4.5 stays at 200K
    expect(contextWindowFor('claude-3-5-sonnet-20241022')).toBe(200_000) // older Claude
  })

  it('keeps future Opus/Sonnet minor and major bumps on the 1M window', () => {
    expect(contextWindowFor('claude-opus-4-9')).toBe(1_000_000)
    expect(contextWindowFor('claude-opus-5')).toBe(1_000_000)
    expect(contextWindowFor('claude-sonnet-4-7')).toBe(1_000_000)
    expect(contextWindowFor('claude-sonnet-5')).toBe(1_000_000)
    // Haiku moved to 1M with 5.x; Haiku 4.x and Opus/Sonnet at/below 4.5 stay at 200K.
    expect(contextWindowFor('claude-haiku-5-5')).toBe(1_000_000)
    expect(contextWindowFor('claude-haiku-4-5')).toBe(200_000)
    expect(contextWindowFor('claude-sonnet-4-5')).toBe(200_000)
  })

  it('knows the Gemini / GPT families', () => {
    expect(contextWindowFor('gemini-2.5-pro')).toBe(1_000_000)
    expect(contextWindowFor('gpt-5')).toBe(400_000)
    expect(contextWindowFor('gpt-5-mini')).toBe(400_000)
    expect(contextWindowFor('gpt-5-nano')).toBe(400_000)
    expect(contextWindowFor('gpt-5.5')).toBe(400_000) // 5.x below 5.6 stay on the GPT-5 window
    expect(contextWindowFor('gpt-5.4')).toBe(400_000)
    // The gpt-5.6 family moved to a 1M window, all tiers plus the bare alias; future
    // 5.x minor bumps stay on it.
    expect(contextWindowFor('gpt-5.6-sol')).toBe(1_000_000)
    expect(contextWindowFor('gpt-5.6-terra')).toBe(1_000_000)
    expect(contextWindowFor('gpt-5.6-luna')).toBe(1_000_000)
    expect(contextWindowFor('gpt-5.6')).toBe(1_000_000)
    expect(contextWindowFor('gpt-5.7')).toBe(1_000_000)
    // GPT-6 ships a 1.05M window on every tier.
    expect(contextWindowFor('gpt-6.3-astra')).toBe(1_050_000)
    expect(contextWindowFor('gpt-6.2-astra')).toBe(1_050_000)
    expect(contextWindowFor('gpt-6.2-sol')).toBe(1_050_000)
    expect(contextWindowFor('gpt-6-astra')).toBe(1_050_000)
    expect(contextWindowFor('gpt-6.1-sol')).toBe(1_050_000)
    expect(contextWindowFor('gpt-6.1-terra')).toBe(1_050_000)
    expect(contextWindowFor('gpt-6-luna')).toBe(1_050_000)
    expect(contextWindowFor('gpt-4o')).toBe(128_000)
    expect(contextWindowFor('gpt-4o-mini')).toBe(128_000)
    expect(contextWindowFor('gpt-4.1')).toBe(1_000_000)
    expect(contextWindowFor('gpt-3.5-turbo')).toBe(16_385)
  })

  it('matches the o-series reasoning models without false positives', () => {
    expect(contextWindowFor('o3')).toBe(200_000)
    expect(contextWindowFor('o4-mini')).toBe(200_000)
    expect(contextWindowFor('o1-preview')).toBe(200_000)
    expect(contextWindowFor('o5')).toBe(200_000) // future o-series isn't pinned to o1/3/4
    expect(contextWindowFor('o5-mini')).toBe(200_000)
    expect(contextWindowFor('llama3-8b')).toBeNull() // the "o" in a word must not match
    expect(contextWindowFor('gpt-4o')).toBe(128_000) // the "o" in 4o isn't the o-series
  })

  it('returns null for unknown / local models', () => {
    expect(contextWindowFor('qwen2.5-coder')).toBeNull()
    expect(contextWindowFor('')).toBeNull()
  })
})

describe('contextPercent', () => {
  it('computes a rounded percentage', () => {
    expect(contextPercent(100_000, 200_000)).toBe(50)
    expect(contextPercent(18_000, 200_000)).toBe(9)
  })

  it('clamps to 100 when context exceeds the window', () => {
    expect(contextPercent(250_000, 200_000)).toBe(100)
  })

  it('returns null without a window or usable context', () => {
    expect(contextPercent(5000, null)).toBeNull()
    expect(contextPercent(0, 200_000)).toBeNull()
    expect(contextPercent(NaN, 200_000)).toBeNull()
  })
})

describe('modelPricing', () => {
  it('matches Claude / GPT / Gemini families', () => {
    // Claude families carry no explicit cache prices — they use the fallback
    // multipliers (0.1x read / 1.25x write of the input rate).
    expect(modelPricing('claude-fable-5')).toEqual({ input: 10, output: 50 })
    expect(modelPricing('claude-opus-4-8')).toEqual({ input: 5, output: 25 })
    expect(modelPricing('claude-sonnet-4-6')).toEqual({ input: 3, output: 15 })
    expect(modelPricing('claude-haiku-4-5')).toEqual({ input: 1, output: 5 })
    // Releases that changed the rate within a family: Opus 5.5 and the Sonnet 5 line
    // were repriced down, and Opus 5.5 / Fable 5.1 cut the cache-read rate.
    expect(modelPricing('claude-opus-5')).toEqual({ input: 5, output: 25 })
    expect(modelPricing('claude-opus-5-5')).toEqual({ input: 4, output: 20, cacheRead: 0.2 })
    expect(modelPricing('anthropic.claude-opus-5-5')).toEqual({ input: 4, output: 20, cacheRead: 0.2 })
    expect(modelPricing('claude-sonnet-5')).toEqual({ input: 2, output: 10 })
    expect(modelPricing('claude-sonnet-5-5')).toEqual({ input: 2, output: 10, cacheRead: 0.1 })
    // 5.6 kept the 5.5 rates, cache reads included.
    expect(modelPricing('claude-opus-5-6')).toEqual({ input: 4, output: 20, cacheRead: 0.2 })
    expect(modelPricing('claude-sonnet-5-6')).toEqual({ input: 2, output: 10, cacheRead: 0.1 })
    expect(modelPricing('claude-fable-5-1')).toEqual({ input: 10, output: 50, cacheRead: 0.25 })
    expect(modelPricing('claude-mythos-5-1')).toEqual({ input: 10, output: 50, cacheRead: 0.25 })
    // Fable / Mythos 5.2 dropped the base rate and kept the 0.025x cache read.
    expect(modelPricing('claude-fable-5-2')).toEqual({ input: 8, output: 40, cacheRead: 0.2 })
    expect(modelPricing('anthropic.claude-fable-5-2')).toEqual({ input: 8, output: 40, cacheRead: 0.2 })
    expect(modelPricing('claude-mythos-5-2')).toEqual({ input: 8, output: 40, cacheRead: 0.2 })
    // OpenAI / Gemini families carry explicit cache rates: discounted reads, free writes.
    expect(modelPricing('gpt-4o-mini')).toEqual({ input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite: 0 })
    expect(modelPricing('gemini-2.5-flash')).toMatchObject({ input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 })
    expect(modelPricing('gemini-2.5-pro')).toMatchObject({ input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 })
  })

  it('prices Gemini per release, not just per tier', () => {
    // Google's paid-tier rates (<=200K prompts). Each line is a distinct published price.
    const rows: Array<[string, number, number, number]> = [
      ['gemini-3.1-pro-preview', 2, 12, 0.2],
      ['gemini-3.8-flash', 0.75, 3.75, 0.075],
      ['gemini-3.6-flash', 0.75, 3.75, 0.075],
      ['gemini-3.5-flash', 1.5, 9, 0.15],
      ['gemini-3-flash-preview', 0.5, 3, 0.05],
      ['gemini-3.5-flash-lite', 0.3, 2.5, 0.3], // no context caching: reads priced at input
      ['gemini-3.1-flash-lite', 0.25, 1.5, 0.025],
      ['gemini-2.5-flash-lite', 0.1, 0.4, 0.01]
    ]
    for (const [id, input, output, cacheRead] of rows) {
      expect(modelPricing(id), id).toMatchObject({ input, output, cacheRead, cacheWrite: 0 })
    }
    // Pro bills prompts over 200K tokens at a higher tier.
    expect(modelPricing('gemini-3.1-pro-preview')?.longContext).toEqual({
      above: 200_000,
      input: 4,
      output: 18,
      cacheRead: 0.4,
      cacheWrite: 0
    })
  })

  it('prices Claude Haiku 5.5 by prompt length', () => {
    expect(modelPricing('claude-haiku-5-5')).toEqual({
      input: 0.1,
      output: 0.5,
      longContext: { above: 100_000, input: 0.5, output: 2.5 }
    })
  })

  it('prices each OpenAI model at its published rate', () => {
    // [id, input, output, cached input, cache write]: OpenAI's standard-tier table. From
    // GPT-5.6 on a write bills at 1.25x input; gpt-5.5 and earlier write for free.
    const rows: Array<[string, number, number, number, number]> = [
      ['gpt-6.3-astra', 8, 40, 0.4, 10],
      ['gpt-6.2-astra', 8, 40, 0.4, 10], // repriced below gpt-6-astra
      ['gpt-6.2-sol', 2, 10, 0.1, 2.5],
      ['gpt-6-astra', 10, 50, 1, 12.5],
      ['gpt-6.1-sol', 2, 10, 0.1, 2.5],
      ['gpt-6.1-terra', 1, 5, 0.05, 1.25],
      ['gpt-6-sol', 2, 10, 0.2, 2.5],
      ['gpt-6-luna', 0.1, 0.5, 0.01, 0.125],
      ['gpt-5.6-sol', 4, 20, 0.4, 5],
      ['gpt-5.6', 4, 20, 0.4, 5], // the bare alias routes to sol
      ['gpt-5.6-terra', 2, 12, 0.2, 2.5],
      ['gpt-5.6-luna', 0.2, 1.2, 0.02, 0.25],
      ['gpt-5.6-cyber', 12.5, 75, 1.25, 15.625],
      ['gpt-5.5', 5, 30, 0.5, 0],
      ['gpt-5.4', 2.5, 15, 0.25, 0],
      ['gpt-5.4-mini', 0.75, 4.5, 0.075, 0],
      ['gpt-5.4-nano', 0.2, 1.25, 0.02, 0],
      ['gpt-5.2', 1.75, 14, 0.175, 0],
      ['gpt-5.1', 1.25, 10, 0.125, 0],
      ['gpt-5-mini', 0.25, 2, 0.025, 0],
      ['gpt-5-nano', 0.05, 0.4, 0.005, 0],
      ['o3', 2, 8, 0.5, 0],
      ['o3-mini', 1.1, 4.4, 0.55, 0],
      ['o4-mini', 1.1, 4.4, 0.275, 0],
      ['o1', 15, 60, 7.5, 0],
      // Routed ids carry a host prefix; the rate still applies.
      ['openai/gpt-6.1-sol', 2, 10, 0.1, 2.5]
    ]
    for (const [id, input, output, cacheRead, cacheWrite] of rows) {
      expect(modelPricing(id), id).toMatchObject({ input, output, cacheRead, cacheWrite })
    }
    // A GPT-6.1 Sol turn writing 10K tokens to the cache and reading 50K bills each at its rate.
    expect(turnCostUsd('gpt-6.1-sol', 100_000, 0, { readTokens: 50_000, writeTokens: 10_000 })).toBeCloseTo(
      (40_000 * 2 + 50_000 * 0.1 + 10_000 * 2.5) / 1_000_000,
      9
    )
    // The -pro models have no cached-input rate, so a read is billed at input.
    expect(modelPricing('gpt-5.5-pro')).toMatchObject({ input: 30, output: 180, cacheRead: 30, cacheWrite: 0 })
    expect(modelPricing('o3-pro')).toEqual({ input: 20, output: 80, cacheRead: 20, cacheWrite: 0 })
  })

  it('prices OpenAI prompts over 272K tokens at the published long-context rates', () => {
    // [id, input, output, cached input, cache write] above 272K input tokens.
    const rows: Array<[string, number, number, number, number]> = [
      ['gpt-6.3-astra', 16, 60, 0.8, 20],
      ['gpt-6.2-astra', 16, 60, 0.8, 20],
      ['gpt-6.2-sol', 4, 15, 0.2, 5],
      ['gpt-6-astra', 20, 75, 2, 25],
      ['gpt-6.1-sol', 4, 15, 0.2, 5],
      ['gpt-6.1-terra', 2, 7.5, 0.1, 2.5],
      ['gpt-6-sol', 4, 15, 0.4, 5],
      ['gpt-6-luna', 0.2, 0.75, 0.02, 0.25],
      ['gpt-5.6-sol', 8, 30, 0.8, 10],
      ['gpt-5.6-terra', 4, 18, 0.4, 5],
      ['gpt-5.6-luna', 0.4, 1.8, 0.04, 0.5],
      ['gpt-5.5', 10, 45, 1, 0],
      ['gpt-5.5-pro', 60, 270, 60, 0],
      ['gpt-5.4', 5, 22.5, 0.5, 0],
      ['gpt-5.4-pro', 60, 270, 60, 0]
    ]
    for (const [id, input, output, cacheRead, cacheWrite] of rows) {
      expect(modelPricing(id)?.longContext, id).toEqual({ above: 272_000, input, output, cacheRead, cacheWrite })
    }
    // Models whose pricing lists no long-context tier.
    for (const id of ['gpt-5.6-cyber', 'gpt-5.4-mini', 'gpt-5.2', 'gpt-5.1', 'gpt-4.1', 'o3']) {
      expect(modelPricing(id)?.longContext, id).toBeUndefined()
    }
    // The whole request moves to the higher tier once the prompt passes 272K.
    expect(turnCostUsd('gpt-6.1-sol', 272_000, 1_000_000)).toBeCloseTo(0.544 + 10, 9)
    expect(turnCostUsd('gpt-6.1-sol', 300_000, 1_000_000, { readTokens: 200_000 })).toBeCloseTo(
      (100_000 * 4 + 200_000 * 0.2) / 1_000_000 + 15,
      9
    )
  })

  it('returns null for unknown / local models', () => {
    expect(modelPricing('llama-3.1-8b')).toBeNull()
    expect(modelPricing('qwen2.5-coder')).toBeNull()
  })
})

describe('turnCostUsd', () => {
  it('prices input and output tokens per million', () => {
    // 1M in + 1M out on Opus = 5 + 25
    expect(turnCostUsd('claude-opus-4-8', 1_000_000, 1_000_000)).toBeCloseTo(30, 6)
    // 10k in + 2k out on gpt-4o-mini = 0.0015 + 0.0012
    expect(turnCostUsd('gpt-4o-mini', 10_000, 2_000)).toBeCloseTo(0.0027, 6)
  })

  it('is zero for unknown models or empty token counts', () => {
    expect(turnCostUsd('local-model', 1000, 1000)).toBe(0)
    expect(turnCostUsd('claude-opus-4-8', 0, 0)).toBe(0)
  })

  it('prices cache reads at 0.1x and cache writes at 1.25x the input rate', () => {
    // 1M input on Opus ($5/M): all fresh = $5; all cache-read = $0.50; all cache-write = $6.25.
    expect(turnCostUsd('claude-opus-4-8', 1_000_000, 0)).toBeCloseTo(5, 6)
    expect(
      turnCostUsd('claude-opus-4-8', 1_000_000, 0, { readTokens: 1_000_000 })
    ).toBeCloseTo(0.5, 6)
    expect(
      turnCostUsd('claude-opus-4-8', 1_000_000, 0, { writeTokens: 1_000_000 })
    ).toBeCloseTo(6.25, 6)
  })

  it('uses the family cache rates on OpenAI / Gemini: discounted reads, free writes', () => {
    // gpt-4o reads at its listed $1.25/M (0.5x input), NOT the Anthropic 0.1x fallback.
    expect(turnCostUsd('gpt-4o', 1_000_000, 0, { readTokens: 1_000_000 })).toBeCloseTo(1.25, 6)
    // gpt-5 reads at $0.125/M (0.1x input).
    expect(turnCostUsd('gpt-5', 1_000_000, 0, { readTokens: 1_000_000 })).toBeCloseTo(0.125, 6)
    // Gemini flash reads at its listed rate ($0.075/M on 3.8, 0.1x input).
    expect(
      turnCostUsd('gemini-3.8-flash', 1_000_000, 0, { readTokens: 1_000_000 })
    ).toBeCloseTo(0.075, 6)
    // Cache writes are free on these families — the explicit 0 must not fall back
    // to Anthropic's 1.25x surcharge.
    expect(turnCostUsd('gpt-4o', 1_000_000, 0, { writeTokens: 1_000_000 })).toBeCloseTo(0, 6)
    expect(
      turnCostUsd('gemini-2.5-flash', 1_000_000, 0, { writeTokens: 1_000_000 })
    ).toBeCloseTo(0, 6)
  })

  it('charges only the fresh remainder at full input rate (cache-heavy loop)', () => {
    // 100k input where 90k is a cache read, 5k a cache write, 5k fresh — plus 2k output.
    // 5k*5 + 90k*0.5 + 5k*6.25 + 2k*25, all per-million.
    const expected =
      (5_000 * 5 + 90_000 * 0.5 + 5_000 * 6.25 + 2_000 * 25) / 1_000_000
    expect(
      turnCostUsd('claude-opus-4-8', 100_000, 2_000, { readTokens: 90_000, writeTokens: 5_000 })
    ).toBeCloseTo(expected, 6)
    // The caching-aware figure is far below the flat estimate for the same tokens.
    expect(expected).toBeLessThan(turnCostUsd('claude-opus-4-8', 100_000, 2_000))
  })

  it('prices a host-routed model from its listed caps (no heuristic match)', () => {
    // deepseek via a rich host: the name-heuristics return null, so without caps
    // this model costs $0; the listed prices make it real.
    const caps = { inputPrice: 0.5, outputPrice: 2, cacheReadPrice: 0.05, cacheWritePrice: 0 }
    expect(turnCostUsd('deepseek/deepseek-r1', 1_000_000, 1_000_000)).toBe(0)
    expect(turnCostUsd('deepseek/deepseek-r1', 1_000_000, 1_000_000, undefined, caps)).toBeCloseTo(2.5, 6)
    expect(
      turnCostUsd('deepseek/deepseek-r1', 1_000_000, 0, { readTokens: 1_000_000 }, caps)
    ).toBeCloseTo(0.05, 6)
    // Listed free cache writes must not fall back to the 1.25x surcharge.
    expect(
      turnCostUsd('deepseek/deepseek-r1', 1_000_000, 0, { writeTokens: 1_000_000 }, caps)
    ).toBeCloseTo(0, 6)
  })

  it('never lets the cache split exceed the total input (clamps parts to the whole)', () => {
    // Bogus counts where read+write > input must not produce a negative fresh cost.
    const cost = turnCostUsd('claude-opus-4-8', 1_000, 0, {
      readTokens: 10_000,
      writeTokens: 10_000
    })
    expect(cost).toBeGreaterThanOrEqual(0)
    // Whole input treated as cache read (0.1x): 1000 * 5 * 0.1 / 1e6.
    expect(cost).toBeCloseTo((1_000 * 5 * 0.1) / 1_000_000, 6)
  })
})

describe('isPriced / formatCost', () => {
  it('knows a listed model or a host-listed price, and nothing else', () => {
    expect(isPriced('claude-opus-4-8')).toBe(true)
    expect(isPriced('my-local-model')).toBe(false)
    expect(isPriced('my-local-model', { inputPrice: 0.1, outputPrice: 0.2 })).toBe(true)
  })

  it('says "cost unknown" instead of $0.00, and marks a partly known total', () => {
    expect(formatCost(0)).toBe('$0.00')
    expect(formatCost(0, true)).toBe('cost unknown')
    expect(formatCost(1.234, true)).toBe('$1.23 + unknown')
    expect(formatCost(1.234, false)).toBe('$1.23')
  })

  it('keeps a model marked unknown once any of its rounds was', () => {
    let t = accumulateModelUsage([], { model: 'm', inputTokens: 1, outputTokens: 1, cost: 0, costUnknown: true })
    t = accumulateModelUsage(t, { model: 'm', inputTokens: 1, outputTokens: 1, cost: 0 })
    expect(t[0].costUnknown).toBe(true)
    expect(accumulateModelUsage([], { model: 'p', inputTokens: 1, outputTokens: 1, cost: 1 })[0].costUnknown).toBeUndefined()
  })
})

describe('formatUsd', () => {
  it('scales precision to the magnitude', () => {
    expect(formatUsd(0)).toBe('$0.00')
    expect(formatUsd(0.0042)).toBe('$0.0042')
    expect(formatUsd(0.071)).toBe('$0.071')
    expect(formatUsd(1.234)).toBe('$1.23')
  })

  it('groups thousands', () => {
    expect(formatUsd(999.99)).toBe('$999.99')
    expect(formatUsd(1234.56)).toBe('$1,234.56')
    expect(formatUsd(1_234_567.891)).toBe('$1,234,567.89')
  })
})

describe('modelCapabilities', () => {
  // [model id, vision, reasoning] — one row per family/generation we care about.
  const table: Array<[string, boolean, boolean]> = [
    // Anthropic Claude — multimodal from 3 onward; thinking from 3.7 / 4.x / Fable.
    ['claude-fable-5', true, true],
    ['claude-fable-5-1', true, true],
    ['claude-fable-5-2', true, true],
    ['claude-opus-5-6', true, true],
    ['claude-sonnet-5-6', true, true],
    ['claude-opus-5-5', true, true],
    ['claude-sonnet-5-5', true, true],
    ['claude-opus-4-8', true, true],
    ['claude-sonnet-4-6', true, true],
    ['claude-3-7-sonnet', true, true],
    ['claude-3-7-sonnet-20250219', true, true],
    ['claude-3-5-sonnet-20241022', true, false],
    ['claude-3-haiku-20240307', true, false], // Claude 3 Haiku: vision, no thinking
    ['claude-haiku-4-5', true, true], // 4.x Haiku exposes extended thinking
    ['claude-2.1', false, false], // legacy text-only
    ['claude-instant-1.2', false, false],
    // OpenAI GPT / o-series.
    ['gpt-4o', true, false],
    ['gpt-4o-mini', true, false],
    ['gpt-4.1', true, false],
    ['gpt-5', true, true],
    ['gpt-6.1-sol', true, true],
    ['gpt-6-luna', true, true],
    ['o1-preview', true, true],
    ['o3', true, true],
    ['o4-mini', true, true],
    ['gpt-4-turbo', false, false], // text-only legacy GPT-4
    ['gpt-3.5-turbo', false, false],
    // Google Gemini — multimodal from 1.5; thinking on 2.5 and the 3.x line.
    ['gemini-2.5-pro', true, true],
    ['gemini-2.5-flash', true, true],
    ['gemini-2.0-flash', true, false],
    ['gemini-1.5-pro', true, false],
    ['gemini-pro', false, false], // 1.0 was text-only
    // Gemini 3.x: the old `2\.`-only vision pattern reported these as text-only, and the
    // 2.5-only reasoning mirror reported them as non-reasoning. Both are wrong, and these
    // are shipped defaults — the same geminiSupportsThinking gate the request uses.
    ['gemini-3.5-flash', true, true],
    ['gemini-3.1-flash-lite', true, true],
    ['gemini-3.1-pro-preview', true, true],
    // Unknown / local models report nothing.
    ['llama-3.1-8b', false, false],
    ['qwen2.5-coder', false, false],
    ['', false, false]
  ]

  it.each(table)('maps %s to vision=%s reasoning=%s', (model, vision, reasoning) => {
    expect(modelCapabilities(model)).toEqual({ vision, reasoning })
  })

  it('does not false-positive the o-series on ordinary words', () => {
    expect(modelCapabilities('llama-3.1-8b').reasoning).toBe(false)
    expect(modelCapabilities('codex').reasoning).toBe(false)
  })

  it('is case-insensitive', () => {
    expect(modelCapabilities('Claude-Opus-4-8')).toEqual({ vision: true, reasoning: true })
    expect(modelCapabilities('GPT-4O')).toEqual({ vision: true, reasoning: false })
  })
})

describe('resolvePricing', () => {
  it('prefers listed prices over the family heuristic, per-field', () => {
    // A host-routed Claude: listed input/output win; the family heuristic still
    // supplies nothing for cache here (Claude uses the multiplier fallback), so
    // only the listed cache prices appear.
    const p = resolvePricing('anthropic/claude-sonnet-5', {
      inputPrice: 2.8,
      outputPrice: 14,
      cacheReadPrice: 0.28,
      cacheWritePrice: 3.5
    })
    expect(p).toEqual({ input: 2.8, output: 14, cacheRead: 0.28, cacheWrite: 3.5 })
  })

  it('falls back per-field to the heuristic when a listing is partial', () => {
    // Listed input only: output comes from the sonnet family heuristic.
    expect(resolvePricing('claude-sonnet-4-6', { inputPrice: 2.8 })).toMatchObject({
      input: 2.8,
      output: 15
    })
  })

  it('resolves a host-only model entirely from caps, and null without them', () => {
    expect(resolvePricing('deepseek/deepseek-r1', { inputPrice: 0.5, outputPrice: 2 })).toEqual({
      input: 0.5,
      output: 2
    })
    expect(resolvePricing('deepseek/deepseek-r1')).toBeNull()
    // A price for only one side can't make a usable pricing.
    expect(resolvePricing('deepseek/deepseek-r1', { inputPrice: 0.5 })).toBeNull()
  })

  it('keeps listed zero prices (free routes cost nothing, not heuristic rates)', () => {
    expect(resolvePricing('meta-llama/llama-3.3-70b:free', { inputPrice: 0, outputPrice: 0 })).toEqual({
      input: 0,
      output: 0
    })
  })
})

describe('resolveCapabilities', () => {
  it('prefers listed caps over the name heuristic', () => {
    // gpt-4o heuristically has vision but no reasoning; listed caps override both.
    expect(resolveCapabilities('gpt-4o', { vision: false, reasoning: true })).toEqual({
      vision: false,
      reasoning: true
    })
  })

  it('falls back per-field when a cap is absent', () => {
    // Only reasoning is listed; vision still comes from the gpt-4o heuristic (true).
    expect(resolveCapabilities('gpt-4o', { reasoning: true })).toEqual({
      vision: true,
      reasoning: true
    })
  })

  it('uses heuristics entirely when no caps are given', () => {
    expect(resolveCapabilities('claude-opus-4-8')).toEqual({ vision: true, reasoning: true })
  })

  it('lights up a host-routed id the heuristics do not recognize', () => {
    // deepseek-r1 matches no curated family, so heuristics report all-false; the
    // host's listed reasoning flag is what surfaces it.
    expect(resolveCapabilities('deepseek/deepseek-r1', { reasoning: true })).toEqual({
      vision: false,
      reasoning: true
    })
  })

  it('treats an absent model id as an unknown model instead of throwing', () => {
    // A selection with no model yet (persisted/IPC data the types do not guarantee)
    // once reached the heuristic and crashed the renderer with a .toLowerCase() on
    // undefined. An absent id now degrades to the conservative all-false default.
    const missing = undefined as unknown as string
    expect(() => resolveCapabilities(missing)).not.toThrow()
    expect(resolveCapabilities(missing)).toEqual({ vision: false, reasoning: false })
    expect(modelCapabilities(missing)).toEqual({ vision: false, reasoning: false })
    expect(resolvePricing(missing)).toBeNull()
    expect(resolveContextWindow(missing)).toBeNull()
  })
})

describe('scheduled price changes', () => {
  const before = new Date('2026-11-30T23:00:00Z')
  const after = new Date('2026-12-01T00:00:00Z')

  it('applies the rates in force on the day', () => {
    expect(resolvePricing('gemini-4-argon', undefined, before)).toEqual({ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 0 })
    expect(resolvePricing('gemini-4-argon', undefined, after)).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 })
    expect(turnCostUsd('gemini-4-argon', 1_000_000, 1_000_000, undefined, undefined, after)).toBeCloseTo(24, 9)
  })

  it('keeps Gemini 3.6-3.8 Flash at the current rate until it doubles on 2027-01-01', () => {
    expect(resolvePricing('gemini-3.8-flash', undefined, new Date('2026-12-31T12:00:00Z'))?.input).toBe(0.75)
    expect(resolvePricing('gemini-3.8-flash', undefined, new Date('2027-01-01T00:00:00Z'))?.input).toBe(1.5)
    // A retired Flash id falls to the current rate and carries no schedule.
    expect(modelPricing('gemini-2.0-flash')?.scheduled).toBeUndefined()
  })

  it('bills gemini-2.5-pro and gemini-2.5-flash at their redirect targets from 2026-12-01', () => {
    expect(resolvePricing('gemini-2.5-pro', undefined, before)).toMatchObject({ input: 1.25, output: 10 })
    expect(resolvePricing('gemini-2.5-pro', undefined, before)?.longContext?.above).toBe(200_000)
    // Served as 3.8 Flash: its rates, no long-prompt tier, and its 2027-01-01 doubling.
    expect(resolvePricing('gemini-2.5-pro', undefined, after)).toEqual(resolvePricing('gemini-3.8-flash', undefined, after))
    const nextYear = new Date('2027-01-01T00:00:00Z')
    expect(resolvePricing('gemini-2.5-pro', undefined, nextYear)).toEqual(resolvePricing('gemini-3.8-flash', undefined, nextYear))
    // Served as 3.5 Flash-Lite, which has no cache-read discount.
    expect(resolvePricing('gemini-2.5-flash', undefined, before)?.cacheRead).toBe(0.03)
    expect(resolvePricing('gemini-2.5-flash', undefined, after)).toEqual(resolvePricing('gemini-3.5-flash-lite', undefined, after))
    // Other 2.5 variants are not redirected.
    expect(modelPricing('gemini-2.5-flash-lite')?.scheduled).toBeUndefined()
    expect(modelPricing('gemini-2.5-flash-image')?.scheduled).toBeUndefined()
  })

  it('lets a host-listed price override the schedule', () => {
    expect(resolvePricing('gemini-4-argon', { inputPrice: 1, outputPrice: 3 }, after)).toMatchObject({ input: 1, output: 3 })
  })
})

describe('turnCostUsd long-context tier', () => {
  it('bills a whole request at the higher tier once its prompt passes the threshold', () => {
    // Haiku 5.5: $0.10/$0.50 up to 100K prompt tokens, $0.50/$2.50 above.
    expect(turnCostUsd('claude-haiku-5-5', 100_000, 1_000_000)).toBeCloseTo(0.01 + 0.5, 6)
    expect(turnCostUsd('claude-haiku-5-5', 100_001, 1_000_000)).toBeCloseTo(0.0500005 + 2.5, 6)
  })

  it('counts cache reads toward the threshold and prices them at the tier', () => {
    // 150K prompt, 120K of it from cache: over the threshold, so cache reads bill at 0.1x of $0.50.
    const cost = turnCostUsd('claude-haiku-5-5', 150_000, 0, { readTokens: 120_000 })
    expect(cost).toBeCloseTo((30_000 * 0.5 + 120_000 * 0.05) / 1_000_000, 9)
  })

  it('ignores the tier when the host lists its own flat price', () => {
    const cost = turnCostUsd('claude-haiku-5-5', 500_000, 0, undefined, { inputPrice: 1, outputPrice: 2 })
    expect(cost).toBeCloseTo(0.5, 9)
  })
})

describe('resolveToolSupport', () => {
  it('returns the listed value when known', () => {
    expect(resolveToolSupport({ tools: true })).toBe(true)
    expect(resolveToolSupport({ tools: false })).toBe(false)
  })

  it('returns null (unknown) when unlisted and no model id is given', () => {
    expect(resolveToolSupport({})).toBeNull()
    expect(resolveToolSupport(undefined)).toBeNull()
  })

  it('falls back to the id for hosted families that all call tools, never answering false', () => {
    expect(resolveToolSupport(undefined, 'claude-opus-5-5')).toBe(true)
    expect(resolveToolSupport(undefined, 'gpt-6.1-sol')).toBe(true)
    expect(resolveToolSupport(undefined, 'gemini-3.8-flash')).toBe(true)
    // An open model the id can't vouch for stays unknown, so a local probe can decide.
    expect(resolveToolSupport(undefined, 'llama3.1:latest')).toBeNull()
    expect(resolveToolSupport(undefined, 'o1-preview')).toBeNull()
    // A listed value always wins over the id.
    expect(resolveToolSupport({ tools: false }, 'gpt-4o')).toBe(false)
  })
})

describe('resolveContextWindow', () => {
  it('prefers a listed context window', () => {
    expect(resolveContextWindow('gpt-4o', { contextWindow: 64_000 })).toBe(64_000)
  })

  it('falls back to the family heuristic when unlisted', () => {
    expect(resolveContextWindow('gpt-4o')).toBe(contextWindowFor('gpt-4o'))
  })

  it('returns null for an unknown id with no listed window', () => {
    expect(resolveContextWindow('deepseek/deepseek-r1')).toBeNull()
  })
})

describe('accumulateModelUsage', () => {
  const turn = (over: Partial<Parameters<typeof accumulateModelUsage>[1]> = {}) => ({
    inputTokens: 100,
    outputTokens: 50,
    cost: 0.01,
    ...over
  })

  it('tallies per model, in first-seen order', () => {
    let t = accumulateModelUsage([], turn({ model: 'claude' }))
    t = accumulateModelUsage(t, turn({ model: 'gpt-5', cost: 0.02 }))
    t = accumulateModelUsage(t, turn({ model: 'claude', cost: 0.01 }))
    expect(t.map((m) => m.model)).toEqual(['claude', 'gpt-5'])
    expect(t[0]).toMatchObject({ inputTokens: 200, outputTokens: 100, cost: 0.02 })
    expect(t[1]).toMatchObject({ inputTokens: 100, cost: 0.02 })
  })

  it('sums the cache split per model', () => {
    let t = accumulateModelUsage([], turn({ model: 'claude', cacheReadTokens: 800, cacheWriteTokens: 40 }))
    t = accumulateModelUsage(t, turn({ model: 'claude', cacheReadTokens: 200 }))
    expect(t[0].cacheReadTokens).toBe(1000)
    expect(t[0].cacheWriteTokens).toBe(40)
  })

  it('labels a model-less turn "session" rather than inventing a name', () => {
    const t = accumulateModelUsage([], turn())
    expect(t[0].model).toBe('session')
  })

  it('does not mutate the input tallies (pure)', () => {
    const before = accumulateModelUsage([], turn({ model: 'claude' }))
    const snapshot = JSON.parse(JSON.stringify(before))
    accumulateModelUsage(before, turn({ model: 'claude' }))
    expect(before).toEqual(snapshot)
  })
})

describe('sessionUsageFromConversation', () => {
  // The reopen regression: the per-model breakdown and cache split are PERSISTED,
  // so mapping them back is what makes them survive a reopen. Dropping them (as the
  // old inline map did) made the breakdown panel silently disappear until the next
  // live turn.
  it('carries the per-model breakdown and cache split, not just the aggregate', () => {
    const s = sessionUsageFromConversation({
      inputTokens: 1200,
      outputTokens: 800,
      cost: 0.42,
      cacheReadTokens: 900,
      perModel: [
        { model: 'claude', inputTokens: 1000, outputTokens: 700, cost: 0.4, cacheReadTokens: 900, cacheWriteTokens: 0 },
        { model: 'haiku', inputTokens: 200, outputTokens: 100, cost: 0.02, cacheReadTokens: 0, cacheWriteTokens: 0 }
      ]
    })
    expect(s).toEqual({
      context: 1200,
      output: 800,
      cost: 0.42,
      cacheRead: 900,
      perModel: [
        { model: 'claude', inputTokens: 1000, outputTokens: 700, cost: 0.4, cacheReadTokens: 900, cacheWriteTokens: 0 },
        { model: 'haiku', inputTokens: 200, outputTokens: 100, cost: 0.02, cacheReadTokens: 0, cacheWriteTokens: 0 }
      ]
    })
  })

  // A conversation persisted before per-model tracking has neither field.
  it('maps a pre-upgrade conversation without inventing fields', () => {
    const s = sessionUsageFromConversation({ inputTokens: 100, outputTokens: 50, cost: 0 })
    expect(s).toEqual({ context: 100, output: 50, cost: 0, cacheRead: undefined, perModel: undefined })
  })
})

describe('unattributedUsage', () => {
  const m = (model: string, over: Partial<ModelUsage> = {}): ModelUsage => ({
    model,
    inputTokens: 100,
    outputTokens: 50,
    cost: 0.01,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...over
  })

  it('is null when there is no breakdown, or the rows add up (allowing float drift)', () => {
    expect(unattributedUsage({ context: 1, output: 50, cost: 0.01 })).toBeNull()
    expect(unattributedUsage({ context: 1, output: 50, cost: 0.01, perModel: [] })).toBeNull()
    expect(unattributedUsage({ context: 1, output: 100, cost: 0.1 + 0.2, perModel: [m('a', { cost: 0.1 }), m('b', { cost: 0.2 })] })).toBeNull()
  })

  it('returns the shortfall as one "Earlier models" row', () => {
    const row = unattributedUsage({
      context: 121_596,
      output: 117_527,
      cost: 30.1120243,
      cacheRead: 724_768,
      perModel: [m('claude-haiku-4-5', { outputTokens: 691, cost: 0.2279633, cacheReadTokens: 724_768 })]
    })
    expect(row).toMatchObject({ model: 'Earlier models', inputTokens: 0, outputTokens: 116_836, cacheReadTokens: 0 })
    expect(row?.cost).toBeCloseTo(29.884061, 5)
  })

  it('never reports a negative amount when a row exceeds the total', () => {
    const row = unattributedUsage({ context: 1, output: 10_000, cost: 0.001, perModel: [m('a', { cost: 0.5 })] })
    expect(row).toMatchObject({ outputTokens: 9_950, cost: 0 })
  })
})
