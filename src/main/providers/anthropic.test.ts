import { describe, it, expect, vi, beforeEach } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import type { ChatMessage, ChatRequest } from '@shared/agent'
import { isRetryableError } from '../agent/retry'
import {
  markMessagesCacheBreakpoint,
  createAnthropicProvider,
  isStaleThinkingError,
  toAnthropicMessages
} from './anthropic'

/** Fails if any two adjacent messages share a role — the API 400s on that. */
function assertNoConsecutiveSameRole(out: Anthropic.MessageParam[]): void {
  for (let i = 1; i < out.length; i++) {
    expect(out[i].role, `messages ${i - 1} and ${i} are both '${out[i].role}'`).not.toBe(out[i - 1].role)
  }
}

/** Flatten a mapped message's content into an array of blocks for assertions. */
function blocksOf(m: Anthropic.MessageParam): Array<Record<string, unknown>> {
  return (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]) as Array<
    Record<string, unknown>
  >
}

// Mock the lazily-imported SDK so we can capture the exact request body the
// provider builds — the wire shape is what drifted out from under the unit tests.
const h = vi.hoisted(() => ({ stream: vi.fn() }))
vi.mock('@anthropic-ai/sdk', () => {
  class FakeAnthropic {
    messages = { stream: h.stream }
    constructor(_opts: unknown) {}
  }
  return { default: FakeAnthropic }
})

function fakeStream(): unknown {
  return {
    async *[Symbol.asyncIterator]() {
      // no events — we only care about the request, not the response
    },
    finalMessage: async () => ({
      content: [],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 }
    })
  }
}

/** Run a turn against the mocked SDK and return the request body it was sent. */
async function captureRequest(
  req: Partial<ChatRequest> & { model: string }
): Promise<Record<string, unknown>> {
  h.stream.mockReturnValue(fakeStream())
  const provider = createAnthropicProvider('sk-test')
  const gen = provider.streamChat({
    messages: [{ role: 'user', content: 'hi' }],
    ...req
  } as ChatRequest)
  // Drain the generator so the request is actually issued.
  while (!(await gen.next()).done) {
    /* drain */
  }
  return h.stream.mock.calls.at(-1)![0] as Record<string, unknown>
}

/** The per-request options (2nd arg) the SDK was called with — headers, signal. */
function lastRequestOptions(): { headers?: Record<string, string> } {
  return (h.stream.mock.calls.at(-1)![1] ?? {}) as { headers?: Record<string, string> }
}

