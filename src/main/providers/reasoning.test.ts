import { describe, it, expect } from 'vitest'
import {
  anthropicThinking,
  anthropicPreservesThinking,
  anthropicSupportsThinking,
  anthropicSupportsInterleavedThinking,
  anthropicSupportsXhigh,
  anthropicThinksByDefault,
  anthropicUsesLegacyThinking,
  openaiReasoningEffort,
  openaiResponsesReasoning,
  openaiSupportsReasoning,
  geminiThinkingBudget,
  geminiSupportsThinking,
  anthropicMaxTokens,
  ANTHROPIC_FALLBACK_REPLY_HEADROOM,
  ANTHROPIC_REPLY_HEADROOM
} from './reasoning'

describe('anthropic thinking', () => {
  it('is null when off or unsupported', () => {
    expect(anthropicThinking('claude-opus-4-8', 'off')).toBeNull()
    expect(anthropicThinking('claude-opus-4-8', undefined)).toBeNull()
    expect(anthropicThinking('claude-3-5-sonnet', 'high')).toBeNull()
  })

  it('gates on model support', () => {
    expect(anthropicSupportsThinking('claude-fable-5')).toBe(true)
    expect(anthropicSupportsThinking('claude-opus-4-8')).toBe(true)
    expect(anthropicSupportsThinking('claude-sonnet-4-6')).toBe(true)
    expect(anthropicSupportsThinking('claude-haiku-4-5')).toBe(true)
    expect(anthropicSupportsThinking('claude-3-5-sonnet')).toBe(false)
  })

  // The 5.x Opus / Sonnet lines matched no family in the old 4.x-only gate, so a
  // fetched Opus 5.5 was silently sent no thinking config at all.
  it('gates the Claude 5.x generation on every host', () => {
    for (const id of [
      'claude-opus-5-5',
      'claude-opus-5',
      'claude-sonnet-5-5',
      'claude-sonnet-5',
      'claude-fable-5-1',
      'claude-fable-5-2',
      'anthropic.claude-opus-5-5',
      'claude-sonnet-5-5@20260901'
    ]) {
      expect(anthropicSupportsThinking(id)).toBe(true)
      expect(anthropicUsesLegacyThinking(id)).toBe(false)
      expect(anthropicSupportsXhigh(id)).toBe(true)
      expect(anthropicThinking(id, 'xhigh')).toMatchObject({ kind: 'adaptive', effort: 'xhigh' })
    }
  })

  it('flags only the prefix-bound (preserved thinking) releases', () => {
    for (const id of [
      'claude-opus-5-6',
      'claude-sonnet-5-6',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-fable-5-1',
      'claude-fable-5-2',
      'anthropic.claude-fable-5-2',
      'anthropic.claude-opus-5-5'
    ]) {
      expect(anthropicPreservesThinking(id)).toBe(true)
    }
    for (const id of ['claude-opus-5', 'claude-sonnet-5', 'claude-fable-5', 'claude-mythos-5-1', 'claude-opus-4-8']) {
      expect(anthropicPreservesThinking(id)).toBe(false)
    }
  })

  it('maps off to the lowest effort on models that think regardless', () => {
    for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-mythos-5']) {
      expect(anthropicThinksByDefault(id)).toBe(true)
      expect(anthropicThinking(id, 'off')).toMatchObject({ kind: 'adaptive', effort: 'low', display: 'omitted' })
      expect(anthropicThinking(id, undefined)).toMatchObject({ effort: 'low' })
    }
    for (const id of ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5']) {
      expect(anthropicThinksByDefault(id)).toBe(false)
      expect(anthropicThinking(id, 'off')).toBeNull()
    }
  })

  it('runs Haiku 5.5 adaptive, on by default and prefix-bound, without an xhigh tier', () => {
    for (const id of ['claude-haiku-5-5', 'anthropic.claude-haiku-5-5']) {
      expect(anthropicSupportsThinking(id)).toBe(true)
      expect(anthropicUsesLegacyThinking(id)).toBe(false)
      expect(anthropicThinksByDefault(id)).toBe(true)
      expect(anthropicPreservesThinking(id)).toBe(true)
      expect(anthropicSupportsXhigh(id)).toBe(false)
      expect(anthropicThinking(id, 'xhigh')).toMatchObject({ kind: 'adaptive', effort: 'high' })
      expect(anthropicThinking(id, 'off')).toMatchObject({ effort: 'low', display: 'omitted' })
    }
    // Haiku 4.5 keeps the legacy budget shape.
    expect(anthropicUsesLegacyThinking('claude-haiku-4-5')).toBe(true)
  })

  it('clamps xhigh on the 4.6 line, which tops out at high', () => {
    expect(anthropicSupportsXhigh('claude-opus-4-6')).toBe(false)
    expect(anthropicSupportsXhigh('claude-sonnet-4-6')).toBe(false)
    expect(anthropicThinking('claude-sonnet-4-6', 'xhigh')).toMatchObject({ effort: 'high' })
  })

  it('routes Fable through adaptive thinking with the xhigh tier', () => {
    // Fable has no legacy budget shape and does expose xhigh, like Opus 4.7/4.8.
    expect(anthropicThinking('claude-fable-5', 'high')).toMatchObject({
      kind: 'adaptive',
      effort: 'high',
      display: 'summarized'
    })
    expect(anthropicThinking('claude-fable-5', 'xhigh')).toMatchObject({ effort: 'xhigh' })
  })

  // Opus 4.7/4.8 (and Fable/Mythos) 400 on the legacy enabled+budget_tokens shape;
  // they must use adaptive thinking + effort. This is the regression we're fixing.
  it('uses adaptive thinking + effort on 4.6+ models, never budget_tokens', () => {
    for (const model of [
      'claude-opus-4-8',
      'claude-opus-4-7',
      'claude-sonnet-4-6',
      'claude-opus-4-6'
    ]) {
      const t = anthropicThinking(model, 'high')
      expect(t).toMatchObject({ kind: 'adaptive', effort: 'high', display: 'summarized' })
      expect(t).not.toHaveProperty('budgetTokens')
    }
  })

  it('passes xhigh through on Opus 4.7+ but clamps it to high on 4.6', () => {
    expect(anthropicThinking('claude-opus-4-8', 'xhigh')).toMatchObject({ effort: 'xhigh' })
    expect(anthropicThinking('claude-opus-4-7', 'xhigh')).toMatchObject({ effort: 'xhigh' })
    expect(anthropicThinking('claude-sonnet-4-6', 'xhigh')).toMatchObject({ effort: 'high' })
    expect(anthropicThinking('claude-opus-4-6', 'xhigh')).toMatchObject({ effort: 'high' })
  })

  it('uses legacy budget thinking on pre-4.6 models and Haiku 4.5', () => {
    for (const model of [
      'claude-3-7-sonnet-20250219',
      'claude-opus-4-20250514',
      'claude-sonnet-4-20250514',
      'claude-opus-4-1-20250805',
      'claude-opus-4-5-20251101',
      'claude-sonnet-4-5-20250929',
      'claude-haiku-4-5'
    ]) {
      const t = anthropicThinking(model, 'high')
      expect(t?.kind).toBe('budget')
    }
  })

  it('flags interleaved thinking on legacy Claude 4 Opus/Sonnet, not on 3.7 or Haiku 4.5', () => {
    // Supported: the 4.x Opus/Sonnet legacy line takes the interleaved beta.
    for (const model of [
      'claude-opus-4-20250514',
      'claude-sonnet-4-20250514',
      'claude-opus-4-1-20250805',
      'claude-opus-4-5-20251101',
      'claude-sonnet-4-5-20250929'
    ]) {
      expect(anthropicSupportsInterleavedThinking(model)).toBe(true)
      expect(anthropicThinking(model, 'high')).toMatchObject({ kind: 'budget', interleaved: true })
    }
    // Unsupported legacy models: header would be rejected (3.7) or ignored (Haiku 4.5).
    for (const model of ['claude-3-7-sonnet-20250219', 'claude-haiku-4-5']) {
      expect(anthropicSupportsInterleavedThinking(model)).toBe(false)
      expect(anthropicThinking(model, 'high')).toMatchObject({ kind: 'budget', interleaved: false })
    }
    // Adaptive models never carry the flag (they interleave automatically).
    expect(anthropicSupportsInterleavedThinking('claude-opus-4-8')).toBe(false)
  })

  it('keeps budget < max_tokens on the legacy path', () => {
    const t = anthropicThinking('claude-haiku-4-5', 'high')
    expect(t?.kind).toBe('budget')
    if (t?.kind === 'budget') {
      expect(t.budgetTokens).toBeGreaterThanOrEqual(1024)
      expect(t.maxTokens).toBe(t.budgetTokens + ANTHROPIC_REPLY_HEADROOM)
      expect(t.maxTokens).toBeGreaterThan(t.budgetTokens)
    }
  })

  it('scales max_tokens sizing with effort', () => {
    const low = anthropicThinking('claude-opus-4-8', 'low')!
    const high = anthropicThinking('claude-opus-4-8', 'high')!
    expect(high.maxTokens).toBeGreaterThan(low.maxTokens)
  })
})

