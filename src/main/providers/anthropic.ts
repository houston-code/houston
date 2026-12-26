import type Anthropic from '@anthropic-ai/sdk'
import { randomUUID } from 'node:crypto'
import type { ModelOption } from '@shared/types'
import type {
  ChatMessage,
  ChatRequest,
  Provider,
  ProviderStreamEvent,
  ReasoningBlock,
  StopReason,
  ToolCall
} from '@shared/agent'
import { anthropicMaxTokens, anthropicThinking } from './reasoning'
import { releaseDateFrom } from './release-date'
import { parseToolArguments } from './tool-args'
import { idleTimeoutFetch, LIST_MODELS_TIMEOUT_MS, StreamClosedEarlyError } from './idle-fetch'
import { effectiveBaseUrl } from './env-base-url'
import { anthropicWebSearch, isFirstPartyAnthropic, type AnthropicCreateClient } from './native-search'
import { SDK_MAX_RETRIES } from '../agent/retry'

/**
 * Beta header that turns on interleaved thinking for legacy budget-thinking
 * models — the model then emits a fresh thinking block after each tool result
 * instead of reasoning only once at the start of the turn. Adaptive-thinking
 * models (4.6+) interleave automatically and must NOT be sent this header.
 */
const INTERLEAVED_THINKING_BETA = 'interleaved-thinking-2025-05-14'

/**
 * Beta header that unlocks `thinking.block_binding`, used to opt preserved-thinking
 * models into dropping thinking blocks whose conversation prefix changed (see
 * `anthropicPreservesThinking`) rather than rejecting the whole request.
 */
const THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01'

/**
 * Build the `thinking`/`redacted_thinking` content blocks that must lead an
 * assistant turn when extended thinking is enabled. Returns [] when thinking is
 * off or the turn has no (signed) reasoning to replay.
 */
function thinkingBlocks(m: ChatMessage, thinkingEnabled: boolean, model: string): unknown[] {
  if (!thinkingEnabled || !m.reasoning?.length) return []
  const blocks: unknown[] = []
  for (const r of m.reasoning) {
    // A signature authenticates the block to the model that issued it, so after a
    // fallback hop or a manual model switch it can't be replayed. Blocks with no
    // recorded origin predate the tag; replay those, as before.
    if (r.model && r.model !== model) continue
    if (r.redactedData) {
      blocks.push({ type: 'redacted_thinking', data: r.redactedData })
    } else if (r.signature) {
      blocks.push({ type: 'thinking', thinking: r.text, signature: r.signature })
    }
  }
  return blocks
}