describe('anthropic request reasoning params', () => {
  beforeEach(() => h.stream.mockReset())

  it('sends adaptive thinking + output_config.effort for Opus 4.8 (never the legacy shape)', async () => {
    const params = await captureRequest({ model: 'claude-opus-4-8', reasoningEffort: 'high' })
    expect(params.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(params.output_config).toEqual({ effort: 'high' })
    // The removed shape must never reach the SDK — sending it is the 400 we fixed.
    const json = JSON.stringify(params)
    expect(json).not.toContain('budget_tokens')
    expect(json).not.toContain('"enabled"')
  })

  it('passes xhigh through for Opus 4.8', async () => {
    const params = await captureRequest({ model: 'claude-opus-4-8', reasoningEffort: 'xhigh' })
    expect(params.output_config).toEqual({ effort: 'xhigh' })
  })

  it('sends legacy enabled+budget_tokens for Haiku 4.5', async () => {
    const params = await captureRequest({ model: 'claude-haiku-4-5', reasoningEffort: 'high' })
    expect(params.thinking).toMatchObject({ type: 'enabled' })
    expect((params.thinking as { budget_tokens: number }).budget_tokens).toBeGreaterThan(0)
    expect(params.output_config).toBeUndefined()
  })

  it('adds the interleaved-thinking beta header on a legacy Claude 4 model', async () => {
    await captureRequest({ model: 'claude-sonnet-4-5-20250929', reasoningEffort: 'high' })
    expect(lastRequestOptions().headers?.['anthropic-beta']).toBe('interleaved-thinking-2025-05-14')
  })

  it('does not send the interleaved beta header where it is unsupported or automatic', async () => {
    // Haiku 4.5 ignores it, Opus 4.8 interleaves via adaptive thinking, off = no thinking.
    for (const req of [
      { model: 'claude-haiku-4-5', reasoningEffort: 'high' as const },
      { model: 'claude-opus-4-8', reasoningEffort: 'high' as const },
      { model: 'claude-sonnet-4-5-20250929', reasoningEffort: 'off' as const }
    ]) {
      await captureRequest(req)
      expect(lastRequestOptions().headers?.['anthropic-beta']).toBeUndefined()
    }
  })

  it('opts preserved-thinking models into drop_block so an edited history does not 400', async () => {
    for (const model of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2']) {
      const params = await captureRequest({ model, reasoningEffort: 'high' })
      expect(params.thinking).toEqual({
        type: 'adaptive',
        display: 'summarized',
        block_binding: { prefix_mismatch_behavior: 'drop_block' }
      })
      expect(lastRequestOptions().headers?.['anthropic-beta']).toBe('thinking-binding-controls-2026-08-01')
    }
  })

  it('leaves models without prefix-bound thinking on the plain adaptive shape', async () => {
    for (const model of ['claude-opus-4-8', 'claude-opus-5', 'claude-sonnet-5', 'claude-fable-5']) {
      const params = await captureRequest({ model, reasoningEffort: 'high' })
      expect(params.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
      expect(lastRequestOptions().headers?.['anthropic-beta']).toBeUndefined()
    }
  })

  it('omits thinking and output_config when reasoning is off', async () => {
    const params = await captureRequest({ model: 'claude-opus-4-8', reasoningEffort: 'off' })
    expect(params.thinking).toBeUndefined()
    expect(params.output_config).toBeUndefined()
  })
})

describe('markMessagesCacheBreakpoint', () => {
  it('converts a trailing string message into a cached text block', () => {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: 'hello' }]
    markMessagesCacheBreakpoint(messages)
    const content = messages[0].content as Array<{ type: string; cache_control?: unknown }>
    expect(Array.isArray(content)).toBe(true)
    expect(content[0]).toMatchObject({ type: 'text', text: 'hello', cache_control: { type: 'ephemeral' } })
  })

  it('marks the last block of an array-content message', () => {
    const messages: Anthropic.MessageParam[] = [
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'a' },
          { type: 'tool_result', tool_use_id: 't2', content: 'b' }
        ]
      }
    ]
    markMessagesCacheBreakpoint(messages)
    const content = messages[0].content as Array<{ cache_control?: unknown }>
    expect(content[0].cache_control).toBeUndefined()
    expect(content[1].cache_control).toEqual({ type: 'ephemeral' })
  })

  it('only marks the most recent message and the tail of the request before it', () => {
    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'reply' },
      { role: 'user', content: 'second' },
      { role: 'assistant', content: 'reply again' },
      { role: 'user', content: 'third' }
    ]
    markMessagesCacheBreakpoint(messages)
    expect(typeof messages[0].content).toBe('string') // untouched
    expect(typeof messages[1].content).toBe('string')
    expect(typeof messages[3].content).toBe('string')
    // Where the previous request ended (and wrote its cache entry), then the moving edge.
    expect(messages[2].content).toEqual([{ type: 'text', text: 'second', cache_control: { type: 'ephemeral' } }])
    expect(messages[4].content).toEqual([{ type: 'text', text: 'third', cache_control: { type: 'ephemeral' } }])
  })

  it('marks only the last message of a conversation with no reply yet', () => {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: 'first' }]
    markMessagesCacheBreakpoint(messages)
    expect(messages[0].content).toEqual([{ type: 'text', text: 'first', cache_control: { type: 'ephemeral' } }])
  })

  it('anchors on the last tool result of the previous request, not on the reply or its calls', () => {
    const messages = toAnthropicMessages(
      [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'read_file', arguments: {} }] },
        { role: 'tool', content: 'A', toolCallId: 'a', toolName: 'read_file' },
        {
          role: 'assistant',
          content: 'two more',
          toolCalls: [
            { id: 'b', name: 'read_file', arguments: {} },
            { id: 'c', name: 'read_file', arguments: {} }
          ]
        },
        { role: 'tool', content: 'B', toolCallId: 'b', toolName: 'read_file' },
        { role: 'tool', content: 'C', toolCallId: 'c', toolName: 'read_file' }
      ],
      false
    )
    markMessagesCacheBreakpoint(messages)
    const marked = messages.flatMap((m, i) =>
      blocksOf(m).flatMap((b, j) => (b.cache_control ? [`${i}:${j}:${String(b.tool_use_id ?? b.type)}`] : []))
    )
    expect(marked).toEqual(['2:0:a', '4:1:c'])
  })

  it('is a no-op on an empty list', () => {
    expect(() => markMessagesCacheBreakpoint([])).not.toThrow()
  })
})

