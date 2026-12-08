import type { McpServerConfig, McpServerStatus } from '@shared/types'
import { mcpEnvScope, mcpHeaderScope } from '@shared/types'

export type { McpServerStatus }
import { parseElicitationFields, remoteMcpUrlProblem, type McpImageOptions } from '@shared/mcp'
import { builtinToolNames, type ToolContext, type ToolDef } from '../agent/tools'
import { presentUntrusted, presentUntrustedInline, untrustedPreamble } from '../agent/untrusted'
import { getMcpOAuth, getSecretHeaders, setMcpOAuth } from '../agentHost'
import { McpClient, McpUnauthorizedError, type McpConnection, type McpPromptInfo } from './client'
import { McpHttpClient } from './http-client'
import { McpSseClient } from './sse-client'
import { canonicalResourceUri, refreshMcpOAuth, tokensNeedRefresh } from './oauth'
import { capMcpOutput, type ElicitationWireResult } from './protocol'
import { exposeMcpTools } from './tool-exposure'
import { log } from '../logger'

/**
 * Manages connections to the configured MCP servers and exposes their tools to
 * the agent as ToolDefs (namespaced, kind "mcp"). Connections are cached for the
 * app session and reused across runs; a server whose config changed is
 * reconnected, and one that's removed/disabled is closed. A server that fails to
 * connect is logged and skipped — it just contributes no tools. The stdio
 * (spawned process), streamable-HTTP, and legacy HTTP+SSE (remote URL) transports
 * are all supported.
 *
 * Remote-server auth is either a static header the user configured or an OAuth
 * token set minted by the interactive sign-in (see `oauth.ts`) and stored by the
 * host. The manager injects the bearer at connect time, refreshes an expired
 * access token proactively (and once more reactively on a 401), and folds the
 * token into the config key so a refresh or sign-out reconnects the server.
 */

interface Connection {
  /** The server id the user (or project config) gave it. */
  id: string
  /** Its full config key (credentials included): a change reconnects it. */
  key: string
  client: McpConnection
}

/**
 * Live connections by {@link connectionKey}: the server's id plus what the server is.
 * Two trusted folders can each define a project server with the same id; keyed by id
 * alone, the later run's reconcile replaced the earlier run's server and that run's
 * calls went to the other project's server.
 */
const connections = new Map<string, Connection>()

const statuses = new Map<string, McpServerStatus>()

/** Last connect/health outcome per configured server, for the settings UIs and /mcp. */
export function getMcpStatuses(): McpServerStatus[] {
  return [...statuses.values()]
}

/**
 * The resources the connected servers among a chat's own `configs` list right now, for
 * the terminal's `@server:uri` completion. Each config is matched to its own connection
 * (see {@link listMcpPrompts}), so another chat's connection is never offered, even
 * under the same id; nothing is read or fetched. The uris and names are server-written
 * text: callers strip them before showing them.
 */
export function connectedMcpResources(configs: readonly McpServerConfig[]): { server: string; uri: string; name?: string }[] {
  const out: { server: string; uri: string; name?: string }[] = []
  const own = ownConnections(chatConnections(configs)).sort(([a], [b]) => byCodeUnit(a, b))
  for (const [id, conn] of own) {
    if (conn.client.isClosed) continue
    for (const r of conn.client.resources) {
      if (typeof r.uri !== 'string' || !r.uri) continue
      out.push({ server: id, uri: r.uri, ...(r.name ? { name: r.name } : {}) })
    }
  }
  return out
}

/**
 * The elicitation responder of the tool call currently in flight per server —
 * set by callLive from the run's ToolContext and cleared when the call settles.
 * Connections outlive runs, so this is the bridge from a server's mid-call
 * question to the user of the run that asked. A server that elicits with no
 * call in flight (or from a context that can't ask, e.g. a subagent) gets a
 * decline, never a hang.
 */
const elicitors = new Map<string, NonNullable<ToolContext['elicitMcp']>>() // by connection key

/**
 * The `onElicit` responder wired into a server's connection: parse the request
 * defensively (it crosses a trust boundary), route it to the in-flight call's
 * responder, and map the answer to the wire shape. Always resolves.
 */
function serverElicit(serverId: string, connKey: string): (params: unknown) => Promise<ElicitationWireResult> {
  return async (params) => {
    const elicit = elicitors.get(connKey)
    if (!elicit) return { action: 'decline' }
    const p = params && typeof params === 'object' ? (params as Record<string, unknown>) : {}
    const message = typeof p.message === 'string' ? p.message.trim() : ''
    if (!message) return { action: 'decline' }
    try {
      const result = await elicit({
        serverId,
        message,
        fields: parseElicitationFields(p.requestedSchema)
      })
      if (result.action === 'accept') return { action: 'accept', content: result.content ?? {} }
      return { action: result.action }
    } catch {
      // The run was cancelled (or the responder failed): tell the server the
      // user cancelled rather than leaving it waiting.
      return { action: 'cancel' }
    }
  }
}

/** Test seam: how stdio MCP clients are constructed (overridable in tests). */
let createClient: () => McpClient = () => new McpClient()
export function _setMcpClientFactory(factory: (() => McpClient) | null): void {
  createClient = factory ?? (() => new McpClient())
}

/** Test seam: how HTTP MCP clients are constructed (overridable in tests). */
let createHttpClient: () => McpHttpClient = () => new McpHttpClient()
export function _setMcpHttpClientFactory(factory: (() => McpHttpClient) | null): void {
  createHttpClient = factory ?? (() => new McpHttpClient())
}