describe('anthropic thinking gates across cloud hosts', () => {
  /**
   * The same model reached through Bedrock or Vertex must resolve to the same
   * thinking config as the first-party id. Only the host addressing differs, and
   * getting it wrong fails silently at the type level but 400s on the wire.
   */
  const SAME_MODEL_IDS: Array<[string, string, string]> = [
    // [first-party, Bedrock, Vertex]
    ['claude-opus-4-8', 'anthropic.claude-opus-4-8', 'claude-opus-4-8@20260101'],
    ['claude-opus-4-5', 'anthropic.claude-opus-4-5', 'claude-opus-4-5@20251101'],
    ['claude-haiku-4-5', 'anthropic.claude-haiku-4-5', 'claude-haiku-4-5@20251001'],
    ['claude-sonnet-4-20250514', 'anthropic.claude-sonnet-4-20250514', 'claude-sonnet-4@20250514']
  ]

  it.each(SAME_MODEL_IDS)('resolves %s the same on every host', (direct, bedrock, vertex) => {
    const expected = anthropicThinking(direct, 'high')
    expect(anthropicThinking(bedrock, 'high')).toEqual(expected)
    expect(anthropicThinking(vertex, 'high')).toEqual(expected)
  })

  it("treats Vertex's @-dated 4.0 snapshot as legacy, like the dashed form", () => {
    // The `@` separator is the whole reason the snapshot regexes accept `[-@]`:
    // matching only `-` sent this id adaptive thinking, which it rejects.
    expect(anthropicUsesLegacyThinking('claude-sonnet-4@20250514')).toBe(true)
    expect(anthropicSupportsInterleavedThinking('claude-sonnet-4@20250514')).toBe(true)
    expect(anthropicThinking('claude-sonnet-4@20250514', 'high')).toMatchObject({
      kind: 'budget',
      interleaved: true
    })
  })

  it('keeps adaptive-only models off the legacy path on every host', () => {
    for (const id of ['anthropic.claude-opus-4-8', 'claude-opus-4-8@20260101', 'claude-sonnet-4-6']) {
      expect(anthropicUsesLegacyThinking(id)).toBe(false)
      expect(anthropicThinking(id, 'high')).toMatchObject({ kind: 'adaptive' })
    }
  })

  it('still offers xhigh on a prefixed or dated Opus 4.8', () => {
    expect(anthropicSupportsXhigh('anthropic.claude-opus-4-8')).toBe(true)
    expect(anthropicSupportsXhigh('claude-opus-4-8@20260101')).toBe(true)
    expect(anthropicThinking('anthropic.claude-opus-4-8', 'xhigh')).toMatchObject({
      effort: 'xhigh'
    })
  })
})