export function toAnthropicMessages(
  messages: ChatMessage[],
  thinkingEnabled: boolean,
  model = ''
): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = []
  let mergingToolResults = false
  // Set when an empty assistant turn was left out between two user turns, so the
  // second folds onto the first instead of standing as its own `user` message.
  let foldIntoPreviousUser = false

  for (const m of messages) {
    if (m.role === 'tool') {
      // When the tool read an image/PDF, return it as image/document blocks the
      // model can actually view; otherwise plain text.
      let content: unknown = m.content
      if (m.images?.length || m.documents?.length) {
        const blocks: unknown[] = []
        if (m.content) blocks.push({ type: 'text', text: m.content })
        for (const img of m.images ?? []) {
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: img.mediaType, data: img.data }
          })
        }
        for (const doc of m.documents ?? []) {
          blocks.push({
            type: 'document',
            source: { type: 'base64', media_type: doc.mediaType, data: doc.data }
          })
        }
        content = blocks
      }
      const block = {
        type: 'tool_result' as const,
        tool_use_id: m.toolCallId ?? '',
        content: content as Anthropic.ToolResultBlockParam['content']
      }
      const last = out[out.length - 1]
      if (mergingToolResults && last && Array.isArray(last.content)) {
        ;(last.content as unknown[]).push(block)
      } else {
        out.push({ role: 'user', content: [block] })
        mergingToolResults = true
      }
      continue
    }

    if (m.role === 'user') {
      const blocks: unknown[] = []
      if (m.content) blocks.push({ type: 'text', text: m.content })
      for (const img of m.images ?? []) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mediaType, data: img.data }
        })
      }
      // A plain user turn that immediately follows tool result(s) — e.g. a
      // mid-loop stall/landing nudge pushed after a tool-using turn, or an
      // interrupt/reconnect that lands a user message right after a result — must
      // fold onto that same user turn: a tool_result and a following text/image
      // block are one valid user turn, but two consecutive `user` messages are a
      // 400. Merge as extra blocks, mirroring the consecutive-tool-result merge.
      const last = out[out.length - 1]
      if (mergingToolResults && last && Array.isArray(last.content)) {
        ;(last.content as unknown[]).push(...blocks)
        continue
      }
      if (foldIntoPreviousUser && last?.role === 'user') {
        foldIntoPreviousUser = false
        if (typeof last.content === 'string') {
          last.content = last.content ? [{ type: 'text', text: last.content }] : []
        }
        ;(last.content as unknown[]).push(...blocks)
        continue
      }
      foldIntoPreviousUser = false
      mergingToolResults = false
      // Two plain user turns in a row are a 400 as well. They happen when Houston
      // queues an automated note just ahead of the user's message (a finished
      // background session's report), or a forked history ends on a user turn and
      // the hand-off prompt follows it. Fold this one onto the previous turn.
      if (last && last.role === 'user') {
        const prev: unknown[] =
          typeof last.content === 'string'
            ? last.content
              ? [{ type: 'text', text: last.content }]
              : []
            : (last.content as unknown[])
        last.content = [...prev, ...blocks] as Anthropic.MessageParam['content']
        continue
      }
      // No images ⇒ keep the compact string form the model (and cache) expects.
      if (m.images?.length) {
        out.push({ role: 'user', content: blocks as Anthropic.MessageParam['content'] })
      } else {
        out.push({ role: 'user', content: m.content })
      }
    } else if (m.role === 'assistant') {
      // Thinking blocks must come first, before text and tool_use.
      const content: unknown[] = [...thinkingBlocks(m, thinkingEnabled, model)]
      // A text block that is empty or only whitespace is a 400, so send text only
      // when there is some.
      if (m.content.trim()) content.push({ type: 'text', text: m.content })
      for (const tc of m.toolCalls ?? []) {
        content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments })
      }
      // Nothing left to send: the model ended its turn without text or tool calls, or
      // the turn held only reasoning that isn't replayed to this model. An assistant
      // message with no content is a 400 ("all messages must have non-empty content"),
      // and since it stays in the history it would fail every later request too. Leave
      // it out and join the user turns on either side of it.
      if (content.length === 0) {
        if (out[out.length - 1]?.role === 'user') foldIntoPreviousUser = true
        continue
      }
      mergingToolResults = false
      foldIntoPreviousUser = false
      out.push({ role: 'assistant', content: content as Anthropic.MessageParam['content'] })
    }
    // 'system' is passed out-of-band via the top-level system field.
  }
  return out
}

function mapStopReason(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'tool_use':
      return 'tool_use'
    // A reply that filled the model's context window is cut off like an output-limit
    // stop, so the loop continues it (and compacts if the next request no longer fits)
    // instead of presenting a truncated answer as complete.
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'max_tokens'
    case 'end_turn':
    case 'stop_sequence':
      return 'end_turn'
    default:
      return 'end_turn'
  }
}

const EPHEMERAL = { type: 'ephemeral' as const }

/** Put a prompt-cache breakpoint on a message's last content block. */
function markLastBlock(message: Anthropic.MessageParam): void {
  if (typeof message.content === 'string') {
    message.content = [{ type: 'text', text: message.content, cache_control: EPHEMERAL }]
  } else if (Array.isArray(message.content) && message.content.length > 0) {
    const block = message.content[message.content.length - 1] as { cache_control?: typeof EPHEMERAL }
    block.cache_control = EPHEMERAL
  }
}

/**
 * Add the conversation's prompt-cache breakpoints: one on the last content block of
 * the last message (the moving edge), and one on the last block of the user turn
 * before the newest assistant reply, which is where the previous request of the loop
 * ended and so where it wrote its cache entry. With the system prompt and tools
 * breakpoints that makes the 4 a request may carry.
 *
 * The second one is what keeps a big iteration from missing the cache: a breakpoint
 * looks back only about 20 blocks for an earlier entry, so when one reply plus its
 * results adds more than that (many parallel calls on a host that counts each block,
 * or many text and image blocks), the moving edge alone finds nothing and the whole
 * conversation is prefilled again. A breakpoint sitting exactly on the previous
 * entry always finds it. Markers cost nothing and are not part of what the cache
 * compares, so the extra one changes no bytes of the prefix and no price. Mutates in
 * place; the message array is freshly built per request so that's safe. Exported for
 * testing.
 */
