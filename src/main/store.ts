import { readFileSync, existsSync, mkdirSync, statSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname, isAbsolute } from 'node:path'
import { preserveCorruptFile, writeFileAtomicSync } from './atomic-write'
import { log } from './logger'
import { getUserDataDir } from './userData'
import type {
  AppSettings,
  ApprovalPolicy,
  FolderTrust,
  FolderTrustState,
  McpServerConfig,
  PermissionRule,
  ProviderConfig
} from '@shared/types'
import {
  REDACTED_HEADER_VALUE,
  folderTrustState,
  isRedactedHeaderValue,
  mcpEnvScope,
  mcpHeaderScope,
  providerHeaderScope,
  upsertFolderTrust,
  removeFolderTrust
} from '@shared/types'
import {
  backfillDefaultModels,
  pruneDefaultModels,
  renameBuiltInProviderLabels,
  DEFAULT_COMPACTION_THRESHOLD,
  DEFAULT_REASONING_EFFORT,
  defaultSettings,
  reconcileSelectedModel,
  SETTINGS_SCHEMA_VERSION,
  stripBuiltInModelLabels
} from '@shared/defaults'
import { SEARCH_PROVIDERS } from '@shared/search'
import { existingInstallOnboarding } from '@shared/onboarding'
import { readLastSeenVersion } from './update-state'

/**
 * Persistent app settings (everything except secrets). Stored as JSON in userData.
 * `hasKey` on each provider is recomputed from the credential store on every read
 * and is never persisted here. Custom-header VALUES are likewise never persisted here
 * — they can be bearer tokens, so they live in the encrypted secret store (moved out
 * here via the injected header-secret seam) and only their keys, with redacted values,
 * survive round-trips through disk and the renderer.
 */

/**
 * Injected "is a usable credential stored for this id?" check, used to attach the
 * live `hasKey` flags. A seam rather than an import: `./secrets` pulls in electron
 * (safeStorage), which would make every consumer of the store Electron-bound. The
 * Electron shell wires `secrets.hasKey` at startup (wireAgentHost.ts); the
 * standalone CLI wires its env-var/credential-file check.
 */
let hasKeyFn: ((id: string) => boolean) | null = null

/** Bind the credential-presence check. Call once during startup, before any read. */
export function configureHasKey(fn: (id: string) => boolean): void {
  hasKeyFn = fn
}

/**
 * Injected approval mode for a fresh install (no settings file yet), from the live
 * sandbox status: see freshInstallApprovalPolicy. A seam because the sandbox backend is
 * the shell's to probe. Unwired, a fresh install starts in the shared default (ask).
 */
let freshApprovalPolicyFn: (() => ApprovalPolicy) | null = null

/** Bind the fresh-install approval mode. Call once during startup, before any read. */
export function configureFreshInstallApprovalPolicy(fn: () => ApprovalPolicy): void {
  freshApprovalPolicyFn = fn
}

/** Settings for an install that has never written a settings file. */
function freshInstallSettings(): AppSettings {
  const base = defaultSettings()
  return freshApprovalPolicyFn ? { ...base, approvalPolicy: freshApprovalPolicyFn() } : base
}

function hasKey(id: string): boolean {
  if (!hasKeyFn) {
    throw new Error(
      'Credential check not configured — call configureHasKey() during startup before reading settings.'
    )
  }
  return hasKeyFn(id)
}

/**
 * Injected "store this API key" writer, the write-side companion to
 * {@link configureHasKey}. A seam for the same reason: the real backing differs per
 * host — the Electron shell wires safeStorage (`secrets.setKey`, wireAgentHost.ts);
 * the standalone CLI wires its plaintext credentials file (`cliSetKey`, src/cli).
 * Lets the host-neutral terminal client (the TUI's `/login` flow) persist a key
 * without importing either backend. Returns the env var currently shadowing the id,
 * if any, so the caller can warn that the environment still wins (CLI only; the
 * desktop resolves keys from safeStorage alone, so it always reports null).
 */
let setKeyFn: ((id: string, key: string) => { shadowedByEnv: string | null }) | null = null

/** Bind the API-key writer. Optional — hosts that can't persist keys leave it unset. */
export function configureSetKey(fn: (id: string, key: string) => { shadowedByEnv: string | null }): void {
  setKeyFn = fn
}

/** True when a writable key store is wired (so the TUI can offer in-session key entry). */
export function canSetKey(): boolean {
  return setKeyFn !== null
}

/**
 * Injected "forget this stored API key" writer, the delete-side companion to
 * {@link configureSetKey} (safeStorage on the desktop, cli-credentials.json on the
 * CLI). Returns true when a stored key was removed. Optional, like the writer.
 */
let removeKeyFn: ((id: string) => boolean) | null = null