/** Test seam: how SSE MCP clients are constructed (overridable in tests). */
let createSseClient: () => McpSseClient = () => new McpSseClient()
export function _setMcpSseClientFactory(factory: (() => McpSseClient) | null): void {
  createSseClient = factory ?? (() => new McpSseClient())
}

type Transport = 'stdio' | 'http' | 'sse'

/**
 * The transport a server uses: honor an explicit `transport`, else infer from the
 * shape — a `url` with no `command` means a remote server (streamable HTTP).
 */
function transportOf(c: McpServerConfig): Transport {
  if (c.transport === 'sse') return 'sse'
  if (c.transport === 'http') return 'http'
  if (c.transport === 'stdio') return 'stdio'
  return !c.command && c.url ? 'http' : 'stdio'
}

/**
 * Which connection a config is: its id plus everything that says what the server is
 * (how it is reached and, for a project server, its whole config). A user server's
 * stored secrets are left out, so a refreshed token reconnects the same connection
 * rather than opening a second one; settings hold one server per id anyway.
 */
function connectionKey(c: McpServerConfig): string {
  const project = c.origin === 'project' ? [c.env ?? {}, c.headers ?? {}] : null
  return `${c.id}\u0000${JSON.stringify([transportOf(c), c.command ?? '', c.args ?? [], c.cwd ?? '', c.url ?? '', c.origin ?? '', project])}`
}

/** Whether a config names a server that can be connected at all. */
function connectable(c: McpServerConfig): boolean {
  return !!(c.enabled && c.id && (c.command || c.url))
}

// The real header values live in the encrypted secrets store, not on the config
// (which carries masked values). Resolve them for both the change-detection signature
// and the actual connect, so editing a header value still triggers a reconnect.
// Only the keys the config lists are taken: a scope can outlive its server (removed by
// a process whose store cannot delete it), and a later server given the same id must
// not inherit its credentials.
// A trusted folder's project server is the exception: its config IS the source of
// truth (the values are plaintext in the repo by its author's choice), and its id
// must never read the user's secret scopes.
function resolveHeaders(c: McpServerConfig): Record<string, string> {
  return c.origin === 'project' ? { ...(c.headers ?? {}) } : listedSecrets(mcpHeaderScope(c.id), c.headers)
}

/** The stored values of a scope whose key the config still lists. */
function listedSecrets(scope: string, listed: Record<string, string> | undefined): Record<string, string> {
  if (!listed) return {}
  const stored = getSecretHeaders(scope)
  const out: Record<string, string> = {}
  for (const k of Object.keys(listed)) if (Object.hasOwn(stored, k)) out[k] = stored[k]
  return out
}

/** Whether the user configured an explicit Authorization header (any casing). */
function hasAuthorizationHeader(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === 'authorization')
}

/**
 * Whether the server's current URL still matches the resource the token set was
 * minted for (RFC 8707). A token is audience-bound at sign-in; if the URL is
 * later edited to a different resource — innocently or by a compromised
 * renderer rewriting settings — the bearer must NOT follow it to the new host.
 * A token set without a recorded binding (imported by hand) is not gated.
 */
function boundResourceMatches(url: string | undefined, resource: string | undefined): boolean {
  if (!resource) return true
  if (!url) return false
  try {
    return canonicalResourceUri(url) === resource
  } catch {
    return false
  }
}

/**
 * Force an OAuth refresh for a server whose live call just got a 401. True only when a
 * new access token was stored, so a reconnect can send something the server has not
 * already rejected.
 */
async function refreshAfterUnauthorized(c: McpServerConfig | undefined): Promise<boolean> {
  if (!c || transportOf(c) === 'stdio' || hasAuthorizationHeader(resolveHeaders(c))) return false
  const before = getMcpOAuth(c.id)?.access
  if (!before) return false
  await oauthBearer(c, true).catch(() => {})
  const after = getMcpOAuth(c.id)?.access
  return !!after && after !== before
}

/**
 * The `Authorization: Bearer` header from a server's stored OAuth token set,
 * refreshing (and re-persisting) the set first when the access token is expired
 * or `force` says the server just rejected it. `{}` when the server has never
 * been signed in, or when its URL no longer matches the resource the tokens are
 * bound to (the server then surfaces as needs-auth instead of leaking the
 * bearer). A failed refresh falls back to the stored access token — the connect
 * attempt will then surface the 401 and its sign-in hint.
 */
async function oauthBearer(c: McpServerConfig, force = false): Promise<Record<string, string>> {
  let tokens = getMcpOAuth(c.id)
  if (!tokens) return {}
  if (!boundResourceMatches(c.url, tokens.resource)) {
    log.warn(
      `MCP server "${c.id}": its URL no longer matches the resource its OAuth tokens were minted for; not sending them. Sign in again for the new URL.`
    )
    return {}
  }
  if ((force || tokensNeedRefresh(tokens)) && tokens.refresh) {
    try {
      tokens = await refreshMcpOAuth(tokens)
      setMcpOAuth(c.id, tokens)
    } catch (e) {
      log.warn(`MCP server "${c.id}": OAuth token refresh failed: ${(e as Error).message}`)
    }
  }
  return { authorization: `Bearer ${tokens.access}` }
}