export function markMessagesCacheBreakpoint(messages: Anthropic.MessageParam[]): void {
  const last = messages[messages.length - 1]
  if (!last) return
  markLastBlock(last)
  let reply = messages.length - 1
  while (reply > 0 && messages[reply].role !== 'assistant') reply--
  const previousTail = reply > 0 ? messages[reply - 1] : undefined
  if (previousTail?.role === 'user') markLastBlock(previousTail)
}

/**
 * Extract reasoning blocks (with signatures) from a completed message, for replay.
 * Each is tagged with the model that produced it so a later turn on a different
 * model doesn't try to replay state that only this one can authenticate.
 */
function reasoningFromMessage(content: Anthropic.ContentBlock[], model: string): ReasoningBlock[] {
  const blocks: ReasoningBlock[] = []
  for (const b of content) {
    if (b.type === 'thinking') {
      blocks.push({ text: b.thinking, model, signature: b.signature })
    } else if (b.type === 'redacted_thinking') {
      blocks.push({ text: '', model, redactedData: b.data })
    }
  }
  return blocks
}

/**
 * Whether a request failed because a replayed thinking block no longer matches the
 * conversation that produced it ("preserved thinking": the block is bound to the earlier
 * prefix, which compaction or tool-result stubbing changed). The API names the block's
 * `signature` and says it is bound to a different conversation. Exported for testing.
 */
export function isStaleThinkingError(err: unknown): boolean {
  const e = err as { status?: number; message?: unknown } | null
  if (!e || e.status !== 400 || typeof e.message !== 'string') return false
  return /thinking/i.test(e.message) && /signature|different conversation|block_binding/i.test(e.message)
}

/**
 * The client surface this adapter actually drives: `messages.stream`. The
 * first-party SDK client and the Bedrock/Vertex clients all extend `BaseAnthropic`
 * and expose the same `messages` resource, so typing the seam structurally lets
 * every Claude host share one adapter instead of forking the streaming, thinking,
 * caching and usage logic per host.
 */
export interface MessagesClient {
  messages: Pick<Anthropic['messages'], 'stream'>
}

/**
 * A provider over any Claude Messages client. `getClient` is called on the first
 * turn and should memoize — it's the seam each host uses to construct (and lazily
 * import) its own SDK client. See {@link createAnthropicProvider} for the
 * first-party host, and bedrock.ts / vertex.ts for the cloud-hosted ones.
 *
 * Everything downstream of the client is host-independent: the Messages wire
 * protocol, the thinking parameters, cache breakpoints and the usage split are
 * identical on all three, and `req.model` is already in the host's own id
 * convention (the caller stores it that way), so nothing here rewrites it.
 */