/** Bind the API-key remover. Hosts that can't persist keys leave it unset. */
export function configureRemoveKey(fn: (id: string) => boolean): void {
  removeKeyFn = fn
}

/** True when a key remover is wired (so the TUI can offer `/login forget-key`). */
export function canRemoveKey(): boolean {
  return removeKeyFn !== null
}

/** Forget the stored API key for `id`; true if one was removed. Guard with {@link canRemoveKey}. */
export function removeProviderKey(id: string): boolean {
  if (!removeKeyFn) {
    throw new Error('No writable key store configured: call configureRemoveKey() during startup.')
  }
  return removeKeyFn(id)
}

/**
 * Injected "is an MCP OAuth token set stored for this server?" check, used to
 * attach the derived `hasOAuth` flag on MCP server configs. A seam for the same
 * reason as {@link configureHasKey}. Optional: hosts without an MCP OAuth store
 * simply report false everywhere.
 */
let mcpOAuthPresenceFn: (serverId: string) => boolean = () => false

/** Bind the MCP OAuth presence check. Call once during startup. */
export function configureMcpOAuthPresence(fn: (serverId: string) => boolean): void {
  mcpOAuthPresenceFn = fn
}

/** Persist an API key for `id`. Throws if no writer was wired — guard with {@link canSetKey}. */
export function setProviderKey(id: string, key: string): { shadowedByEnv: string | null } {
  if (!setKeyFn) {
    throw new Error('No writable key store configured — call configureSetKey() during startup.')
  }
  return setKeyFn(id, key)
}

/**
 * Injected store for custom-header VALUES (a provider/MCP-server bearer token). A seam
 * for the same reason as {@link configureHasKey}: the real backing is `./secrets`
 * (electron safeStorage), which the store must not import so it stays portable. The
 * Electron shell wires the safeStorage-backed maps (wireAgentHost.ts); the standalone
 * CLI wires its env/file source. `get` returns `{}` for an unknown scope.
 */
export interface HeaderSecretStore {
  get(scope: string): Record<string, string>
  set(scope: string, headers: Record<string, string>): void
  remove(scope: string): void
  /**
   * Whether `set` actually persists values. The standalone CLI wires a no-op
   * writer (its values come from cli-headers.json), so UIs collecting secret
   * values (headers / stdio env) can warn instead of silently dropping them.
   * Absent means writable.
   */
  writable?: boolean
}
let headerSecrets: HeaderSecretStore | null = null

/** Bind the header-secret store. Call once during startup, before any settings read. */
export function configureHeaderSecrets(store: HeaderSecretStore): void {
  headerSecrets = store
}

function requireHeaderSecrets(): HeaderSecretStore {
  if (!headerSecrets) {
    throw new Error(
      'Header-secret store not configured — call configureHeaderSecrets() during startup before reading settings.'
    )
  }
  return headerSecrets
}

/** True when settings saves persist secret VALUES (headers / stdio env). */
export function canPersistHeaderSecrets(): boolean {
  return headerSecrets?.writable !== false
}

let cache: AppSettings | null = null

/**
 * The settings file as {@link cache} last saw it (see {@link fileStamp}). The desktop
 * app and a terminal session share the profile, and each keeps its own cache, so a
 * file that no longer matches was saved by the other process since.
 */
let cacheStamp = ''

function settingsPath(): string {
  return join(getUserDataDir(), 'settings.json')
}

/**
 * The settings file's identity: inode, mtime and size, or `missing`. Every save is an
 * atomic rename, so each one gets a fresh inode. One stat, cheap enough per read.
 */
function fileStamp(): string {
  try {
    const st = statSync(settingsPath())
    return `${st.ino}:${st.mtimeMs}:${st.size}`
  } catch {
    return 'missing'
  }
}

/**
 * The schema version to write: this build's, or a higher one the file already carries.
 * A newer Houston may have written the file (the user downgraded), and its migrations
 * already ran on it. Stamping this build's lower version would make the next upgrade run
 * them again: re-adding models the user has since deleted, redoing one-time decisions.
 * Keeping the higher number means a downgrade-then-upgrade runs nothing twice; this build
 * still reads and writes the file, and settings it doesn't know survive the round trip.
 */
function stampedVersion(...versions: Array<number | undefined>): number {
  return Math.max(SETTINGS_SCHEMA_VERSION, ...versions.map((v) => (typeof v === 'number' ? v : 0)))
}