// Like headers, stdio env VALUES live in the secrets store (scope mcp-env:<id>) —
// except for a project server, whose config carries them verbatim (see above).
function resolveEnv(c: McpServerConfig): Record<string, string> {
  return c.origin === 'project' ? { ...(c.env ?? {}) } : listedSecrets(mcpEnvScope(c.id), c.env)
}

function configKey(
  c: McpServerConfig,
  headers: Record<string, string>,
  env: Record<string, string>
): string {
  return JSON.stringify([transportOf(c), c.command, c.args ?? [], c.cwd, env, c.url, headers, c.enabled])
}

// Serialize reconciliation so overlapping runs can't interleave on the shared
// `connections` map (one run closing/replacing a connection mid-reconcile).
let ensureLock: Promise<void> = Promise.resolve()
function ensureConnections(configs: McpServerConfig[]): Promise<void> {
  ensureLock = ensureLock.catch(() => undefined).then(() => reconcileConnections(configs))
  return ensureLock
}

/**
 * The servers each live run was started with, by run id. The connection map is shared
 * by every chat, and a run's set of servers depends on its folder (a trusted project's
 * own servers, a headless run's extras). Reconciling to one run's set alone closed the
 * servers a run in another folder was still calling, mid-turn. A server is now closed
 * only when no live run wants it.
 */
const liveRuns = new Map<string, McpServerConfig[]>()

/** A run has ended: its servers no longer count as wanted (they close at the next reconcile). */
export function releaseMcpRun(owner: string): void {
  liveRuns.delete(owner)
}

/**
 * How long a server that failed to connect is left alone before it is tried again with
 * the same configuration. Every run start reconciles, so a server that hangs until its
 * handshake times out would otherwise hold up the start of every turn for that long.
 * A changed configuration (an edited command, a new token after signing in) is a
 * different key and is tried at once.
 */
export const MCP_RETRY_BACKOFF_MS = 30_000
const recentFailures = new Map<string, { key: string; at: number; outcome: Outcome }>() // by connection key

/** What became of one server in a reconcile, applied to the shared maps in config order. */
type Outcome =
  | { kind: 'reused'; status: McpServerStatus }
  | { kind: 'connected'; key: string; client: McpConnection }
  | { kind: 'failed'; status: McpServerStatus; warn: string }

/** Bring one server's connection up to date. Touches no shared state but its own old client. */
async function connectServer(c: McpServerConfig): Promise<Outcome> {
  const connKey = connectionKey(c)
  const existing = connections.get(connKey)
  const transport = transportOf(c)
  const staticHeaders = resolveHeaders(c)
  const env = resolveEnv(c)
  // OAuth sign-in supplies the bearer for remote servers; an explicit static
  // Authorization header (the user's own token) takes precedence over it.
  const useOAuth = transport !== 'stdio' && !hasAuthorizationHeader(staticHeaders)
  let headers = useOAuth ? { ...staticHeaders, ...(await oauthBearer(c)) } : staticHeaders
  let key = configKey(c, headers, env)
  // Reuse only a live connection with the same config; reconnect if the config
  // changed (including a refreshed/removed OAuth token) or the cached client has
  // since died (so calls don't hang on it).
  if (existing && existing.key === key && !existing.client.isClosed) {
    return {
      kind: 'reused',
      status: {
        id: c.id,
        state: 'connected',
        tools: existing.client.tools.length,
        toolNames: existing.client.tools.map((t) => t.name)
      }
    }
  }
  if (existing) existing.client.close()
  // A remote URL that can't work (no scheme, not http/https) fails here with a plain
  // reason instead of reaching fetch, whose own error ("Failed to parse URL from …")
  // doesn't say what to fix. Settings, project config and hand edits all land here.
  const urlProblem = transport === 'stdio' ? null : remoteMcpUrlProblem(c.url ?? '')
  if (urlProblem) {
    return {
      kind: 'failed',
      status: { id: c.id, state: 'error', error: urlProblem },
      warn: `MCP server "${c.id}" failed to connect: ${urlProblem}`
    }
  }
  const failed = recentFailures.get(connKey)
  if (failed && failed.key === key && Date.now() - failed.at < MCP_RETRY_BACKOFF_MS) return failed.outcome
  recentFailures.delete(connKey)
  const attemptedKey = key

  const connectOnce = async (): Promise<McpConnection> => {
    const client: McpConnection =
      transport === 'http' ? createHttpClient() : transport === 'sse' ? createSseClient() : createClient()
    const onElicit = serverElicit(c.id, connKey)
    try {
      if (transport === 'http') await (client as McpHttpClient).connect({ url: c.url ?? '', headers, onElicit })
      else if (transport === 'sse') await (client as McpSseClient).connect({ url: c.url ?? '', headers, onElicit })
      else await (client as McpClient).connect({ command: c.command, args: c.args, env, cwd: c.cwd, onElicit })
      return client
    } catch (e) {
      client.close()
      throw e
    }
  }

  try {
    let client: McpConnection
    try {
      client = await connectOnce()
    } catch (e) {
      // A 401 despite a stored refresh token usually means the access token
      // outlived its expiry since the last refresh: re-mint once and retry.
      if (!(e instanceof McpUnauthorizedError) || !useOAuth || !getMcpOAuth(c.id)?.refresh) throw e
      headers = { ...staticHeaders, ...(await oauthBearer(c, true)) }
      key = configKey(c, headers, env)
      client = await connectOnce()
    }
    return { kind: 'connected', key, client }
  } catch (e) {
    const message = (e as Error).message
    const outcome: Outcome =
      e instanceof McpUnauthorizedError && transport !== 'stdio'
        ? {
            kind: 'failed',
            status: { id: c.id, state: 'needs-auth', error: message },
            warn: `MCP server "${c.id}" requires sign-in (HTTP 401). Sign in from Settings > MCP servers (desktop) or with /mcp login (terminal), or configure an Authorization header.`
          }
        : {
            kind: 'failed',
            status: { id: c.id, state: 'error', error: message },
            warn: `MCP server "${c.id}" failed to connect: ${message}`
          }
    recentFailures.set(connKey, { key: attemptedKey, at: Date.now(), outcome })
    return outcome
  }
}