export function createMessagesProvider(
  getClient: () => Promise<MessagesClient>,
  opts: {
    /**
     * Whether the host accepts the thinking-binding-controls beta. True on the
     * Claude API, Bedrock and Vertex; Foundry's support is unconfirmed, and an
     * unknown beta there would fail every turn, so it opts out and relies on the
     * strip-and-retry recovery in `streamChat` instead.
     */
    thinkingBindingControls?: boolean
  } = {}
): Provider {
  const bindingControls = opts.thinkingBindingControls ?? true
  return {
    async *streamChat(req: ChatRequest): AsyncGenerator<ProviderStreamEvent> {
      const client = await getClient()
      const tools: Anthropic.Tool[] | undefined = req.tools?.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters as Anthropic.Tool.InputSchema
      }))
      // Cache the (static) tool schemas: a breakpoint on the last tool covers them all.
      // With the system prompt's and the two in the messages, that is the API's limit of 4.
      if (tools && tools.length) tools[tools.length - 1].cache_control = EPHEMERAL

      // Cache the (static) system prompt.
      const system: Anthropic.TextBlockParam[] | undefined = req.system
        ? [{ type: 'text', text: req.system, cache_control: EPHEMERAL }]
        : undefined

      const thinking = anthropicThinking(req.model, req.reasoningEffort)
      const buildMessages = (replayThinking: boolean): Anthropic.MessageParam[] => {
        const out = toAnthropicMessages(req.messages, replayThinking, req.model)
        markMessagesCacheBreakpoint(out)
        return out
      }

      // Thinking sizes max_tokens (the budget plus the reply's headroom, see reasoning.ts),
      // and a caller's cap can only raise that: legacy budget thinking needs room above the
      // budget, so a small cap (the compaction summary's) can't shrink a thinking turn.
      // Without thinking the caller's cap is used as given.
      const maxTokens = thinking
        ? Math.max(thinking.maxTokens, req.maxTokens ?? 0)
        : req.maxTokens ?? anthropicMaxTokens(req.model)
      // Houston edits history (compaction, tool-result stubbing), which invalidates
      // prefix-bound thinking blocks; drop those blocks rather than fail the turn.
      const dropStaleBlocks = thinking?.kind === 'adaptive' && thinking.preserved && bindingControls
      const betas = [
        ...(thinking?.kind === 'budget' && thinking.interleaved ? [INTERLEAVED_THINKING_BETA] : []),
        ...(dropStaleBlocks ? [THINKING_BINDING_BETA] : [])
      ]

      type Stream = ReturnType<MessagesClient['messages']['stream']>
      const open = (messages: Anthropic.MessageParam[]): Stream =>
        client.messages.stream(
          {
            model: req.model,
            max_tokens: maxTokens,
            ...(system ? { system } : {}),
            messages,
            ...(tools && tools.length ? { tools } : {}),
            // Opus 4.7/4.8 (and Fable/Mythos) reject `{type:'enabled', budget_tokens}`
            // with a 400 — they require adaptive thinking + output_config.effort.
            ...(thinking?.kind === 'adaptive'
              ? {
                  thinking: {
                    type: 'adaptive' as const,
                    display: thinking.display,
                    // Not in the SDK's non-beta param types yet; sent as-is on the wire.
                    ...(dropStaleBlocks
                      ? { block_binding: { prefix_mismatch_behavior: 'drop_block' as const } }
                      : {})
                  },
                  output_config: { effort: thinking.effort }
                }
              : thinking?.kind === 'budget'
                ? { thinking: { type: 'enabled' as const, budget_tokens: thinking.budgetTokens } }
                : {})
          },
          {
            signal: req.signal,
            // Only legacy budget thinking needs the interleaved beta; adaptive
            // models reject/ignore it and interleave on their own.
            ...(betas.length ? { headers: { 'anthropic-beta': betas.join(',') } } : {})
          }
        )

      // A prefix-bound thinking block replayed after Houston edited the history is a 400
      // where `drop_block` isn't available (Foundry) or isn't honored. Recover the way the
      // API documents: strip every replayed thinking block and retry once. The turn loses
      // only that earlier reasoning; text and tool calls are untouched.
      let stream = open(buildMessages(thinking !== null))
      let events = stream[Symbol.asyncIterator]()
      const advance = async (): Promise<IteratorResult<Anthropic.MessageStreamEvent>> => {
        try {
          return await events.next()
        } catch (err) {
          throw closedEarlyOr(err)
        }
      }
      let next: IteratorResult<Anthropic.MessageStreamEvent>
      try {
        next = await advance()
      } catch (err) {
        if (!(thinking?.kind === 'adaptive' && thinking.preserved && isStaleThinkingError(err))) throw err
        stream = open(buildMessages(false))
        events = stream[Symbol.asyncIterator]()
        next = await advance()
      }

      // Buffer streamed tool-call JSON per content block index. Finished calls are held
      // until the stream ends: only then is the stop reason known, and it decides whether
      // the last call was cut off.
      const toolBuffers = new Map<number, { id: string; name: string; json: string }>()
      const calls: { index: number; call: ToolCall }[] = []
      let lastBlock: { index: number; type: string } | undefined

      for (; !next.done; next = await advance()) {
        const event = next.value
        if (event.type === 'content_block_start') {
          const block = event.content_block
          lastBlock = { index: event.index, type: block.type }
          if (block.type === 'tool_use') {
            toolBuffers.set(event.index, { id: block.id, name: block.name, json: '' })
          }
        } else if (event.type === 'content_block_delta') {
          const delta = event.delta
          if (delta.type === 'text_delta') {
            yield { type: 'text', text: delta.text }
          } else if (delta.type === 'thinking_delta') {
            // Opus and Sonnet 5.6 send an empty delta about once a second while they think,
            // only to hold the connection open; the summary follows when the block ends.
            if (delta.thinking) yield { type: 'reasoning', text: delta.thinking }
          } else if (delta.type === 'input_json_delta') {
            const buf = toolBuffers.get(event.index)
            if (buf) buf.json += delta.partial_json
          }
        } else if (event.type === 'content_block_stop') {
          const buf = toolBuffers.get(event.index)
          if (buf) {
            calls.push({ index: event.index, call: toolCallFromBuffer(buf) })
            toolBuffers.delete(event.index)
          }
        }
      }

      let final: Anthropic.Message
      try {
        final = await stream.finalMessage()
      } catch (err) {
        throw closedEarlyOr(err)
      }
      const stopReason = mapStopReason(final.stop_reason)
      // A block the stream opened but never closed was cut off mid-call.
      for (const [index, buf] of toolBuffers) {
        const call: ToolCall = { id: buf.id || randomUUID(), name: buf.name, arguments: {}, incomplete: true }
        calls.push({ index, call })
      }
      calls.sort((a, b) => a.index - b.index)
      // At the output limit, a tool_use that is the reply's last block is the one the
      // model was still writing, even when what arrived happens to parse (an empty
      // buffer reads as `{}`).
      if (stopReason === 'max_tokens' && lastBlock?.type === 'tool_use') {
        const cut = calls.find((c) => c.index === lastBlock!.index)
        if (cut) cut.call = { ...cut.call, arguments: {}, incomplete: true }
      }
      for (const { call } of calls) yield { type: 'tool_call', call }
      const reasoning = reasoningFromMessage(final.content, req.model)
      // With caching, input_tokens counts only the *uncached* prefix; add the
      // cached reads/writes back so the reported context size stays accurate.
      // Surface the split too: cache reads bill at ~10% and cache writes at ~125%
      // of the input rate, so the cost estimate can price them instead of charging
      // the whole (cache-heavy) prefix at the full input rate.
      const u = final.usage
      const cacheReadTokens = u?.cache_read_input_tokens ?? 0
      const cacheWriteTokens = u?.cache_creation_input_tokens ?? 0
      const inputTokens = u ? (u.input_tokens ?? 0) + cacheReadTokens + cacheWriteTokens : undefined
      yield {
        type: 'done',
        stopReason,
        // Claude declining to continue ends with stop_reason `refusal`.
        ...(final.stop_reason === 'refusal' ? { refusal: 'refusal' } : {}),
        usage: {
          inputTokens,
          outputTokens: final.usage?.output_tokens,
          ...(cacheReadTokens ? { cacheReadTokens } : {}),
          ...(cacheWriteTokens ? { cacheWriteTokens } : {})
        },
        ...(reasoning.length ? { reasoning } : {})
      }
    }
  }
}