function migrate(raw: Partial<AppSettings>): AppSettings {
  const base = defaultSettings()
  const fromVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 0
  let providers =
    Array.isArray(raw.providers) && raw.providers.length > 0 ? raw.providers : base.providers
  // v2: backfill built-in default models (e.g. the GPT-5 family) added since this
  // install last wrote its settings. Version-gated so it runs once per upgrade —
  // a model the user deletes afterwards stays deleted instead of reappearing.
  if (fromVersion < 2) providers = backfillDefaultModels(providers)
  // v3: seed the newly-added Claude Fable model into installs that already migrated to
  // v2. Scoped to just that id — a full backfill here would re-add other defaults the
  // user has since deleted, breaking the "stays deleted" guarantee above.
  // (A no-op since v9 dropped Fable 5 from the seed; kept so the ladder reads in order.)
  if (fromVersion < 3) providers = backfillDefaultModels(providers, ['claude-fable-5'])
  // v4: model display names are now derived from the id (one convention per provider),
  // so drop the stale hardcoded labels older versions seeded — they no longer matched
  // what a live Fetch returns and made a provider's list read inconsistently. Also seed
  // the current OpenAI GPT-5.x line (scoped to the new ids, per the "stays deleted" rule
  // above — older gpt-5/gpt-4o defaults the user kept are left untouched).
  if (fromVersion < 4) {
    // (The OpenAI add is a no-op since v8 replaced these in the seed with the GPT-6 line.)
    const newOpenAiModels = ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.4']
    providers = stripBuiltInModelLabels(backfillDefaultModels(providers, newOpenAiModels))
  }
  // v5: the compaction threshold defaults to window-relative sizing, and only an
  // explicit override is stored. Older versions stamped the fixed default into
  // every settings.json, indistinguishable from a user choice — drop exactly that
  // value so those installs pick up the automatic behavior. Any other stored
  // number was set deliberately and is kept as an override.
  const upgraded = { ...raw }
  if (fromVersion < 5 && upgraded.compactionThreshold === DEFAULT_COMPACTION_THRESHOLD) {
    delete upgraded.compactionThreshold
  }
  // v6: Google retired gemini-2.5-flash and gemini-2.0-flash ("no longer available to new
  // users") — they 404 on every call, so an install that still lists them offers models that
  // can only fail. Prune exactly those two and seed the current 3.x line in their place. (No
  // release ever shipped schemaVersion 6, so this list is corrected in place rather than via a
  // v7 prune — no install has run it. gemini-3.5-flash was briefly seeded here and dropped: it
  // could not serve a trivial request on two consecutive live runs.) The 3.1-flash-lite add is
  // a no-op since v7 dropped it from the seed. The prune is NOT scoped by the "stays deleted"
  // rule the backfills follow: that rule protects a user's deliberate choice, and no one can
  // deliberately choose a model the API refuses to serve. A selection left dangling by the
  // prune is reconciled below.
  if (fromVersion < 6) {
    providers = pruneDefaultModels(providers, ['gemini-2.5-flash', 'gemini-2.0-flash'])
    providers = backfillDefaultModels(providers, ['gemini-3.1-flash-lite'])
  }
  // v7: the current Gemini lineup. gemini-2.5-pro is closed to new users but still serves
  // accounts that already use it, so it is not pruned. (Its 3.1-pro-preview add is a no-op
  // since v13 replaced it in the seed with gemini-4-argon.)
  if (fromVersion < 7) {
    providers = backfillDefaultModels(providers, [
      'gemini-3.1-pro-preview',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite'
    ])
  }
  // v8: the GPT-6 line. Nothing is pruned: the GPT-5.x models it supersedes still serve.
  // (Its gpt-6-astra and gpt-6.1-sol adds are no-ops since v17 replaced them in the seed
  // with the 6.2 releases.)
  if (fromVersion < 8) {
    providers = backfillDefaultModels(providers, ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna'])
  }
  // v9: the Claude 5.x lineup (Fable 5.1, Opus 5.5, Sonnet 5.5). Scoped like the v3 Fable
  // add so a user's deleted defaults stay deleted; nothing is pruned, since the releases
  // they supersede still serve. (The Fable 5.1 add is a no-op since v16 replaced it in the
  // seed with Fable 5.2, and the Opus and Sonnet 5.5 adds since v19 replaced them with 5.6.)
  if (fromVersion < 9) {
    providers = backfillDefaultModels(providers, ['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5'])
  }
  // v10: first-run onboarding. Only a settings file written before it shipped reaches
  // this gate (a fresh install has no file to migrate). Existing desktop users already
  // know their way around, so every tip is marked seen and nothing appears on its own.
  // The profile is shared with the terminal clients, so "existing" means the desktop
  // app has run here before (it records its version on every launch, after this
  // migration). Someone who has only used the terminal is new to the desktop app.
  if (fromVersion < 10 && upgraded.onboarding === undefined) {
    upgraded.onboarding = readLastSeenVersion() !== null ? existingInstallOnboarding() : {}
  }
  // v11: the local providers' seeded names changed ("Local — Ollama" → "Ollama (local)"). The
  // name is saved with the provider, so rename the ones still carrying the old seed.
  if (fromVersion < 11) providers = renameBuiltInProviderLabels(providers)
  // v12: Claude Haiku 5.5. Scoped like the other adds; Haiku 4.5 still serves, so it stays.
  if (fromVersion < 12) providers = backfillDefaultModels(providers, ['claude-haiku-5-5'])
  // v13: Gemini 4 Argon. Scoped; gemini-3.1-pro-preview, which it replaces in the seed, still serves.
  if (fromVersion < 13) providers = backfillDefaultModels(providers, ['gemini-4-argon'])
  // v14: the reasoning default moved from off to DEFAULT_REASONING_EFFORT. Every earlier
  // install wrote `off` into its settings as the default, indistinguishable from a choice,
  // so it moves once; a level other than off was picked deliberately and is kept. Anyone
  // who wants off again sets it after this, and later versions don't revisit it.
  if (fromVersion < 14 && upgraded.reasoningEffort === 'off') {
    upgraded.reasoningEffort = DEFAULT_REASONING_EFFORT
  }
  // v15: GPT-6.1 Terra. Scoped like the other adds; nothing it sits beside is retired.
  if (fromVersion < 15) providers = backfillDefaultModels(providers, ['gpt-6.1-terra'])
  // v16: Claude Fable 5.2. Scoped; Fable 5.1, which it replaces in the seed, still serves.
  if (fromVersion < 16) providers = backfillDefaultModels(providers, ['claude-fable-5-2'])
  // v17: GPT-6.2 Astra and Sol. Scoped; gpt-6-astra and gpt-6.1-sol, which they replace in
  // the seed, still serve. (The gpt-6.2-astra add is a no-op since v18 replaced it in the
  // seed with gpt-6.3-astra.)
  if (fromVersion < 17) providers = backfillDefaultModels(providers, ['gpt-6.2-astra', 'gpt-6.2-sol'])
  // v18: GPT-6.3 Astra. Scoped; gpt-6.2-astra, which it replaces in the seed, still serves.
  if (fromVersion < 18) providers = backfillDefaultModels(providers, ['gpt-6.3-astra'])
  // v19: Claude Opus 5.6 and Sonnet 5.6. Scoped; the 5.5 releases they replace in the seed
  // still serve.
  if (fromVersion < 19) providers = backfillDefaultModels(providers, ['claude-opus-5-6', 'claude-sonnet-5-6'])
  const merged: AppSettings = {
    ...base,
    ...upgraded,
    // A file written by a newer Houston keeps its higher version (see stampedVersion).
    schemaVersion: stampedVersion(fromVersion),
    providers
  }
  // Drop a selection that no longer matches any configured model — e.g. a settings.json
  // edited by hand, or one written before a model/provider was removed.
  merged.selected = reconcileSelectedModel(providers, merged.selected)
  return merged
}

/**
 * Read settings.json through the migrations. `upgraded` flags that the file was written
 * by an older schema, so the caller saves the migrated result: a migration that reads
 * outside state (v10 checks whether the desktop app has run) must be decided once, not
 * re-run on a later launch after that state has changed.
 */
function loadFromDisk({ held = false }: { held?: boolean } = {}): {
  settings: AppSettings
  upgraded: boolean
  unreadable?: boolean
} {
  const path = settingsPath()
  // Only a missing file is a fresh install. An unreadable one belongs to an existing
  // install, which gets the plain defaults rather than the fresh-install mode.
  if (!existsSync(path)) return { settings: freshInstallSettings(), upgraded: false }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (e) {
    if (held) {
      // This process already holds good settings, and keeps serving them: its next save
      // puts them back. Moving the file aside here would only make the next read look
      // like a fresh install. (Bytes it can't read it couldn't copy aside either.)
      log.warn(`settings: could not read ${path} (${(e as Error)?.message ?? e}); keeping the settings already loaded`)
      return { settings: defaultSettings(), upgraded: false, unreadable: true }
    }
    const kept = preserveCorruptFile(path)
    log.warn(
      `settings: could not read ${path} (${(e as Error)?.message ?? e}); ` +
        (kept ? `moved it to ${kept}` : 'could not move it aside')
    )
    return { settings: defaultSettings(), upgraded: false, unreadable: true }
  }
  try {
    const parsed = JSON.parse(text) as Partial<AppSettings>
    const fromVersion = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 0
    return { settings: migrate(parsed), upgraded: fromVersion < SETTINGS_SCHEMA_VERSION }
  } catch {
    // A hand edit with a stray comma, or a truncated file: the next save replaces it
    // with defaults (or this process's copy), so keep the user's bytes first. The parse
    // error is not logged: its message quotes the file's text.
    const kept = preserveCorruptFile(path)
    log.warn(
      `settings: ${path} could not be loaded, using defaults; ` +
        (kept ? `kept a copy at ${kept}` : 'could not keep a copy')
    )
    return { settings: defaultSettings(), upgraded: false, unreadable: true }
  }
}

// ---- Custom-header secrets ----
//
// Header values can be bearer tokens, so they're handled like the API key: the real
// values live in the encrypted secrets store, keyed by scope. On disk (settings.json)
// and to the renderer only the header KEYS survive, with the values redacted. The
// secrets store is the source of truth for request-building (providers/index.ts,
// mcp/manager.ts read it directly).

/** On-disk redaction: keep the header keys, blank the values. */
function redactHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return headers
  return Object.fromEntries(Object.keys(headers).map((k) => [k, '']))
}