describe('anthropic cache breakpoints across a tool loop', () => {
  beforeEach(() => h.stream.mockReset())

  it('sends no prompt cache key: the Messages API routes on the breakpoints', async () => {
    const body = await captureRequest({ model: 'claude-sonnet-5', promptCacheKey: 'abc123' })
    expect(JSON.stringify(body)).not.toContain('abc123')
    expect(JSON.stringify(lastRequestOptions())).not.toContain('abc123')
  })

  /** Every block carrying cache_control in a request body, as `where:id`. */
  function breakpoints(body: Record<string, unknown>): string[] {
    const out: string[] = []
    for (const t of (body.tools as Array<Record<string, unknown>> | undefined) ?? []) {
      if (t.cache_control) out.push(`tool:${String(t.name)}`)
    }
    for (const s of (body.system as Array<Record<string, unknown>> | undefined) ?? []) {
      if (s.cache_control) out.push('system')
    }
    const messages = body.messages as Anthropic.MessageParam[]
    messages.forEach((m, i) =>
      blocksOf(m).forEach((b, j) => {
        if (b.cache_control) out.push(`message:${i}:${j}`)
      })
    )
    return out
  }

  /**
   * The request as the API hashes it for the cache: markers dropped (they place
   * entries, they are not content) and a bare string as the text block it stands for.
   */
  function hashed(messages: Anthropic.MessageParam[]): unknown {
    return JSON.parse(
      JSON.stringify(messages.map((m) => ({ role: m.role, content: blocksOf(m) })), (k, v) =>
        k === 'cache_control' ? undefined : v
      )
    )
  }

  it('keeps 4 breakpoints, the 4th on the previous request\'s last block, as a big parallel batch lands', async () => {
    const tools = [
      { name: 'read_file', description: 'read', parameters: { type: 'object' } },
      { name: 'glob', description: 'glob', parameters: { type: 'object' } }
    ]
    const history: ChatMessage[] = [{ role: 'user', content: 'audit the repo' }]
    const bodies: Record<string, unknown>[] = []
    // Iterations of 1, 12 and 15 parallel calls: each batch adds far more than 20 blocks.
    for (const n of [1, 12, 15, 2]) {
      bodies.push(await captureRequest({ model: 'claude-sonnet-5', system: 'sys', tools, messages: [...history] }))
      const calls = Array.from({ length: n }, (_, i) => ({ id: `t${history.length}-${i}`, name: 'read_file', arguments: { i } }))
      history.push({ role: 'assistant', content: `batch of ${n}`, toolCalls: calls })
      for (const c of calls) history.push({ role: 'tool', content: `result ${c.id}`, toolCallId: c.id, toolName: 'read_file' })
    }
    bodies.push(await captureRequest({ model: 'claude-sonnet-5', system: 'sys', tools, messages: [...history] }))

    for (let k = 0; k < bodies.length; k++) {
      const marks = breakpoints(bodies[k])
      // Never past the API's limit of 4 per request.
      expect(marks.length).toBeLessThanOrEqual(4)
      expect(marks.slice(0, 2)).toEqual(['tool:glob', 'system'])
      const messages = bodies[k].messages as Anthropic.MessageParam[]
      const lastIdx = messages.length - 1
      expect(marks.at(-1)).toBe(`message:${lastIdx}:${blocksOf(messages[lastIdx]).length - 1}`)
      if (k === 0) {
        expect(marks).toHaveLength(3)
        continue
      }
      expect(marks).toHaveLength(4)
      // The 4th sits on exactly the block the previous request put its moving breakpoint on...
      const prev = bodies[k - 1].messages as Anthropic.MessageParam[]
      const prevLast = prev.length - 1
      expect(marks[2]).toBe(`message:${prevLast}:${blocksOf(prev[prevLast]).length - 1}`)
      // ...and everything up to it is the previous request unchanged, so the entry it
      // wrote there is read back however much this iteration added after it.
      expect(hashed(messages.slice(0, prev.length))).toEqual(hashed(prev))
    }
  })
})