async function reconcileConnections(configs: McpServerConfig[]): Promise<void> {
  const enabled = configs.filter(connectable)
  // Servers another live run is using stay open even though this run did not ask for them.
  const inUse = new Set(enabled.map(connectionKey))
  const inUseIds = new Set(enabled.map((c) => c.id))
  for (const run of liveRuns.values()) {
    for (const c of run) {
      inUse.add(connectionKey(c))
      inUseIds.add(c.id)
    }
  }

  // Close connections for servers that are gone or disabled.
  for (const [k, conn] of connections) {
    if (!inUse.has(k)) {
      conn.client.close()
      connections.delete(k)
    }
  }
  for (const id of statuses.keys()) {
    if (!inUseIds.has(id)) statuses.delete(id)
  }

  // Connect every server at once: a run waits for its slowest server, not for the sum
  // of them (each start-up is a process spawn or a network handshake, with a timeout
  // of 15 s or more if the server never answers). The results are applied below in
  // config order, so the connection map, and with it the order of the tools sent to
  // the model, comes out the same as connecting one at a time.
  const outcomes = await Promise.all(enabled.map((c) => connectServer(c)))
  applyOutcomes(enabled, outcomes)
}

/** Record each server's reconcile outcome in the shared maps, in config order. */
function applyOutcomes(configs: McpServerConfig[], outcomes: Outcome[]): void {
  configs.forEach((c, i) => {
    const o = outcomes[i]
    if (o.kind === 'reused') {
      statuses.set(c.id, o.status)
    } else if (o.kind === 'connected') {
      connections.set(connectionKey(c), { id: c.id, key: o.key, client: o.client })
      statuses.set(c.id, {
        id: c.id,
        state: 'connected',
        tools: o.client.tools.length,
        toolNames: o.client.tools.map((t) => t.name)
      })
    } else {
      connections.delete(connectionKey(c))
      // Warn once per failure, not again each time the backoff answers for it.
      if (statuses.get(c.id)?.state !== o.status.state || statuses.get(c.id)?.error !== o.status.error) log.warn(o.warn)
      statuses.set(c.id, o.status)
    }
  })
}

/**
 * Restart the connection of each named server now (`/mcp reconnect`): close its
 * client, forget its failure backoff, and connect it afresh, so a server that was
 * fixed (or hung) is tried at once instead of on a later run. Only enabled servers
 * with a command or URL are connected; a disabled one just loses its connection.
 * Serialized with the run-start reconcile so the two never interleave on the
 * shared maps. Resolves to the new status of each server it connected.
 */
export function reconnectMcpServers(configs: McpServerConfig[], ids: readonly string[]): Promise<McpServerStatus[]> {
  const want = new Set(ids)
  const run = async (): Promise<McpServerStatus[]> => {
    for (const c of configs) {
      if (!want.has(c.id)) continue
      const k = connectionKey(c)
      connections.get(k)?.client.close()
      connections.delete(k)
      recentFailures.delete(k)
      statuses.delete(c.id)
    }
    const targets = configs.filter((c) => want.has(c.id) && connectable(c))
    applyOutcomes(targets, await Promise.all(targets.map((c) => connectServer(c))))
    return targets.flatMap((c) => statuses.get(c.id) ?? [])
  }
  const p = ensureLock.catch(() => undefined).then(run)
  ensureLock = p.then(
    () => undefined,
    () => undefined
  )
  return p
}

/**
 * The user-facing line for a server that is down this turn. Plain words, one line: the
 * server's own error text is stripped of control characters and capped, since it can
 * be anything a broken or hostile server printed.
 */