/** Renderer mask: keep the header keys, show a stored value as the mask placeholder. */
function maskHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return headers
  return Object.fromEntries(Object.keys(headers).map((k) => [k, REDACTED_HEADER_VALUE]))
}

function sameHeaders(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a)
  return ak.length === Object.keys(b).length && ak.every((k) => a[k] === b[k])
}

/**
 * Reconcile one scope's headers against the secret store and return the on-disk
 * redacted form (keys kept, values blanked). A redacted incoming value — the renderer
 * mask or the on-disk blank — means "unchanged": carry the stored secret forward. Any
 * other value is a freshly entered secret (or legacy cleartext read off disk) that
 * replaces it; `migrated` flags that so the caller can rewrite a legacy file.
 *
 * The on-disk key set (`diskKeys`) is tracked separately from the secret map: the
 * profile is shared with the standalone CLI, whose store can't read the desktop's
 * encrypted values, so a redacted key with no locally-resolvable secret is preserved
 * on disk rather than dropped — otherwise the CLI saving settings would strip the
 * desktop's header keys. A header is only removed by dropping its key entirely.
 */
function reconcileScope(
  scope: string,
  incoming: Record<string, string> | undefined
): { headers?: Record<string, string>; migrated: boolean } {
  if (!incoming) return { headers: incoming, migrated: false }
  const store = requireHeaderSecrets()
  const existing = store.get(scope)
  const secretMap: Record<string, string> = {}
  const diskKeys: string[] = []
  let sawPlaintext = false
  for (const [k, v] of Object.entries(incoming)) {
    diskKeys.push(k) // the key stays visible on disk / to the renderer either way
    if (isRedactedHeaderValue(v)) {
      if (existing[k] !== undefined) secretMap[k] = existing[k]
    } else {
      secretMap[k] = v
      sawPlaintext = true
    }
  }
  try {
    if (Object.keys(secretMap).length === 0) {
      // Guard the delete on `existing` being non-empty so a transient decrypt failure
      // (which also yields {}) can't wipe recoverable ciphertext.
      if (Object.keys(existing).length) store.remove(scope)
    } else if (!sameHeaders(secretMap, existing)) {
      store.set(scope, secretMap)
    }
  } catch {
    // Secret store unavailable (e.g. no OS keyring): don't strip or corrupt anything —
    // leave the incoming config as-is. persist() still keeps values off disk and the
    // renderer still sees them masked.
    return { headers: incoming, migrated: false }
  }
  return {
    headers: diskKeys.length ? Object.fromEntries(diskKeys.map((k) => [k, ''])) : undefined,
    migrated: sawPlaintext
  }
}