describe('toAnthropicMessages role alternation', () => {
  it('folds a plain user message following a tool result onto the same user turn', () => {
    // The exact tail a stall/landing nudge produces: an assistant tool_use, its
    // result, then a user-role nudge. Two consecutive `user` messages are a 400.
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'do the thing' },
      { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'run', arguments: {} }] },
      { role: 'tool', content: 'exit 0', toolCallId: 't1', toolName: 'run' },
      { role: 'user', content: 'You are close to the iteration cap. Wrap up.' }
    ]
    const out = toAnthropicMessages(msgs, false)

    assertNoConsecutiveSameRole(out)

    // The tool_result and the nudge text ride on one user turn (the last message).
    const merged = out[out.length - 1]
    expect(merged.role).toBe('user')
    const blocks = blocksOf(merged)
    expect(blocks.some((b) => b.type === 'tool_result' && b.tool_use_id === 't1')).toBe(true)
    expect(
      blocks.some((b) => b.type === 'text' && b.text === 'You are close to the iteration cap. Wrap up.')
    ).toBe(true)
  })

  it('folds the nudge onto the last of several parallel tool results', () => {
    const msgs: ChatMessage[] = [
      { role: 'assistant', content: '', toolCalls: [
        { id: 't1', name: 'run', arguments: {} },
        { id: 't2', name: 'run', arguments: {} }
      ] },
      { role: 'tool', content: 'r1', toolCallId: 't1', toolName: 'run' },
      { role: 'tool', content: 'r2', toolCallId: 't2', toolName: 'run' },
      { role: 'user', content: 'nudge' }
    ]
    const out = toAnthropicMessages(msgs, false)

    assertNoConsecutiveSameRole(out)
    // assistant, then a single user turn carrying both results + the nudge.
    expect(out).toHaveLength(2)
    const blocks = blocksOf(out[1])
    expect(blocks.filter((b) => b.type === 'tool_result')).toHaveLength(2)
    expect(blocks.some((b) => b.type === 'text' && b.text === 'nudge')).toBe(true)
  })

  it('still emits a separate user turn when no tool result precedes it', () => {
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'reply' },
      { role: 'user', content: 'second' }
    ]
    const out = toAnthropicMessages(msgs, false)
    expect(out).toHaveLength(3)
    expect(out[2]).toEqual({ role: 'user', content: 'second' })
  })
})

describe('toAnthropicMessages empty assistant turns', () => {
  /** Every assistant message must carry at least one block, and no text block may be blank. */
  function assertSendable(out: ReturnType<typeof toAnthropicMessages>): void {
    for (const m of out) {
      if (m.role !== 'assistant') continue
      const blocks = blocksOf(m)
      expect(blocks.length).toBeGreaterThan(0)
      for (const b of blocks) {
        if (b.type === 'text') expect(String(b.text).trim()).not.toBe('')
      }
    }
  }

  it('leaves out a reply with no text and no tool calls, joining the user turns around it', () => {
    // An empty end_turn reply is persisted as-is; resending it as `content: []` was a
    // 400 on every later request in the conversation.
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: '' },
      { role: 'user', content: 'second' }
    ]
    const out = toAnthropicMessages(msgs, false)
    assertSendable(out)
    assertNoConsecutiveSameRole(out)
    expect(out).toHaveLength(1)
    expect(blocksOf(out[0]).map((b) => b.text)).toEqual(['first', 'second'])
  })

  it('folds the next user turn onto tool results when the reply after them was empty', () => {
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'run', arguments: {} }] },
      { role: 'tool', content: 'exit 0', toolCallId: 't1', toolName: 'run' },
      { role: 'assistant', content: '' },
      { role: 'user', content: 'and now?' }
    ]
    const out = toAnthropicMessages(msgs, false)
    assertSendable(out)
    assertNoConsecutiveSameRole(out)
    expect(out).toHaveLength(3)
    const blocks = blocksOf(out[2])
    expect(blocks.some((b) => b.type === 'tool_result' && b.tool_use_id === 't1')).toBe(true)
    expect(blocks.some((b) => b.type === 'text' && b.text === 'and now?')).toBe(true)
  })

  it('drops a whitespace-only text block but keeps the tool calls beside it', () => {
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '\n\n', toolCalls: [{ id: 't1', name: 'run', arguments: {} }] },
      { role: 'tool', content: 'ok', toolCallId: 't1', toolName: 'run' }
    ]
    const out = toAnthropicMessages(msgs, false)
    assertSendable(out)
    expect(blocksOf(out[1]).map((b) => b.type)).toEqual(['tool_use'])
  })

  it('leaves out a reasoning-only reply whose blocks are not replayed to this model', () => {
    // A reply cut off mid-thought has reasoning and nothing else; once those blocks are
    // not sent (thinking off, or a different model), nothing is left to send.
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'first' },
      {
        role: 'assistant',
        content: '',
        reasoning: [{ text: 'hmm', signature: 'sig', model: 'claude-opus-5-5' }]
      },
      { role: 'user', content: 'second' }
    ]
    expect(toAnthropicMessages(msgs, false)).toHaveLength(1)
    // Replayed to the model that signed it, the reasoning is the turn's content.
    const replayed = toAnthropicMessages(msgs, true, 'claude-opus-5-5')
    expect(replayed).toHaveLength(3)
    expect(blocksOf(replayed[1]).map((b) => b.type)).toEqual(['thinking'])
  })
})