/**
 * `err` as a {@link StreamClosedEarlyError} when it says the body ended cleanly before the
 * reply did (a proxy or a dropped connection closing the stream), else `err` itself. The
 * SDK reports that with a plain error the retry policy reads as permanent: before the
 * first event ("request ended without sending any chunks") and after `message_start`
 * but before `message_stop` ("stream ended without producing a Message"). The reply was
 * cut off, not refused, so it fails as a transient error and the loop retries the turn.
 */
function closedEarlyOr(err: unknown): unknown {
  const message = String((err as Error | null)?.message ?? '')
  if (/stream ended without producing a Message|request ended without sending any chunks/i.test(message)) {
    return new StreamClosedEarlyError(err)
  }
  return err
}

/**
 * A finished tool_use block as a call. JSON that doesn't parse can't be run, so it becomes
 * an empty placeholder marked `incomplete` rather than a call with silently missing
 * arguments.
 */
function toolCallFromBuffer(buf: { id: string; name: string; json: string }): ToolCall {
  const id = buf.id || randomUUID()
  const args = parseToolArguments(buf.json)
  return args
    ? { id, name: buf.name, arguments: args }
    : { id, name: buf.name, arguments: {}, incomplete: true }
}

/** The first-party API host. Any other base URL is a gateway or proxy the user runs. */
const ANTHROPIC_API_HOST = 'api.anthropic.com'