/**
 * Pull every provider's and MCP server's secret header values into the encrypted
 * store, returning settings whose header values are redacted for disk. `migrated`
 * flags that cleartext was present (a legacy file), so the caller rewrites it.
 */
function extractHeaderSecrets(settings: AppSettings): { settings: AppSettings; migrated: boolean } {
  let migrated = false
  const take = (scope: string, headers?: Record<string, string>): Record<string, string> | undefined => {
    const r = reconcileScope(scope, headers)
    if (r.migrated) migrated = true
    return r.headers
  }
  const providers: ProviderConfig[] = settings.providers.map((p) => ({
    ...p,
    headers: take(providerHeaderScope(p.id), p.headers)
  }))
  const mcpServers: McpServerConfig[] | undefined = settings.mcpServers?.map((s) => ({
    ...s,
    headers: take(mcpHeaderScope(s.id), s.headers),
    // stdio env values get the same secret treatment as header values.
    env: take(mcpEnvScope(s.id), s.env)
  }))
  return {
    settings: { ...settings, providers, mcpServers: mcpServers ?? settings.mcpServers },
    migrated
  }
}

function persist(settings: AppSettings): void {
  const path = settingsPath()
  mkdirSync(dirname(path), { recursive: true })
  // Don't persist the derived hasKey flag, and never write custom-header values in
  // cleartext — their secrets live in the encrypted store (moved out by
  // extractHeaderSecrets before we get here); this strips the values as a safety net
  // so a stray real value can't leak to disk even if that step is bypassed.
  const toWrite: AppSettings = {
    ...settings,
    providers: settings.providers.map((p) => ({ ...p, hasKey: false, headers: redactHeaders(p.headers) })),
    mcpServers: settings.mcpServers?.map((s) => ({
      ...s,
      headers: redactHeaders(s.headers),
      env: redactHeaders(s.env),
      hasOAuth: undefined // derived, recomputed on read
    })),
    searchKeyStatus: undefined // derived, recomputed on read
  }
  // 0600 — owner read/write only. Matches secrets.json: even with header secrets moved
  // out, settings.json still holds workspace paths, prompts, and MCP endpoints.
  writeFileAtomicSync(path, JSON.stringify(toWrite, null, 2), 0o600)
  cacheStamp = fileStamp()
}