describe('anthropic usage reporting', () => {
  beforeEach(() => h.stream.mockReset())

  /** A fake stream whose finalMessage reports the given usage counts. */
  function streamWithUsage(usage: Record<string, number>): unknown {
    return {
      async *[Symbol.asyncIterator]() {
        /* no streamed events */
      },
      finalMessage: async () => ({ content: [], stop_reason: 'end_turn', usage })
    }
  }

  async function drainDoneUsage(usage: Record<string, number>): Promise<Record<string, number>> {
    h.stream.mockReturnValue(streamWithUsage(usage))
    const provider = createAnthropicProvider('sk-test')
    const gen = provider.streamChat({
      model: 'claude-opus-4-8',
      messages: [{ role: 'user', content: 'hi' }]
    } as ChatRequest)
    let done: { usage?: Record<string, number> } | undefined
    for await (const ev of gen) {
      if (ev.type === 'done') done = ev as { usage?: Record<string, number> }
    }
    return done?.usage ?? {}
  }

  it('reports total input (fresh + cache read + cache write) and surfaces the split', async () => {
    const usage = await drainDoneUsage({
      input_tokens: 500,
      cache_read_input_tokens: 9000,
      cache_creation_input_tokens: 500,
      output_tokens: 42
    })
    expect(usage.inputTokens).toBe(10_000) // 500 + 9000 + 500 — full context for the meter
    expect(usage.cacheReadTokens).toBe(9000)
    expect(usage.cacheWriteTokens).toBe(500)
    expect(usage.outputTokens).toBe(42)
  })

  it('omits the cache fields when no caching happened', async () => {
    const usage = await drainDoneUsage({ input_tokens: 1000, output_tokens: 10 })
    expect(usage.inputTokens).toBe(1000)
    expect(usage.cacheReadTokens).toBeUndefined()
    expect(usage.cacheWriteTokens).toBeUndefined()
  })
})

describe('thinking keepalives', () => {
  it('drops the empty deltas a model sends while it thinks, and keeps the summary', async () => {
    const thinking = (text: string) => ({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: text }
    })
    h.stream.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        yield { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }
        yield thinking('')
        yield thinking('')
        yield thinking('Weighed two options.')
        yield { type: 'content_block_stop', index: 0 }
      },
      finalMessage: async () => ({
        content: [{ type: 'thinking', thinking: 'Weighed two options.', signature: 'sig' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 }
      })
    })
    const events: unknown[] = []
    const req = { model: 'claude-opus-5-6', reasoningEffort: 'high', messages: [{ role: 'user', content: 'hi' }] }
    for await (const ev of createAnthropicProvider('sk-test').streamChat(req as ChatRequest)) {
      if (ev.type === 'reasoning') events.push(ev)
    }
    expect(events).toEqual([{ type: 'reasoning', text: 'Weighed two options.' }])
  })
})

/** A stream that fails on its first event, the way the SDK surfaces a rejected request. */
function failingStream(err: unknown): unknown {
  return {
    [Symbol.asyncIterator]() {
      return { next: () => Promise.reject(err) }
    },
    finalMessage: () => Promise.reject(err)
  }
}

/** A prior assistant turn carrying a signed thinking block from `model`, then a new user turn. */
function historyWithThinking(model: string): ChatMessage[] {
  return [
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'answer', reasoning: [{ text: 'thought', signature: 'sig', model }] },
    { role: 'user', content: 'second' }
  ]
}

const sentThinkingBlocks = (call: number): number =>
  ((h.stream.mock.calls[call][0] as { messages: Anthropic.MessageParam[] }).messages ?? [])
    .flatMap((m) => blocksOf(m))
    .filter((b) => b.type === 'thinking').length

async function drain(req: Partial<ChatRequest> & { model: string }): Promise<void> {
  const gen = createAnthropicProvider('sk-test').streamChat({
    messages: [{ role: 'user', content: 'hi' }],
    ...req
  } as ChatRequest)
  while (!(await gen.next()).done) {
    /* drain */
  }
}

describe('reasoning off on models that always think', () => {
  beforeEach(() => h.stream.mockReset())

  it('runs at the lowest effort with reasoning hidden, instead of the model default', async () => {
    const params = await captureRequest({ model: 'claude-opus-5-5', reasoningEffort: 'off' })
    expect(params.thinking).toMatchObject({ type: 'adaptive', display: 'omitted' })
    expect(params.output_config).toEqual({ effort: 'low' })
  })

  it('keeps replaying the signed blocks so the reasoning chain stays intact', async () => {
    h.stream.mockReturnValue(fakeStream())
    await drain({ model: 'claude-fable-5-1', reasoningEffort: 'off', messages: historyWithThinking('claude-fable-5-1') })
    expect(sentThinkingBlocks(0)).toBe(1)
  })

  it('still sends nothing for a model that does not think unprompted', async () => {
    const params = await captureRequest({ model: 'claude-opus-4-8', reasoningEffort: 'off' })
    expect(params.thinking).toBeUndefined()
  })
})