/**
 * Default headers for a first-party client: the user's own headers, plus, for a gateway,
 * the key in `X-Api-Key`.
 *
 * SDK 1.x sends the API key as `Authorization: Bearer`, where 0.x sent `X-Api-Key`. The
 * Claude API accepts either, but a gateway the user points Houston at (a custom base URL)
 * may read only `X-Api-Key`, and would start rejecting every request after the upgrade.
 * So a gateway keeps getting the key in `X-Api-Key`, exactly as before, and
 * `Authorization: null` stops the SDK from also sending it as a bearer token (and tells
 * the SDK the missing `Authorization` is deliberate). The user's own headers are spread
 * last, so an `Authorization` they configured for the gateway still goes out.
 * Exported for testing.
 */
export function anthropicDefaultHeaders(
  apiKey: string,
  baseURL?: string,
  headers?: Record<string, string>
): Record<string, string | null> | undefined {
  const merged: Record<string, string | null> = {
    ...(apiKey && isGatewayUrl(baseURL) ? { 'X-Api-Key': apiKey, Authorization: null } : {}),
    ...(headers ?? {})
  }
  return Object.keys(merged).length ? merged : undefined
}

function withDefaultHeaders(
  defaultHeaders: Record<string, string | null> | undefined
): { defaultHeaders?: Record<string, string | null> } {
  return defaultHeaders ? { defaultHeaders } : {}
}

function isGatewayUrl(baseURL?: string): boolean {
  if (!baseURL) return false
  try {
    return new URL(baseURL).host !== ANTHROPIC_API_HOST
  } catch {
    // Unparseable: not the first-party host, so treat it as the user's own endpoint.
    return true
  }
}

/** A provider for the first-party Anthropic API, authenticated with an API key. */
export function createAnthropicProvider(
  apiKey: string,
  baseURL?: string,
  headers?: Record<string, string>
): Provider {
  // A base URL from the environment is as much a gateway as a configured one.
  baseURL = effectiveBaseUrl(baseURL, 'ANTHROPIC_BASE_URL')
  // Load the SDK lazily (memoized) so it isn't parsed at startup — only when a
  // turn first runs. Providers the user never selects never pull their SDK in.
  let clientPromise: Promise<Anthropic> | undefined
  const getClient = (): Promise<Anthropic> =>
    (clientPromise ??= import('@anthropic-ai/sdk').then(
      (m) =>
        new m.default({
          fetch: idleTimeoutFetch(),
          maxRetries: SDK_MAX_RETRIES,
          apiKey,
          ...(baseURL ? { baseURL } : {}),
          ...withDefaultHeaders(anthropicDefaultHeaders(apiKey, baseURL, headers))
        })
    ))

  const provider = createMessagesProvider(getClient)
  // The server-side search tool is documented for the first-party API only; a proxy
  // base URL may not pass it through, so web_search keeps needing its own key there.
  if (!isFirstPartyAnthropic(baseURL)) return provider
  return {
    ...provider,
    webSearch: async (req) => anthropicWebSearch((await getClient()) as unknown as AnthropicCreateClient, req)
  }
}

/** Fetch the live model list from the Anthropic API. */
export async function listAnthropicModels(
  apiKey: string,
  baseURL?: string,
  headers?: Record<string, string>
): Promise<ModelOption[]> {
  baseURL = effectiveBaseUrl(baseURL, 'ANTHROPIC_BASE_URL')
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic({
    fetch: idleTimeoutFetch(LIST_MODELS_TIMEOUT_MS),
    timeout: LIST_MODELS_TIMEOUT_MS,
    maxRetries: SDK_MAX_RETRIES,
    apiKey,
    ...(baseURL ? { baseURL } : {}),
    ...withDefaultHeaders(anthropicDefaultHeaders(apiKey, baseURL, headers))
  })
  const page = await client.models.list({ limit: 100 })
  return page.data.map((m) => {
    const releasedAt = releaseDateFrom(m.created_at)
    return releasedAt ? { id: m.id, caps: { releasedAt } } : { id: m.id }
  })
}