/**
 * Attach the live `hasKey` flag from the secrets store, and mask every custom-header
 * value so a stored secret never reaches the renderer — only the keys, with a mask
 * placeholder marking that a value exists.
 */
function withKeyFlags(settings: AppSettings): AppSettings {
  return {
    ...settings,
    providers: settings.providers.map((p) => ({
      ...p,
      hasKey: hasKey(p.id),
      headers: maskHeaders(p.headers)
    })),
    mcpServers: settings.mcpServers?.map((s) => ({
      ...s,
      headers: maskHeaders(s.headers),
      env: maskHeaders(s.env),
      hasOAuth: mcpOAuthPresenceFn(s.id)
    })),
    searchKeyStatus: Object.fromEntries(SEARCH_PROVIDERS.map((p) => [p.id, hasKey(p.keyId)]))
  }
}

export function getSettings(): AppSettings {
  if (cache) {
    // Another Houston process saved settings since this one last read or wrote them:
    // read them again. Otherwise each process kept its own copy until restart, so a
    // rule removed in the desktop app still applied in a running terminal session, and
    // the next save from either one wrote its stale copy over what the other had saved.
    // Every read-modify-write here goes through this read, so it starts from the file.
    const stamp = fileStamp()
    if (stamp === cacheStamp) return withKeyFlags(cache)
    const loaded = loadFromDisk({ held: true })
    if (loaded.unreadable) {
      // A file that no longer parses (a hand edit mid-typo) is not a change to adopt:
      // keep what this process has, rather than the defaults, which its next save
      // would write over everything. Read again once the file changes. (Nothing was
      // moved aside, so the next read sees this same file, not a fresh install.)
      cacheStamp = stamp
      return withKeyFlags(cache)
    }
    const fresh = adopt(loaded, stamp)
    // What follows settings (the native menu's recents and shortcuts) follows a change
    // made elsewhere too.
    for (const listener of settingsListeners) listener(fresh)
    return withKeyFlags(fresh)
  }
  const stamp = fileStamp()
  return withKeyFlags(adopt(loadFromDisk(), stamp))
}

/**
 * Make settings read from disk the cache. `stamp` is the file as it was before the
 * read, so a save landing mid-read is picked up by the next one rather than missed.
 */
function adopt(loaded: ReturnType<typeof loadFromDisk>, stamp: string): AppSettings {
  const { settings, migrated } = extractHeaderSecrets(loaded.settings)
  cache = settings
  cacheStamp = stamp
  // A legacy settings.json with cleartext header values: rewrite it now (0600, values
  // stripped) so the plaintext doesn't linger on disk until the next explicit save.
  // Likewise save a schema upgrade, so its one-time decisions stick.
  if (migrated || loaded.upgraded) persist(settings)
  return settings
}

/**
 * Drop the stored header and env values of every MCP server a save removes, so a
 * server added later under the same id does not inherit them.
 */
function forgetRemovedMcpSecrets(before: McpServerConfig[] | undefined, after: McpServerConfig[] | undefined): void {
  if (!before?.length || !after) return
  const kept = new Set(after.map((s) => s.id))
  for (const s of before) {
    if (kept.has(s.id)) continue
    for (const scope of [mcpHeaderScope(s.id), mcpEnvScope(s.id)]) {
      try {
        requireHeaderSecrets().remove(scope)
      } catch {
        // Secret store unavailable: nothing more to do here (the manager only sends the
        // keys a config lists, so a left-over value still reaches no other server).
      }
    }
  }
}

const settingsListeners = new Set<(settings: AppSettings) => void>()

export function saveSettings(next: AppSettings): AppSettings {
  // Removing the selected model in Settings only rewrites `providers`; reconcile so the
  // now-dangling `selected` is re-pointed to a valid model (or cleared) as part of the
  // same save, instead of persisting a stale reference the picker can't resolve.
  const reconciled: AppSettings = {
    ...next,
    selected: reconcileSelectedModel(next.providers, next.selected),
    // Main records the recent models (rememberModel); a save carrying an older copy
    // (the renderer's settings from before the last run) must not roll that back.
    ...(cache?.recentModels ? { recentModels: cache.recentModels } : {})
  }
  forgetRemovedMcpSecrets(cache?.mcpServers, next.mcpServers)
  const { settings } = extractHeaderSecrets({
    ...reconciled,
    schemaVersion: stampedVersion(next.schemaVersion, cache?.schemaVersion)
  })
  cache = settings
  persist(cache)
  for (const listener of settingsListeners) listener(cache)
  return withKeyFlags(cache)
}