describe('openai reasoning_effort', () => {
  it('only for reasoning models', () => {
    expect(openaiSupportsReasoning('o3')).toBe(true)
    expect(openaiSupportsReasoning('o4-mini')).toBe(true)
    expect(openaiSupportsReasoning('gpt-5')).toBe(true)
    expect(openaiSupportsReasoning('gpt-6.1-sol')).toBe(true)
    expect(openaiSupportsReasoning('gpt-6-astra')).toBe(true)
    expect(openaiSupportsReasoning('gpt-4o')).toBe(false)
    expect(openaiReasoningEffort('gpt-4o', 'high')).toBeUndefined()
    expect(openaiReasoningEffort('o3', 'medium')).toBe('medium')
    expect(openaiReasoningEffort('o3', 'off')).toBeUndefined()
  })

  it('clamps xhigh to high for the Chat Completions path', () => {
    expect(openaiReasoningEffort('gpt-5', 'xhigh')).toBe('high')
  })

  it('honors a host-listed capability over the id heuristic', () => {
    // A host-routed reasoning model the regex doesn't recognize still gets an effort.
    expect(openaiReasoningEffort('deepseek/deepseek-r1', 'high')).toBeUndefined()
    expect(openaiReasoningEffort('deepseek/deepseek-r1', 'high', true)).toBe('high')
    // An explicit false suppresses it even for a model the heuristic would match.
    expect(openaiReasoningEffort('gpt-5', 'medium', false)).toBeUndefined()
    // Still gated on effort being on.
    expect(openaiReasoningEffort('deepseek/deepseek-r1', 'off', true)).toBeUndefined()
  })
})