describe('stale prefix-bound thinking recovery', () => {
  beforeEach(() => h.stream.mockReset())

  const stale = Object.assign(
    new Error(
      'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.'
    ),
    { status: 400 }
  )

  it('detects the binding 400 and nothing else', () => {
    expect(isStaleThinkingError(stale)).toBe(true)
    expect(isStaleThinkingError(Object.assign(new Error('max_tokens: too large'), { status: 400 }))).toBe(false)
    expect(isStaleThinkingError(Object.assign(new Error(stale.message), { status: 500 }))).toBe(false)
    expect(isStaleThinkingError(null)).toBe(false)
  })

  it('strips the replayed thinking blocks and retries once', async () => {
    h.stream.mockReturnValueOnce(failingStream(stale)).mockReturnValueOnce(fakeStream())
    await drain({ model: 'claude-opus-5-5', reasoningEffort: 'high', messages: historyWithThinking('claude-opus-5-5') })
    expect(h.stream).toHaveBeenCalledTimes(2)
    expect(sentThinkingBlocks(0)).toBe(1)
    expect(sentThinkingBlocks(1)).toBe(0)
    // Thinking itself stays on for the retry; only the stale history blocks go.
    expect((h.stream.mock.calls[1][0] as { thinking?: unknown }).thinking).toMatchObject({ type: 'adaptive' })
  })

  it('does not retry an unrelated 400, or a model whose blocks are not prefix-bound', async () => {
    const other = Object.assign(new Error('tools.0: invalid schema'), { status: 400 })
    h.stream.mockReturnValueOnce(failingStream(other))
    await expect(drain({ model: 'claude-opus-5-5', reasoningEffort: 'high' })).rejects.toBe(other)
    h.stream.mockReset()
    h.stream.mockReturnValueOnce(failingStream(stale))
    await expect(drain({ model: 'claude-opus-4-8', reasoningEffort: 'high' })).rejects.toBe(stale)
    expect(h.stream).toHaveBeenCalledTimes(1)
  })

  it('gives up after one retry rather than looping', async () => {
    h.stream.mockReturnValue(failingStream(stale))
    await expect(
      drain({ model: 'claude-sonnet-5-5', reasoningEffort: 'high', messages: historyWithThinking('claude-sonnet-5-5') })
    ).rejects.toBe(stale)
    expect(h.stream).toHaveBeenCalledTimes(2)
  })
})

describe('toAnthropicMessages: consecutive user turns', () => {
  it('folds a plain user turn onto the one before it (two in a row are a 400)', () => {
    const out = toAnthropicMessages(
      [
        { role: 'user', content: 'Automated note from Houston (not from the user): a session finished' },
        { role: 'user', content: 'what next?', images: [{ mediaType: 'image/png', data: 'AAA' }] }
      ],
      false
    )
    expect(out).toHaveLength(1)
    expect(out[0].role).toBe('user')
    expect(out[0].content).toEqual([
      { type: 'text', text: 'Automated note from Houston (not from the user): a session finished' },
      { type: 'text', text: 'what next?' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }
    ])
  })

  it('leaves alternating turns alone', () => {
    const out = toAnthropicMessages(
      [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' }
      ],
      false
    )
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(out[2].content).toBe('c')
  })
})