/**
 * Run `listener` after every settings save (e.g. so the native menu can follow the
 * recents list and keybindings). Returns an unsubscribe fn.
 */
export function onSettingsSaved(listener: (settings: AppSettings) => void): () => void {
  settingsListeners.add(listener)
  return () => settingsListeners.delete(listener)
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  return saveSettings({ ...getSettings(), ...patch })
}

/**
 * Flag a model its provider answered "not found" for (`unavailable`), or clear the flag
 * once it answers again. A no-op when the model isn't in that provider's list (a
 * run-only override) or the flag already matches, so a turn never rewrites settings
 * for nothing.
 */
export function setModelUnavailable(
  providerId: string,
  modelId: string,
  unavailable: boolean,
  today: Date = new Date()
): void {
  const current = getSettings()
  const provider = current.providers.find((p) => p.id === providerId)
  const model = provider?.models.find((m) => m.id === modelId)
  if (!provider || !model || !!model.unavailableAt === unavailable) return
  const next = unavailable
    ? { ...model, unavailableAt: today.toISOString().slice(0, 10) }
    : (({ unavailableAt: _cleared, ...rest }) => rest)(model)
  saveSettings({
    ...current,
    providers: current.providers.map((p) =>
      p.id === providerId ? { ...p, models: p.models.map((m) => (m.id === modelId ? next : m)) } : p
    )
  })
}

/**
 * Persist a permission rule from an in-prompt "Always allow" / "Always deny" choice.
 * Prepended so it wins over the user's existing (often broader) allow and ask rules,
 * and deduped so repeated clicks don't pile up identical rules. It never wins over a
 * deny the user already has: a matching deny decides wherever it sits (see matchRule).
 * Returns the updated settings (or the current ones unchanged when the rule already
 * exists).
 */
export function addPermissionRule(rule: PermissionRule): AppSettings {
  const current = getSettings().permissionRules ?? []
  if (
    current.some(
      (r) =>
        r.action === rule.action &&
        r.tool === rule.tool &&
        r.match === rule.match &&
        !!r.exact === !!rule.exact
    )
  ) {
    return getSettings()
  }
  return updateSettings({ permissionRules: [{ ...rule, addedAt: Date.now(), source: 'prompt' }, ...current] })
}

/** Look up a provider by id from current settings. */
export function getProvider(providerId: string): ProviderConfig | undefined {
  return getSettings().providers.find((p) => p.id === providerId)
}