describe('openai Responses reasoning', () => {
  it('passes xhigh through and defaults summary to auto', () => {
    expect(openaiResponsesReasoning('gpt-5.1', 'xhigh')).toEqual({ effort: 'xhigh', summary: 'auto' })
  })

  it('honors an explicit summary mode and omits it when none', () => {
    expect(openaiResponsesReasoning('o3', 'high', 'detailed')).toEqual({ effort: 'high', summary: 'detailed' })
    expect(openaiResponsesReasoning('o3', 'high', 'none')).toEqual({ effort: 'high' })
  })

  it('is undefined when off or unsupported', () => {
    expect(openaiResponsesReasoning('gpt-5', 'off')).toBeUndefined()
    expect(openaiResponsesReasoning('gpt-4o', 'high')).toBeUndefined()
  })
})

describe('xhigh clamping for providers without an xhigh tier', () => {
  // Opus 4.7+ has an xhigh tier (covered in the anthropic describe). Sonnet 4.6
  // and the 4.6 line do not, so xhigh must collapse onto high there.
  it('anthropic clamps xhigh to high on models without an xhigh tier', () => {
    const high = anthropicThinking('claude-sonnet-4-6', 'high')!
    const xhigh = anthropicThinking('claude-sonnet-4-6', 'xhigh')!
    expect(xhigh).toEqual(high)
  })

  it('gemini clamps xhigh to its high budget', () => {
    expect(geminiThinkingBudget('gemini-2.5-pro', 'xhigh')).toBe(
      geminiThinkingBudget('gemini-2.5-pro', 'high')
    )
  })
})

describe('gemini thinking budget', () => {
  it('only for 2.5 models', () => {
    expect(geminiSupportsThinking('gemini-2.5-pro')).toBe(true)
    expect(geminiSupportsThinking('gemini-2.0-flash')).toBe(false)
    expect(geminiThinkingBudget('gemini-2.0-flash', 'high')).toBeUndefined()
    expect(geminiThinkingBudget('gemini-2.5-flash', 'low')).toBeGreaterThan(0)
    expect(geminiThinkingBudget('gemini-2.5-pro', 'off')).toBeUndefined()
  })

  // The 2.5-only gate predated Gemini 3 and sent NO thinkingConfig to the 3.x line, so
  // reasoning silently never happened on the models we now ship as defaults — no error,
  // just a missing capability. Pin the shipped 3.x ids so that can't regress.
  it('covers the shipped 3.x line', () => {
    expect(geminiSupportsThinking('gemini-3.5-flash')).toBe(true)
    expect(geminiSupportsThinking('gemini-3.1-flash-lite')).toBe(true)
    expect(geminiSupportsThinking('gemini-3.1-pro-preview')).toBe(true)
    // The generation is a range, so Gemini 4 reasons too (the old 3.x-only gate missed it).
    expect(geminiSupportsThinking('gemini-4-argon')).toBe(true)
    expect(geminiThinkingBudget('gemini-3.5-flash', 'low')).toBeGreaterThan(0)
    expect(geminiThinkingBudget('gemini-3.1-flash-lite', 'high')).toBeGreaterThan(0)
    expect(geminiThinkingBudget('gemini-3.5-flash', 'off')).toBeUndefined()
  })
})

describe('anthropicMaxTokens', () => {
  it('adds the reply headroom to the thinking budget', () => {
    expect(anthropicMaxTokens('claude-opus-5-5')).toBe(ANTHROPIC_REPLY_HEADROOM)
    expect(anthropicMaxTokens('claude-opus-5-5', 16_000)).toBe(16_000 + ANTHROPIC_REPLY_HEADROOM)
  })

  it("clamps to the model's output ceiling", () => {
    // Claude 3.5 tops out at 8K and Opus 4.1 at 32K: a larger max_tokens is a 400.
    expect(anthropicMaxTokens('claude-3-5-haiku-20241022')).toBe(8192)
    expect(anthropicMaxTokens('claude-opus-4-1', 16_000)).toBe(32_000)
  })

  it('keeps the long-standing headroom for an id whose ceiling is unknown', () => {
    expect(anthropicMaxTokens('claude-test')).toBe(ANTHROPIC_FALLBACK_REPLY_HEADROOM)
    expect(anthropicMaxTokens('claude-test', 4096)).toBe(4096 + ANTHROPIC_FALLBACK_REPLY_HEADROOM)
  })

  it('leaves every legacy thinking model room above its largest budget', () => {
    for (const model of [
      'claude-3-7-sonnet-20250219',
      'claude-opus-4-20250514',
      'claude-opus-4-1',
      'claude-opus-4-5',
      'claude-sonnet-4-5',
      'claude-haiku-4-5'
    ]) {
      const t = anthropicThinking(model, 'xhigh')
      expect(t?.kind, model).toBe('budget')
      if (t?.kind === 'budget') expect(t.maxTokens, model).toBeGreaterThan(t.budgetTokens)
    }
  })
})