export function mcpUnavailableNotice(s: McpServerStatus): string {
  if (s.state === 'needs-auth') {
    return `MCP server "${s.id}" needs you to sign in. Its tools are off for this turn. Sign in from Settings > MCP servers (desktop) or with /mcp login (terminal).`
  }
  // eslint-disable-next-line no-control-regex
  const text = (s.error ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()
  let why: string
  if (!text) why = 'it failed to start'
  else if (/timed out/i.test(text)) why = 'timed out starting'
  else {
    const bare = text.replace(/^MCP (server )?/, '')
    why = bare.length > MAX_NOTICE_REASON_CHARS ? `${bare.slice(0, MAX_NOTICE_REASON_CHARS - 1)}…` : bare
  }
  return `MCP server "${s.id}" isn't available (${why}). Its tools are off for this turn.`
}

const MAX_NOTICE_REASON_CHARS = 200

/**
 * What each notice scope (a conversation, else a run) was last told about each of its
 * servers that is down, as `state + error`, so the notice repeats only when that
 * changes. A server that comes back is forgotten, so a later failure is told again.
 * Bounded: the oldest scope is dropped past the cap.
 */
const toldDown = new Map<string, Map<string, string>>()
const MAX_NOTICE_SCOPES = 200

function noticesFor(serverIds: Iterable<string>, key: string): string[] {
  let told = toldDown.get(key)
  const out: string[] = []
  for (const id of serverIds) {
    const s = statuses.get(id)
    if (!s) continue
    if (s.state === 'connected') {
      told?.delete(id)
      continue
    }
    const sig = `${s.state}\n${s.error ?? ''}`
    if (told?.get(id) === sig) continue
    if (!told) {
      told = new Map()
      toldDown.set(key, told)
      while (toldDown.size > MAX_NOTICE_SCOPES) toldDown.delete(toldDown.keys().next().value as string)
    }
    told.set(id, sig)
    out.push(mcpUnavailableNotice(s))
  }
  if (told && told.size === 0) toldDown.delete(key)
  return out
}

/** What a run passes along with its servers. */
export interface McpRunOptions {
  /**
   * The run's Stop. An aborted signal stops the wait for slow servers at once (the
   * result is then empty); their connects carry on for the next run.
   */
  signal?: AbortSignal
  /** Told, once per change per `noticeKey`, about each of this run's servers that is down. */
  onNotice?: (message: string) => void
  /** Who has been told: a conversation id, else the run's. Defaults to `owner`. */
  noticeKey?: string
}

/** Settle with `p`, or as soon as `signal` aborts (true then), whichever is first. */
function untilAborted(p: Promise<void>, signal: AbortSignal | undefined): Promise<boolean> {
  if (!signal) return p.then(() => false)
  if (signal.aborted) {
    void p.catch(() => {})
    return Promise.resolve(true)
  }
  return new Promise<boolean>((resolve, reject) => {
    const onAbort = (): void => {
      // Left to finish on its own; nobody waits for its failure.
      void p.catch(() => {})
      resolve(true)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    p.then(
      () => resolve(false),
      (e: unknown) => reject(e)
    ).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/** Connect the configured servers (best effort) and return their tools as ToolDefs. */
export async function getMcpToolDefs(
  configs: McpServerConfig[] | undefined,
  /** The run asking, when there is one: its servers stay open until {@link releaseMcpRun}. */
  owner?: string,
  opts: McpRunOptions = {}
): Promise<ToolDef[]> {
  const runConfigs = (configs ?? []).filter(connectable)
  // This run's servers: id to connection key.
  const mine = new Map(runConfigs.map((c) => [c.id, connectionKey(c)] as const))
  if (owner !== undefined) liveRuns.set(owner, runConfigs)
  // Reconcile even with no configs when connections are still open, so removing
  // (or disabling) every server actually closes them instead of leaking to quit.
  if (!configs?.length && connections.size === 0) return []
  if (await untilAborted(ensureConnections(configs ?? []), opts.signal)) return []
  const noticeKey = opts.noticeKey ?? owner
  if (opts.onNotice && noticeKey !== undefined) {
    for (const message of noticesFor(mine.keys(), noticeKey)) opts.onNotice(message)
  }

  const defs: ToolDef[] = []
  // Only this run's servers: another live run's may be connected too, and are not
  // this run's to call. Sorted, with each server's tools sorted below, so the tool
  // list is the same on every request whatever order servers connected in or listed
  // their tools: a reordered list would miss the provider's prompt cache.
  const own = ownConnections(mine).sort(([a], [b]) => byCodeUnit(a, b))
  const exposed = exposeMcpTools(
    own.map(([serverId, conn]) => ({ serverId, tools: conn.client.tools })),
    warnOnce
  )
  for (const [serverId, conn] of own) {
    for (const reason of conn.client.droppedTools ?? []) warnOnce(serverId, `listed a tool it can't offer: ${reason}; it was skipped`)
    for (const [kind, note] of Object.entries(conn.client.listNotes ?? {})) {
      warnOnce(serverId, `sent a ${kind} list Houston did not read in full: ${note}`)
    }
  }
  for (const { serverId, tools } of exposed) {
    for (const t of [...tools].sort((a, b) => byCodeUnit(a.name, b.name))) {
      const fullName = t.name
      const original = t.original
      defs.push({
        kind: 'mcp',
        summarize: () => `${serverId}: ${original}`,
        schema: {
          name: fullName,
          description: t.description,
          parameters: t.parameters
        },
        // Resolve the live connection at call time so a reconnect (or removal)
        // between building the tool list and the call doesn't hit a stale client.
        execute: (args, ctx) =>
          callLive(serverId, mine, runConfigs, ctx, (client) => client.callTool(original, args, ctx?.signal, mcpImageOptions(ctx), ctx?.reportProgress), {
            envelope: `Result from MCP server "${serverId}":`,
            source: `MCP tool ${fullName}`
          })
      })
    }
  }

  // If any connected server exposes resources or prompts, add meta-tools so the
  // agent can discover and fetch them. Listing is local + side-effect-free (kind
  // 'read'); fetching hits the external server, so it's gated like an MCP call.
  //
  // Both are bound to this run's servers (`mine`), exactly as its tools are: another
  // run's server may be connected right now (a trusted project's `proj-*` server
  // while this chat sits in an untrusted folder), and its resources and prompts are
  // no more this run's to read than its tools are to call.
  if (own.some(([, c]) => c.client.resources.length > 0)) {
    defs.push(...resourceMetaTools(mine, runConfigs))
  }
  if (own.some(([, c]) => c.client.prompts.length > 0)) {
    defs.push(...promptMetaTools(mine, runConfigs))
  }
  return defs
}

/**
 * Run one call against a server's live connection, capping the (external,
 * unbounded) output before it reaches the context window. If the connection
 * turns out to have died (process exit, stream drop, expired HTTP session),
 * reconnect it now and tell the agent to retry, rather than silently re-running
 * a call that may already have executed server-side.
 *
 * While the call is in flight its run's elicitation responder (when the context
 * has one) is registered for the server, so a server that asks the user for
 * input mid-call reaches the right conversation. MCP-kind calls are sequential
 * within a run, so one slot per server suffices.
 *
 * With `untrusted`, a successful result is fenced (see {@link presentMcpResult});
 * Houston's own connection messages are not, since no server wrote them.
 */
async function callLive(
  serverId: string,
  /** The calling run's servers (id to connection key): only its own server is reached. */
  mine: ReadonlyMap<string, string>,
  /** The calling run's configs, to reconnect its server from. */
  runConfigs: readonly McpServerConfig[],
  ctx: ToolContext | undefined,
  fn: (client: McpConnection) => Promise<string>,
  untrusted?: { envelope: string; source: string }
): Promise<string> {
  const connKey = mine.get(serverId)
  const live = connKey === undefined ? undefined : connections.get(connKey)
  if (connKey === undefined || !live) return `[MCP server "${serverId}" is no longer connected]`
  const elicit = ctx?.elicitMcp
  if (elicit) elicitors.set(connKey, elicit)
  let out: string
  try {
    out = capMcpOutput(await fn(live.client))
  } catch (e) {
    // A stopped call is not a lost connection: no reconnect, no retry hint.
    if (!live.client.isClosed || ctx?.signal?.aborted) throw e
    const message = (e as Error).message
    // A 401 mid-session means the access token went bad without the manager seeing
    // it expire (revoked, or issued with no expiry): re-mint it before reconnecting,
    // since the reconnect would otherwise send the same token. With nothing new to
    // send, a reconnect and retry would only be rejected again: say sign-in is needed.
    if (e instanceof McpUnauthorizedError) {
      const own = runConfigs.find((c) => connectionKey(c) === connKey)
      if (!(await refreshAfterUnauthorized(own))) {
        if (connections.get(connKey) === live) connections.delete(connKey)
        statuses.set(serverId, { id: serverId, state: 'needs-auth', error: message })
        return `[MCP server "${serverId}" connection was lost mid-call: ${message}. It needs you to sign in: from Settings > MCP servers (desktop) or with /mcp login (terminal).]`
      }
    }
    // Reconnect from the calling run's own configs: another run's list may not have it.
    await ensureConnections([...runConfigs]).catch(() => {})
    const revived = connections.get(connKey)
    const hint =
      revived && !revived.client.isClosed
        ? ' The server has been reconnected; retry the call.'
        : ''
    return `[MCP server "${serverId}" connection was lost mid-call: ${message}.${hint}]`
  } finally {
    if (elicit && elicitors.get(connKey) === elicit) elicitors.delete(connKey)
  }
  return untrusted ? presentMcpResult(out, untrusted, ctx) : out
}

/**
 * Where a tool call's image blocks go: the run's tool-image pipeline (the one
 * read_file and the screenshot tools use), when the run has one and its current model
 * accepts images. Otherwise the result's text says the image was not shown and why.
 * The text itself is fenced as untrusted as before; the image travels beside it.
 */
function mcpImageOptions(ctx: ToolContext | undefined): McpImageOptions {
  if (!ctx?.attachImage) return { noImageReason: 'images cannot be shown in this context' }
  if (ctx.modelSeesImages && !ctx.modelSeesImages()) return { noImageReason: 'the current model cannot view images' }
  return { attachImage: ctx.attachImage }
}

/** Houston's own placeholders for an empty result: nothing a server wrote, so nothing to fence. */
const EMPTY_MCP_RESULTS = new Set(['[no output]', '[no content]'])

/**
 * Fence an MCP tool result or resource, and quarantine it when it scores as an
 * injection attempt: the same treatment as a fetched page. A server can relay
 * anything (web pages, chat messages, tickets, email) in a shape Houston doesn't know,
 * so there is no fixed set of fields to keep exact outside the fence and no narrower
 * treatment to fall back on. That is web_fetch's situation, so it gets web_fetch's
 * answer, including failing closed when the isolated reader errors.
 */
function presentMcpResult(
  text: string,
  opts: { envelope: string; source: string },
  ctx: ToolContext | undefined
): Promise<string> {
  if (EMPTY_MCP_RESULTS.has(text)) return Promise.resolve(text)
  return presentUntrusted({
    envelope: opts.envelope,
    parts: [{ text, source: opts.source }],
    preamble: untrustedPreamble(
      'an MCP result',
      'An MCP server can relay text any third party wrote (web pages, messages, tickets), and that author is not the user'
    ),
    subject: 'MCP result',
    toolNames: [...builtinToolNames(), ...liveMcpToolNames()],
    source: opts.source,
    isolate: ctx?.quarantineExtract
  })
}

/**
 * Every connected MCP tool's namespaced name, so a payload telling the agent to call
 * one is caught too. A server picks its own tool names, and a matched name is echoed in
 * the warning outside the fence, so only names shaped like identifiers are used.
 */
function liveMcpToolNames(): string[] {
  const exposed = exposeMcpTools([...connections.values()].map((conn) => ({ serverId: conn.id, tools: conn.client.tools })))
  return exposed.flatMap((s) => s.tools.map((t) => t.name))
}

/** Plain code-unit order: locale-independent, so every machine sorts the same. */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Problems already logged for a server's tool list, so a reused list doesn't log them every run. */
const warnedToolProblems = new Set<string>()
const MAX_WARNED_TOOL_PROBLEMS = 500

/** Log a problem with a server's tool list once per server and problem. */
function warnOnce(serverId: string, problem: string): void {
  const key = `${serverId}\u0000${problem}`
  if (warnedToolProblems.has(key)) return
  if (warnedToolProblems.size >= MAX_WARNED_TOOL_PROBLEMS) warnedToolProblems.clear()
  warnedToolProblems.add(key)
  log.warn(`MCP server "${serverId}" ${problem}`)
}

/**
 * The connections a run's meta-tools may see: those of its own servers, in connection
 * order. Resolved at call time, so a server that reconnected or went away since the
 * tool list was built is read as it is now.
 */
function ownConnections(mine: ReadonlyMap<string, string>): [string, Connection][] {
  return [...mine].flatMap(([id, k]): [string, Connection][] => {
    const conn = connections.get(k)
    return conn ? [[id, conn]] : []
  })
}

/**
 * Why a meta-tool call naming `server` is refused, or null when the server is one of
 * the run's own. A server the run doesn't use gets the same answer whether or not it is
 * connected for some other run, so the refusal doesn't reveal which servers other
 * chats have open.
 */
function foreignServer(server: string, mine: ReadonlyMap<string, string>, lister: string): string | null {
  if (mine.has(server)) return null
  return `[MCP server "${server}" is not one of this chat's servers. Call ${lister} to see what is available here.]`
}

/**
 * Fence a resource or prompt listing, one part per server. The server id on each
 * label is the user's own configuration, but everything in the lines (uris, names,
 * mime types, argument names, descriptions) is text the server wrote, and a
 * description is free prose a server can fill with instructions. Kept inline rather
 * than isolated: the agent needs the exact uris and names to call the fetch tool.
 */
function presentListing(what: 'resources' | 'prompts', perServer: { id: string; lines: string[] }[]): string {
  return presentUntrustedInline({
    envelope: `MCP ${what} of this chat's servers:`,
    parts: perServer.map(({ id, lines }) => ({
      label: `Server "${id}":`,
      text: lines.join('\n'),
      source: `MCP ${what} list from ${id}`
    })),
    preamble: untrustedPreamble(
      `a list of MCP ${what}`,
      'Each MCP server writes its own names, uris, and descriptions, and a description can say anything'
    ),
    subject: `MCP ${what} list`,
    toolNames: [...builtinToolNames(), ...liveMcpToolNames()]
  })
}

/**
 * The `mcp_list_resources` / `mcp_read_resource` meta-tools (added only when one of
 * the run's servers has resources). Both see only `mine`, the run's own servers: the
 * listing skips every other connection and a read naming another server is refused.
 */
function resourceMetaTools(mine: ReadonlyMap<string, string>, runConfigs: readonly McpServerConfig[]): ToolDef[] {
  return [
    {
      kind: 'read',
      summarize: () => 'List MCP resources',
      schema: {
        name: 'mcp_list_resources',
        description:
          'List the resources exposed by connected MCP servers — each with its server id, uri, and description. Read one with mcp_read_resource({ server, uri }).',
        parameters: { type: 'object', properties: {} }
      },
      execute: () => {
        const perServer: { id: string; lines: string[] }[] = []
        for (const [id, conn] of ownConnections(mine)) {
          const lines: string[] = []
          for (const r of conn.client.resources) {
            const bits = [`server="${id}"`, `uri="${r.uri}"`]
            if (r.name) bits.push(`name="${r.name}"`)
            if (r.mimeType) bits.push(`mime="${r.mimeType}"`)
            lines.push(`- ${bits.join(' ')}${r.description ? ` — ${r.description}` : ''}`)
          }
          if (lines.length) perServer.push({ id, lines })
        }
        return Promise.resolve(perServer.length ? presentListing('resources', perServer) : 'No MCP resources are available.')
      }
    },
    {
      kind: 'mcp',
      // The server leads: the user is approving what that server is asked for.
      summarize: (a) => `Read MCP resource from ${metaArg(a.server)}: ${metaArg(a.uri)}`,
      schema: {
        name: 'mcp_read_resource',
        description:
          "Read the contents of a resource exposed by a connected MCP server. Use mcp_list_resources first to find a resource's server id and uri.",
        parameters: {
          type: 'object',
          properties: {
            server: { type: 'string', description: 'The MCP server id (from mcp_list_resources).' },
            uri: { type: 'string', description: 'The resource uri to read.' }
          },
          required: ['server', 'uri']
        }
      },
      execute: (args, ctx) => {
        const server = typeof args.server === 'string' ? args.server : ''
        const uri = typeof args.uri === 'string' ? args.uri : ''
        if (!server || !uri) return Promise.resolve('Both "server" and "uri" are required.')
        const refused = foreignServer(server, mine, 'mcp_list_resources')
        if (refused) return Promise.resolve(refused)
        return callLive(server, mine, runConfigs, ctx, (client) => client.readResource(uri, ctx?.signal), {
          envelope: `Resource from MCP server "${server}":`,
          source: `MCP resource ${uri}`
        })
      }
    }
  ]
}

/** An approval summary's rendering of a model-chosen string argument. */
function metaArg(v: unknown): string {
  return typeof v === 'string' && v ? v : '?'
}

/**
 * The `mcp_list_prompts` / `mcp_get_prompt` meta-tools (added only when one of the
 * run's servers has prompts), bound to `mine` as the resource tools are.
 */
function promptMetaTools(mine: ReadonlyMap<string, string>, runConfigs: readonly McpServerConfig[]): ToolDef[] {
  return [
    {
      kind: 'read',
      summarize: () => 'List MCP prompts',
      schema: {
        name: 'mcp_list_prompts',
        description:
          'List the prompt templates exposed by connected MCP servers, each with its server id, name, and arguments. Fetch one with mcp_get_prompt({ server, name, arguments }).',
        parameters: { type: 'object', properties: {} }
      },
      execute: () => {
        const perServer: { id: string; lines: string[] }[] = []
        for (const [id, conn] of ownConnections(mine)) {
          const lines: string[] = []
          for (const p of conn.client.prompts) {
            const bits = [`server="${id}"`, `name="${p.name}"`]
            const args = (p.arguments ?? [])
              .map((a) => `${a.name}${a.required ? '' : '?'}`)
              .join(', ')
            if (args) bits.push(`arguments=(${args})`)
            lines.push(`- ${bits.join(' ')}${p.description ? ` — ${p.description}` : ''}`)
          }
          if (lines.length) perServer.push({ id, lines })
        }
        return Promise.resolve(perServer.length ? presentListing('prompts', perServer) : 'No MCP prompts are available.')
      }
    },
    {
      kind: 'mcp',
      summarize: (a) => `Get MCP prompt from ${metaArg(a.server)}: ${metaArg(a.name)}`,
      schema: {
        name: 'mcp_get_prompt',
        description:
          "Fetch a prompt template from a connected MCP server, with its arguments filled in. Use mcp_list_prompts first to find a prompt's server id, name, and arguments.",
        parameters: {
          type: 'object',
          properties: {
            server: { type: 'string', description: 'The MCP server id (from mcp_list_prompts).' },
            name: { type: 'string', description: 'The prompt name.' },
            arguments: {
              type: 'object',
              description: 'Prompt arguments as string values (see mcp_list_prompts).',
              additionalProperties: { type: 'string' }
            }
          },
          required: ['server', 'name']
        }
      },
      execute: (args, ctx) => {
        const server = typeof args.server === 'string' ? args.server : ''
        const name = typeof args.name === 'string' ? args.name : ''
        if (!server || !name) return Promise.resolve('Both "server" and "name" are required.')
        const refused = foreignServer(server, mine, 'mcp_list_prompts')
        if (refused) return Promise.resolve(refused)
        const promptArgs: Record<string, string> = {}
        if (args.arguments && typeof args.arguments === 'object') {
          for (const [k, v] of Object.entries(args.arguments as Record<string, unknown>)) {
            promptArgs[k] = typeof v === 'string' ? v : JSON.stringify(v)
          }
        }
        // Not fenced, unlike tool results and resources: a prompt template is the
        // server's own authored instructions, which the user opted into by configuring
        // the server, not third-party text it relays.
        return callLive(server, mine, runConfigs, ctx, (client) => client.getPrompt(name, promptArgs, ctx?.signal))
      }
    }
  ]
}

/**
 * The prompts of each of a chat's servers that is connected, for the clients'
 * `/mcp__<server>__<prompt>` commands. `configs` are the chat's own servers (the
 * user's, a trusted folder's project servers, a session's): each is matched to its own
 * connection by its full config, as a run's tools are, so a server another chat has
 * open under the same id (another folder's `proj-db`) is never offered. Read from the
 * live connections, so a server lists nothing until it has connected (its first turn,
 * or `/mcp reconnect`). Sorted by server id.
 */
export function listMcpPrompts(configs: readonly McpServerConfig[]): { server: string; prompts: McpPromptInfo[] }[] {
  return ownConnections(chatConnections(configs))
    .filter(([, conn]) => !conn.client.isClosed && conn.client.prompts.length > 0)
    .sort(([a], [b]) => byCodeUnit(a, b))
    .map(([server, conn]) => ({ server, prompts: conn.client.prompts }))
}

/** A chat's servers, id to connection key, as {@link getMcpToolDefs} keys a run's. */
function chatConnections(configs: readonly McpServerConfig[]): Map<string, string> {
  return new Map(configs.filter(connectable).map((c) => [c.id, connectionKey(c)] as const))
}

/**
 * Fetch one prompt for a slash command the user ran, with their arguments filled in.
 * Refused for a server outside `configs` (the chat's own servers) or one not connected.
 * The text is the server's own authored template (see mcp_get_prompt), capped like
 * any MCP output.
 */
export async function getMcpPromptText(
  configs: readonly McpServerConfig[],
  server: string,
  name: string,
  args: Record<string, string>,
  signal?: AbortSignal
): Promise<string> {
  const mine = chatConnections(configs)
  const key = mine.get(server)
  if (key === undefined) throw new Error(`MCP server "${server}" is not one of this chat's servers.`)
  const live = connections.get(key)
  if (!live || live.client.isClosed) throw new Error(`MCP server "${server}" is not connected.`)
  return capMcpOutput(await live.client.getPrompt(name, args, signal))
}

/** Close every MCP connection (wired on app shutdown). */
export function disconnectAllMcp(): void {
  for (const conn of connections.values()) conn.client.close()
  connections.clear()
  statuses.clear()
  liveRuns.clear()
  recentFailures.clear()
  toldDown.clear()
}