/** True when `path` is still an existing directory we can open as a workspace. */
export function workspaceExists(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Push a workspace path to the front of the recents list (deduped, capped). Dead
 * entries (a folder that no longer exists — e.g. a torn-down worktree) are pruned
 * as we go, so the recents self-heal and can't seed a new chat with a phantom repo.
 * The freshly-added `path` is kept unconditionally; callers pass a live directory.
 */
export function rememberWorkspace(path: string): AppSettings {
  const current = getSettings()
  const recents = [
    path,
    ...current.recentWorkspaces.filter((p) => p !== path && workspaceExists(p))
  ].slice(0, 10)
  return updateSettings({ recentWorkspaces: recents })
}

/** How many recently used models the model picker's Recent section keeps. */
export const RECENT_MODEL_LIMIT = 5

/**
 * Record a model a run is starting on at the front of the recent-models list (deduped,
 * capped). Only a model the settings still list under that provider is kept, so a
 * run-only override or a removed provider never shows up in the picker. A no-op
 * (no save) when it is already first.
 */
export function rememberModel(sel: { providerId: unknown; model: unknown }): AppSettings {
  const current = getSettings()
  const { providerId, model } = sel
  if (typeof providerId !== 'string' || typeof model !== 'string') return current
  const provider = current.providers.find((p) => p.id === providerId)
  if (!provider?.models.some((m) => m.id === model)) return current
  const prior = current.recentModels ?? []
  if (prior[0]?.providerId === providerId && prior[0]?.model === model) return current
  const list = [
    { providerId, model },
    ...prior.filter((r) => !(r.providerId === providerId && r.model === model))
  ].slice(0, RECENT_MODEL_LIMIT)
  if (cache) cache = { ...cache, recentModels: list }
  return saveSettings({ ...current, recentModels: list })
}

/**
 * Open a folder the renderer named directly (a recent folder picked from the welcome
 * screen or the folder menu, or a folder dragged onto the window) rather than one the
 * native picker returned. Accepts only an absolute path to an existing directory, so a
 * dropped file or a recent that vanished comes back null, and records it as the most
 * recent workspace. Returns the path to open, or null.
 */
export function openWorkspaceFolder(path: unknown): string | null {
  if (typeof path !== 'string' || path === '' || !isAbsolute(path)) return null
  if (!workspaceExists(path)) {
    pruneRecentWorkspaces()
    return null
  }
  rememberWorkspace(path)
  return path
}

/**
 * Where the "Choose a project folder" dialog opens: the parent of the most recent
 * live workspace, since the next project is usually a sibling of the last one.
 * Falls back to the home folder rather than leaving it to the OS, which reuses
 * whatever folder any of the app's file dialogs last visited (e.g. an attachment's).
 */
export function workspacePickerStartDir(): string {
  const recent = getSettings().recentWorkspaces.find(workspaceExists)
  if (recent) {
    const parent = dirname(recent)
    if (workspaceExists(parent)) return parent
  }
  return homedir()
}

/**
 * Realpath-normalize a workspace path so the "don't ask again" list matches the
 * same folder regardless of how it's spelled (e.g. macOS's `/tmp` → `/private/tmp`
 * symlink, or a symlinked project dir). Falls back to the raw path when it can't be
 * resolved (a since-deleted folder), which still round-trips consistently.
 */
function normalizeWorkspacePath(workspace: string): string {
  try {
    return realpathSync(workspace)
  } catch {
    return workspace
  }
}

/**
 * Whether the user opted out of the first-write "Initialize git repository" prompt
 * for this workspace ("Don't ask again for this folder"). Compared realpath-normalized
 * so it matches the path however it's spelled.
 */
export function isGitInitDismissed(workspace: string): boolean {
  if (!workspace) return false
  const target = normalizeWorkspacePath(workspace)
  return (getSettings().gitInitDismissed ?? []).includes(target)
}

/**
 * Record that the user opted out of the first-write git-init prompt for this
 * workspace. Realpath-normalized and deduped; a no-op (returns current settings)
 * when already present or given no path.
 */
export function dismissGitInit(workspace: string): AppSettings {
  if (!workspace) return getSettings()
  const target = normalizeWorkspacePath(workspace)
  const current = getSettings().gitInitDismissed ?? []
  if (current.includes(target)) return getSettings()
  return updateSettings({ gitInitDismissed: [...current, target] })
}

/**
 * A workspace's trust state for its project's elevating config, given the
 * CURRENT elevated-config fingerprint (see projectConfig.elevatedConfigHash).
 * Realpath-normalized like the other per-workspace records.
 */
export function folderTrustFor(workspace: string, elevatedHash: string): FolderTrustState {
  if (!workspace) return 'undecided'
  return folderTrustState(getSettings().trustedFolders, normalizeWorkspacePath(workspace), elevatedHash)
}

/**
 * Record the user's trust decision for a workspace, bound to the elevating
 * config's current fingerprint. 'trusted' honors the project's allow rules,
 * hooks, and MCP servers until that subset changes; 'never' permanently ignores
 * them (and suppresses the prompt) until the user changes their mind here.
 */
export function setFolderTrust(
  workspace: string,
  decision: FolderTrust['decision'],
  elevatedHash: string
): AppSettings {
  if (!workspace) return getSettings()
  const entry: FolderTrust = {
    path: normalizeWorkspacePath(workspace),
    decision,
    hash: elevatedHash,
    decidedAt: Date.now()
  }
  return updateSettings({ trustedFolders: upsertFolderTrust(getSettings().trustedFolders, entry) })
}

/**
 * Forget a workspace's trust decision (`/trust forget`), so the folder is undecided
 * and asked about again. Only ever removes a record: it can't grant trust.
 */
export function forgetFolderTrust(workspace: string): { settings: AppSettings; forgot: boolean } {
  if (!workspace) return { settings: getSettings(), forgot: false }
  const path = normalizeWorkspacePath(workspace)
  const records = getSettings().trustedFolders
  if (!records?.some((r) => r.path === path)) return { settings: getSettings(), forgot: false }
  return { settings: updateSettings({ trustedFolders: removeFolderTrust(records, path) }), forgot: true }
}

/**
 * Drop recent-workspace entries whose directory no longer exists. Run once at
 * startup so a folder deleted since the last launch (e.g. a worktree removed with
 * its chat) can't become the default workspace for the next new chat. Persists
 * only when something actually changed.
 */
export function pruneRecentWorkspaces(): AppSettings {
  const current = getSettings()
  const live = current.recentWorkspaces.filter(workspaceExists)
  if (live.length === current.recentWorkspaces.length) return current
  return updateSettings({ recentWorkspaces: live })
}