describe('anthropic tool calls cut off at the output limit', () => {
  beforeEach(() => h.stream.mockReset())

  /** A stream that replays `events`, then finishes with `stopReason`. */
  function streamOf(events: unknown[], stopReason: string): unknown {
    return {
      async *[Symbol.asyncIterator]() {
        for (const ev of events) yield ev
      },
      finalMessage: async () => ({
        content: [],
        stop_reason: stopReason,
        usage: { input_tokens: 1, output_tokens: 1 }
      })
    }
  }

  const start = (index: number, id: string, name = 'write_file'): unknown => ({
    type: 'content_block_start',
    index,
    content_block: { type: 'tool_use', id, name, input: {} }
  })
  const json = (index: number, partial_json: string): unknown => ({
    type: 'content_block_delta',
    index,
    delta: { type: 'input_json_delta', partial_json }
  })
  const stop = (index: number): unknown => ({ type: 'content_block_stop', index })

  async function eventsFor(events: unknown[], stopReason: string): Promise<unknown[]> {
    h.stream.mockReturnValue(streamOf(events, stopReason))
    const out: unknown[] = []
    for await (const ev of createAnthropicProvider('sk-test').streamChat({
      model: 'claude-opus-4-8',
      messages: [{ role: 'user', content: 'hi' }]
    })) {
      out.push(ev)
    }
    return out
  }

  it('reports a reply that filled the context window as cut off, not finished', async () => {
    const out = await eventsFor([{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'part' } }], 'model_context_window_exceeded')
    expect(out.at(-1)).toMatchObject({ type: 'done', stopReason: 'max_tokens' })
  })

  it('reports a refusal stop as a refusal, not a clean finish', async () => {
    const out = await eventsFor([], 'refusal')
    expect(out.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn', refusal: 'refusal' })
    const plain = await eventsFor([], 'end_turn')
    expect(plain.at(-1)).not.toHaveProperty('refusal')
  })

  it('marks a call whose JSON was cut off as incomplete instead of running it with {}', async () => {
    const out = await eventsFor(
      [start(0, 'tu_1'), json(0, '{"path":"big.ts","content":"export const a'), stop(0)],
      'max_tokens'
    )
    expect(out).toEqual([
      { type: 'tool_call', call: { id: 'tu_1', name: 'write_file', arguments: {}, incomplete: true } },
      expect.objectContaining({ type: 'done', stopReason: 'max_tokens' })
    ])
  })

  it('marks the last call at the limit even when what arrived parses', async () => {
    // An empty buffer reads as `{}`, a valid object: only the stop reason gives it away.
    const out = await eventsFor([start(0, 'tu_1'), stop(0)], 'max_tokens')
    expect(out[0]).toEqual({
      type: 'tool_call',
      call: { id: 'tu_1', name: 'write_file', arguments: {}, incomplete: true }
    })
  })

  it('answers a block the stream opened but never closed', async () => {
    const out = await eventsFor([start(0, 'tu_1'), json(0, '{"path":"a')], 'max_tokens')
    expect(out[0]).toEqual({
      type: 'tool_call',
      call: { id: 'tu_1', name: 'write_file', arguments: {}, incomplete: true }
    })
  })

  it('keeps the finished calls ahead of the cut-off one, in order', async () => {
    const out = await eventsFor(
      [
        start(0, 'tu_1', 'read_file'),
        json(0, '{"path":"a.ts"}'),
        stop(0),
        start(1, 'tu_2'),
        json(1, '{"path":"b.ts","content":"x'),
        stop(1)
      ],
      'max_tokens'
    )
    expect(out.slice(0, 2)).toEqual([
      { type: 'tool_call', call: { id: 'tu_1', name: 'read_file', arguments: { path: 'a.ts' } } },
      { type: 'tool_call', call: { id: 'tu_2', name: 'write_file', arguments: {}, incomplete: true } }
    ])
  })

  it('leaves a whole call alone when the limit hit while writing text after it', async () => {
    const out = await eventsFor(
      [
        start(0, 'tu_1', 'read_file'),
        json(0, '{"path":"a.ts"}'),
        stop(0),
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'and then' } }
      ],
      'max_tokens'
    )
    expect(out).toContainEqual({
      type: 'tool_call',
      call: { id: 'tu_1', name: 'read_file', arguments: { path: 'a.ts' } }
    })
  })

  it('marks malformed JSON incomplete on a normal tool_use stop too', async () => {
    const out = await eventsFor([start(0, 'tu_1'), json(0, '{"path": oops}'), stop(0)], 'tool_use')
    expect(out).toEqual([
      { type: 'tool_call', call: { id: 'tu_1', name: 'write_file', arguments: {}, incomplete: true } },
      expect.objectContaining({ type: 'done', stopReason: 'tool_use' })
    ])
  })

  it('passes a whole call through unmarked', async () => {
    const out = await eventsFor([start(0, 'tu_1'), json(0, '{"path":"a.ts","content":"x"}'), stop(0)], 'tool_use')
    expect(out[0]).toEqual({
      type: 'tool_call',
      call: { id: 'tu_1', name: 'write_file', arguments: { path: 'a.ts', content: 'x' } }
    })
  })
})

describe('anthropic max_tokens sizing', () => {
  beforeEach(() => h.stream.mockReset())

  it('gives a reply without thinking the raised headroom, clamped to the model ceiling', async () => {
    expect((await captureRequest({ model: 'claude-sonnet-4-5', reasoningEffort: 'off' })).max_tokens).toBe(32_000)
    expect((await captureRequest({ model: 'claude-3-5-haiku-20241022' })).max_tokens).toBe(8192)
  })

  it('keeps the long-standing cap for an id whose ceiling is unknown', async () => {
    expect((await captureRequest({ model: 'claude-test' })).max_tokens).toBe(8192)
  })

  it('sizes a thinking turn as the budget plus the reply headroom', async () => {
    // Opus 4.8 at high effort: the 16K sizing budget + 32K for the reply.
    expect((await captureRequest({ model: 'claude-opus-4-8', reasoningEffort: 'high' })).max_tokens).toBe(48_000)
    // Opus 4.1 caps output at 32K, which still leaves room above its 16K budget.
    const legacy = await captureRequest({ model: 'claude-opus-4-1', reasoningEffort: 'high' })
    expect(legacy.max_tokens).toBe(32_000)
    expect((legacy.thinking as { budget_tokens: number }).budget_tokens).toBeLessThan(32_000)
  })

  it("uses a caller's cap as given without thinking", async () => {
    expect((await captureRequest({ model: 'claude-opus-4-8', maxTokens: 2048 })).max_tokens).toBe(2048)
    expect((await captureRequest({ model: 'claude-opus-4-8', maxTokens: 128_000 })).max_tokens).toBe(128_000)
  })

  it("lets a caller's cap raise a thinking turn but never shrink it below its budget sizing", async () => {
    const raised = await captureRequest({ model: 'claude-opus-4-8', reasoningEffort: 'high', maxTokens: 128_000 })
    expect(raised.max_tokens).toBe(128_000)
    const small = await captureRequest({ model: 'claude-haiku-4-5', reasoningEffort: 'high', maxTokens: 2048 })
    expect(small.max_tokens).toBeGreaterThan((small.thinking as { budget_tokens: number }).budget_tokens)
  })
})

describe('anthropic stream closed before message_stop', () => {
  beforeEach(() => h.stream.mockReset())

  /** The SDK's real MessageStream over newline-delimited events, as a proxy cut them. */
  async function realStream(events: unknown[]): Promise<unknown> {
    const { MessageStream } = await vi.importActual<typeof import('@anthropic-ai/sdk/lib/MessageStream')>(
      '@anthropic-ai/sdk/lib/MessageStream'
    )
    const body = events.map((e) => JSON.stringify(e)).join('\n') + '\n'
    return MessageStream.fromReadableStream(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(body))
          c.close()
        }
      })
    )
  }

  const messageStart = {
    type: 'message_start',
    message: {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-4-8',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 5, output_tokens: 1 }
    }
  }
  const textBlock = [
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'half an ans' } }
  ]

  async function run(events: unknown[]): Promise<{ out: unknown[]; caught: unknown }> {
    h.stream.mockReturnValue(await realStream(events))
    const out: unknown[] = []
    let caught: unknown
    try {
      for await (const ev of createAnthropicProvider('sk-test').streamChat({
        model: 'claude-opus-4-8',
        messages: [{ role: 'user', content: 'hi' }]
      })) {
        out.push(ev)
      }
    } catch (e) {
      caught = e
    }
    return { out, caught }
  }

  it('fails a reply cut off mid-stream as a retryable error, not a finished turn', async () => {
    const { out, caught } = await run([messageStart, ...textBlock])
    expect(out.some((e) => (e as { type: string }).type === 'done')).toBe(false)
    expect(caught).toBeInstanceOf(Error)
    expect(isRetryableError(caught)).toBe(true)
  })

  it('fails a stream that closed before its first event as a retryable error too', async () => {
    // Opened when the request is made, as the SDK does, so the provider is reading it
    // when the empty body ends (a stream that already failed has no reader to tell).
    const { MessageStream } = await vi.importActual<typeof import('@anthropic-ai/sdk/lib/MessageStream')>(
      '@anthropic-ai/sdk/lib/MessageStream'
    )
    h.stream.mockImplementationOnce(() =>
      MessageStream.fromReadableStream(
        new ReadableStream({
          start(c) {
            c.close()
          }
        })
      )
    )
    const out: unknown[] = []
    let caught: unknown
    try {
      for await (const ev of createAnthropicProvider('sk-test').streamChat({
        model: 'claude-opus-4-8',
        messages: [{ role: 'user', content: 'hi' }]
      })) {
        out.push(ev)
      }
    } catch (e) {
      caught = e
    }
    expect(out).toEqual([])
    expect(caught).toMatchObject({ name: 'StreamClosedEarlyError' })
    expect(isRetryableError(caught)).toBe(true)
  })

  it('still finishes a reply that reached message_stop', async () => {
    const { out, caught } = await run([
      messageStart,
      ...textBlock,
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' }
    ])
    expect(caught).toBeUndefined()
    expect(out.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn' })
  })
})
