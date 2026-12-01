import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import {
  APPROVAL_POLICIES,
  folderTrustState,
  isApprovalPolicy,
  type AppSettings,
  type ApprovalPolicy,
  type ProviderConfig,
  type SandboxStatus
} from '@shared/types'
import { loadProjectConfig } from './agent/projectConfig'
import {
  parseSessionFlag,
  readFlagFile,
  sessionFlagConflict,
  readSessionFile,
  resolveSessionInputs,
  scopeEntryText,
  sessionFlagFields,
  type SessionFlags,
  type SessionInputs
} from './sessionFlags'
import { formatSchemaErrors, schemaProblems, validateJson, type JsonSchema } from '@shared/jsonSchema'
import { stripControlChars, terminalText } from './tui-wrap'
import { missingKeyHint } from '@shared/provider-keys'
import { runtimeMissingLine } from '@shared/runtimes'
import { compactionNoticeText, modelFallbackText, retryNoticeText, verificationNoticeText } from '@shared/runNotices'
import { formatReceiptLines, type TurnReceipt } from '@shared/evidence'
import { formatReadinessLines } from '@shared/planReadiness'
import { pickDefaultModel } from '@shared/models'
import { assertNever } from '@shared/assert'
import { CLI_FLAGS } from '../cli/flags'
import { approvalAskReasonShort } from '@shared/approvalReasons'
import { createFindingPrinter } from '@shared/reviewFindings'
import { formatCost } from '@shared/usage'
import {
  isReasoningEffort,
  systemNoteMessage,
  type AgentEvent,
  type AgentRunRequest,
  type ChatMessage,
  type ConversationSettingsPatch,
  type ElicitationResult,
  type PlanDecision,
  type ReasoningEffort,
  type RunLimitReason,
  type RunSettingsOverrides,
  type StopReason,
  type ToolApprovalDecision,
} from '@shared/agent'
import { SubagentTermLines } from '@shared/subagents'

/**
 * One-shot headless mode: run a single prompt through the agent loop without the
 * GUI, writing the reply to stdout as each model round completes, and exit with a
 * status code. The agent loop is already UI-agnostic, so this is just an alternate
 * entry point + transport — the same provider adapters, tools, sandbox, and rules
 * apply.
 *
 * Everything here is pure / dependency-injected (no Electron, no real I/O) so it
 * can be unit-tested; index.ts wires the real deps when a prompt flag is present.
 */

/**
 * The process exit codes of a headless run, so a script or benchmark harness can
 * tell a finished task from one that ran out of budget without parsing output.
 * Documented for users in docs/headless.md and docs/houston-guide.md; keep them in sync.
 */
export const HEADLESS_EXIT = {
  /** The agent finished on its own. */
  ok: 0,
  /** An error or aborted run, a stalled agent, or a call refused under `--on-approval fail`. */
  failed: 1,
  /** A bad flag value, or no prompt (an empty stdin). Nothing ran. */
  usage: 2,
  /** The run hit a budget (its step cap or the model's output limit) before finishing. */
  limit: 3,
  /** `--output-schema`: the final answer still didn't match the schema after one corrective turn. */
  schema: 4,
  /** The agent finished, but the last `--verify` (or verifyOnStop) check it ran failed. */
  verify: 5
} as const

/**
 * What stops a headless run cleanly: a termination signal, or `SIGPIPE`, which stands
 * for stdout's reader going away (the host sees the EPIPE write error; Node itself
 * ignores the signal, so it is never subscribed to).
 */
export type HeadlessSignal = 'SIGINT' | 'SIGTERM' | 'SIGHUP' | 'SIGPIPE'
/** The signals a host subscribes to. */
export const HEADLESS_SIGNALS: readonly HeadlessSignal[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * The shell convention for a process stopped by a signal: 128 plus its number. A closed
 * stdout exits 141, what the shell reports for a pipeline writer SIGPIPE stopped.
 */
export const HEADLESS_SIGNAL_EXIT: Record<HeadlessSignal, number> = { SIGHUP: 129, SIGINT: 130, SIGPIPE: 141, SIGTERM: 143 }

/**
 * The version of the `--json` output contract: the `system`/`init` line, the
 * event lines, and the `result` line, as described by
 * docs/schemas/headless-events.schema.json. Bump it on any change a consumer could
 * trip over (a field removed or renamed, a type or meaning changed); adding an
 * optional field or a new event type does not need a bump.
 */
export const HEADLESS_SCHEMA_VERSION = 1

/**
 * How a headless run (or, with `--input-format stream-json`, one turn of it) ended:
 * the `status` of the `--json` result line.
 */
export type HeadlessStatus =
  | 'success'
  | 'limit'
  | 'stalled'
  | 'approval_denied'
  | 'error'
  | 'schema_invalid'
  | 'input_error'
  | 'verify_failed'
  | 'aborted'

/**
 * The first line a `--json` run prints: what the run is about to do, so a harness
 * can check its setup (and the contract version) before reading any events.
 */
export interface HeadlessInit {
  type: 'system'
  subtype: 'init'
  schemaVersion: number
  /** The Houston build running the task. */
  houstonVersion: string
  cwd: string
  /** Null when no provider or model could be resolved (the run then ends at once). */
  providerId: string | null
  model: string | null
  approvalPolicy: ApprovalPolicy
  onApproval: HeadlessApprovalMode
  inputFormat: HeadlessInputFormat
  /** The saved session this run belongs to, for a later `--resume`. */
  conversationId?: string
  /** The tools the model is offered, once the run assembled them (built-ins and MCP). */
  tools?: string[]
  /** `--allowed-tools` / `--disallowed-tools`, as given. */
  allowedTools?: string[]
  disallowedTools?: string[]
  /** The ids of the `--mcp-config` servers, as the model's tool names carry them (`run-<id>`). */
  mcpServers?: string[]
  /** Whether the final answer must match an `--output-schema`. */
  outputSchema: boolean
  /** The worktree `-w` created for this run (it is kept: `cwd` is its path). */
  worktree?: { path: string; branch: string }
  /**
   * The host's shell sandbox: whether commands run confined, and, when they can't be
   * and the cause is known, why and the fix. `enforced: false` with `onApproval: allow`
   * means approved shell commands run with the user's full access.
   */
  sandbox?: SandboxStatus
  /** `--allow-unconfined-shell` was passed: unconfined shell commands may be auto-approved. */
  allowUnconfinedShell?: boolean
}

/**
 * The last line a `--json` run prints: one summary a harness can read instead of
 * folding the event stream itself.
 */
export interface HeadlessResult {
  type: 'result'
  schemaVersion: number
  status: HeadlessStatus
  /** The final `done` event's stop reason; null when the run never got that far. */
  stopReason: StopReason | null
  /** Why the loop stopped short, when a `limit` event ended it. */
  limitReason?: RunLimitReason
  /** Model rounds the agent took (the unit `--max-turns` caps). */
  turns: number
  /** Estimated cost in USD, subagent and review rounds included. */
  costUsd: number
  /**
   * True when part of the run was on a model with no known price: `costUsd` leaves
   * that part out, so it is a lower bound, and `--max-cost` could not be enforced for it.
   */
  costUnknown?: boolean
  inputTokens: number
  outputTokens: number
  durationMs: number
  /** The assistant text streamed after the run's last tool call: its closing answer. */
  finalText: string
  /**
   * What Houston recorded running this turn (the commands that test, build, install,
   * or serve, with their real exit codes, and the files changed), when there was any.
   * The loop builds it, not the model, so a harness can check `finalText` against it.
   */
  receipt?: TurnReceipt
  /** `--output-schema`: the final answer parsed as JSON, present only when it matched the schema. */
  structured_output?: unknown
  /** `--output-schema`: why the final answer didn't match, when it didn't. */
  schemaErrors?: string[]
  /** What went wrong, for a run that ended before the agent did anything (status `error` or `input_error`). */
  error?: string
}

/**
 * Where a headless run's prompts come from:
 * - text:        one prompt, from `-p` or stdin, then the process exits.
 * - stream-json: newline-delimited `{"type":"user","content":"..."}` lines on stdin,
 *                each starting a turn once the previous one finishes; EOF ends the
 *                session. Needs `--json`.
 */
export const HEADLESS_INPUT_FORMATS = ['text', 'stream-json'] as const

export type HeadlessInputFormat = (typeof HEADLESS_INPUT_FORMATS)[number]

/**
 * What headless does when the loop asks for a tool approval (there is no human
 * to answer). Approval prompts fire under 'ask'/'auto-edit' for their gated
 * kinds, and under EVERY policy for the always-prompt cases: network/MCP first
 * use, unconfined shell, and workspace-escaping shell.
 * - allow: approve the call (the pre-flag behavior, and full-auto's default)
 * - deny:  refuse the call; the agent sees the denial and continues within
 *          what the policy auto-approves
 * - fail:  refuse the call AND exit non-zero, so a script can tell the run hit
 *          a permission wall it wasn't granted
 */
export const HEADLESS_APPROVAL_MODES = ['allow', 'deny', 'fail'] as const

export type HeadlessApprovalMode = (typeof HEADLESS_APPROVAL_MODES)[number]

/** Runtime guard: true when `v` is a known `--on-approval` mode. */
export function isHeadlessApprovalMode(v: unknown): v is HeadlessApprovalMode {
  return typeof v === 'string' && (HEADLESS_APPROVAL_MODES as readonly string[]).includes(v)
}

export interface HeadlessOptions extends SessionFlags {
  prompt: string
  cwd: string
  providerId?: string
  model?: string
  /**
   * Defaults to 'plan' (read-only) so a headless run can't edit/run unless asked.
   * Note: the `verifyOnStop` verification gate only runs after an edit, so it needs
   * `--full-auto` (or `--approval auto-edit`) headless — under plan mode it never fires.
   */
  approvalPolicy: ApprovalPolicy
  /**
   * `--on-approval`: how to resolve approval prompts (see HEADLESS_APPROVAL_MODES).
   * Defaults per policy: 'allow' under full-auto (that policy already opted into
   * everything, and unsandboxed CI hosts prompt for every shell command), 'deny'
   * otherwise — a policy chosen to gate actions keeps gating them unattended
   * instead of being silently rubber-stamped into full-auto.
   */
  onApproval: HeadlessApprovalMode
  /**
   * `--allow-shell-network`: let shell commands reach the network this run. Interactively
   * that takes a conscious "Allow for run" (or, under full-auto, the one-time network
   * consent), because the shell sandbox can read the whole filesystem. Headless has no
   * prompt to pick it from, and `--on-approval allow` approves each call the way plain
   * "Allow" does, which runs shell offline. So the grant is its own explicit flag rather
   * than a side effect of approving calls. Under full-auto, `--on-approval allow` still
   * answers the network consent too.
   */
  allowShellNetwork: boolean
  /**
   * `--allow-unconfined-shell`: on a host where the OS sandbox can't confine shell
   * commands, let `--on-approval allow` approve them anyway, so each runs with the
   * user's full access. Without it those commands are refused even under full-auto:
   * an unattended run never runs unconfined shell by default.
   */
  allowUnconfinedShell?: boolean
  json: boolean
  /** `--continue`: resume the most recent session in this folder (script → take over). */
  continueSession: boolean
  /** `--resume <id>`: resume a specific saved session (e.g. one started in the TUI). */
  resumeId?: string
  /**
   * Read the prompt from stdin (`-p -`, or a piped stdin with no prompt given);
   * `prompt` is empty until runHeadless reads it.
   */
  promptFromStdin?: boolean
  /** `--max-turns`: a hard step cap for this run, over settings.maxIterations. */
  maxTurns?: number
  /** `--max-cost`: the USD cost at which the run is stopped (maxCostUsd, a hard cap). */
  maxCostUsd?: number
  /** `--verify`: run this command at a natural stop after edits (verifyOnStop + verifyCommand). */
  verifyCommand?: string
  /** `--no-memory`: run without saved memories (memoryEnabled false). */
  noMemory?: boolean
  /** `--input-format`: where prompts come from (default 'text'). */
  inputFormat?: HeadlessInputFormat
  /**
   * `--output-schema`: a JSON Schema the final answer must match, as given: inline
   * JSON (starts with `{`) or an absolute path to a file holding it. runHeadless
   * reads and checks it before anything runs.
   */
  outputSchema?: string
  /**
   * A flag carried a value it can't take. runHeadless reports it and exits with
   * HEADLESS_EXIT.usage before anything runs, rather than silently running with
   * a budget or check the caller didn't ask for.
   */
  usageError?: string
  /**
   * The worktree the entry created for `-w` (and moved `cwd` into), reported on
   * the `--json` init line. A one-shot run always keeps it.
   */
  createdWorktree?: { path: string; branch: string }
}

/** Facts about the process's stdin that decide whether a prompt can come from it. */
export interface HeadlessStdin {
  /** stdin is a pipe or a redirected file, not a terminal or /dev/null. */
  stdinPiped?: boolean
  /**
   * Take a piped stdin as the prompt even with no `-p` at all. The standalone CLI
   * sets it (a bare `houston` in a pipe has no other use); the desktop binary
   * doesn't, since a bare launch there opens the window.
   */
  bareStdinPrompt?: boolean
}

/**
 * Every flag the headless parser reads. `-p` followed by one of these takes no
 * value from it, so `-p --json` with a piped prompt doesn't run "--json" as the task.
 */
export const HEADLESS_FLAGS = new Set([
  '-p',
  '--prompt',
  '--continue',
  '--resume',
  '-C',
  '--cwd',
  '--model',
  '--provider',
  '--approval',
  '--full-auto',
  '--on-approval',
  '--allow-shell-network',
  '--allow-unconfined-shell',
  '--json',
  '--effort',
  '--max-turns',
  '--max-cost',
  '--verify',
  '--no-memory',
  '--input-format',
  '--output-schema',
  '--allowed-tools',
  '--disallowed-tools',
  '--append-system-prompt',
  '--mcp-config',
  '-n',
  '--name',
  '--add-dir',
  '-w',
  '--worktree'
])

/**
 * Every word `-p` treats as the next flag rather than its prompt: the headless
 * parser's own flags and every flag of the CLI's table (`--unattended`,
 * `--screen-reader`, `--help`, ...), so `-p --unattended` with a piped prompt reads
 * the prompt from stdin.
 */
const FLAG_WORDS: ReadonlySet<string> = new Set([...HEADLESS_FLAGS, ...CLI_FLAGS.flatMap((f) => f.names)])

/** Read a flag's value, supporting both `--flag value` and `--flag=value`. */
export function flagValue(argv: string[], i: number): { value?: string; next: number } {
  const arg = argv[i]
  const eq = arg.indexOf('=')
  if (eq >= 0) return { value: arg.slice(eq + 1), next: i }
  const v = argv[i + 1]
  if (v === undefined) return { value: undefined, next: i }
  return { value: v, next: i + 1 }
}

export function nameOf(arg: string): string {
  const eq = arg.indexOf('=')
  return eq >= 0 ? arg.slice(0, eq) : arg
}

/**
 * Parse argv for headless mode. Returns null when no prompt flag is present, so
 * the caller launches the normal GUI. Unknown tokens (the binary path, the app
 * path Electron injects, etc.) are ignored. The prompt comes from stdin for
 * `-p -`, and for a `-p` with no value (or, with `bareStdinPrompt`, no `-p` at
 * all) when stdin is piped.
 */
export function parseHeadlessArgs(
  argv: string[],
  defaultCwd: string,
  stdin: HeadlessStdin = {}
): HeadlessOptions | null {
  let prompt: string | undefined
  let promptFlag = false
  let cwd = defaultCwd
  let providerId: string | undefined
  let model: string | undefined
  let approvalPolicy: ApprovalPolicy = 'plan'
  let onApproval: HeadlessApprovalMode | undefined
  let allowShellNetwork = false
  let allowUnconfinedShell = false
  let json = false
  let continueSession = false
  let resumeId: string | undefined
  const session: SessionFlags = {}
  let maxTurns: number | undefined
  let maxCostUsd: number | undefined
  let verifyCommand: string | undefined
  let noMemory = false
  let inputFormat: HeadlessInputFormat | undefined
  let outputSchema: string | undefined
  let usageError: string | undefined
  // Keep the first bad value: it's the one the caller reads about.
  const bad = (message: string): void => {
    usageError ??= message
  }

  for (let i = 0; i < argv.length; i++) {
    const name = nameOf(argv[i])
    // The flags the interactive session takes too (effort, tool scope, MCP, title, …).
    const sessionNext = parseSessionFlag(argv, i, defaultCwd, session, bad)
    if (sessionNext !== null) {
      i = sessionNext
      continue
    }
    if (name === '-p' || name === '--prompt') {
      promptFlag = true
      if (!argv[i].includes('=') && argv[i + 1] !== undefined && FLAG_WORDS.has(nameOf(argv[i + 1]))) {
        prompt = undefined
        continue
      }
      const { value, next } = flagValue(argv, i)
      prompt = value
      i = next
    } else if (name === '--max-turns') {
      const { value, next } = flagValue(argv, i)
      const n = value !== undefined && /^[0-9]+$/.test(value) ? Number(value) : NaN
      if (Number.isSafeInteger(n) && n >= 1) maxTurns = n
      else bad(`--max-turns must be a whole number of at least 1 (got ${quoted(value)})`)
      i = next
    } else if (name === '--max-cost') {
      const { value, next } = flagValue(argv, i)
      const usd = value !== undefined && value.trim() !== '' ? Number(value) : NaN
      if (Number.isFinite(usd) && usd > 0) maxCostUsd = usd
      else bad(`--max-cost must be a positive amount in US dollars, like 2 or 0.5 (got ${quoted(value)})`)
      i = next
    } else if (name === '--verify') {
      const { value, next } = flagValue(argv, i)
      if (value !== undefined && value.trim() !== '') verifyCommand = value
      else bad('--verify needs a command to run, like --verify "npm test"')
      i = next
    } else if (name === '--input-format') {
      const { value, next } = flagValue(argv, i)
      if (isHeadlessInputFormat(value)) inputFormat = value
      else bad(`--input-format must be one of ${HEADLESS_INPUT_FORMATS.join(', ')} (got ${quoted(value)})`)
      i = next
    } else if (name === '--output-schema') {
      const { value, next } = flagValue(argv, i)
      const v = value?.trim()
      if (!v) bad('--output-schema needs a JSON Schema: a file path, or the schema itself as JSON')
      else if (outputSchema !== undefined) bad('--output-schema can be given only once')
      else outputSchema = v.startsWith('{') ? v : resolvePath(defaultCwd, v)
      i = next
    } else if (name === '--continue') {
      continueSession = true
    } else if (name === '--resume') {
      const { value, next } = flagValue(argv, i)
      resumeId = value
      i = next
    } else if (name === '-C' || name === '--cwd') {
      const { value, next } = flagValue(argv, i)
      // Relative to the folder Houston was started in, like every other path flag.
      if (value) cwd = isAbsolute(value) ? value : resolvePath(defaultCwd, value)
      i = next
    } else if (name === '--model') {
      const { value, next } = flagValue(argv, i)
      model = value
      i = next
    } else if (name === '--provider') {
      const { value, next } = flagValue(argv, i)
      providerId = value
      i = next
    } else if (name === '--approval') {
      const { value, next } = flagValue(argv, i)
      // A typo must not silently run in the default (plan) policy and exit 0.
      if (isApprovalPolicy(value)) approvalPolicy = value
      else bad(`--approval must be one of ${APPROVAL_POLICIES.join(', ')} (got ${quoted(value)})`)
      i = next
    } else if (name === '--full-auto') {
      approvalPolicy = 'full-auto'
    } else if (name === '--on-approval') {
      const { value, next } = flagValue(argv, i)
      // Fail closed: an unrecognized value denies rather than falling back to
      // the policy default, which under --full-auto would silently be 'allow'.
      onApproval = isHeadlessApprovalMode(value) ? value : 'deny'
      i = next
    } else if (name === '--allow-shell-network') {
      // A bare switch. A value form is a usage error rather than ignored or read as a
      // grant, so `--allow-shell-network=false` can't turn network on, and a script
      // that wrote `=true` learns that it didn't.
      if (argv[i].includes('=')) bad('--allow-shell-network takes no value; pass it on its own')
      else allowShellNetwork = true
    } else if (name === '--allow-unconfined-shell') {
      // A bare switch, like --allow-shell-network: a value form never grants it.
      if (argv[i].includes('=')) bad('--allow-unconfined-shell takes no value; pass it on its own')
      else allowUnconfinedShell = true
    } else if (name === '--json') {
      json = true
    } else if (name === '--no-memory') {
      if (argv[i].includes('=')) bad('--no-memory takes no value; pass it on its own')
      else noMemory = true
    }
  }

  const conflict = sessionFlagConflict(session, { continueSession, resumeId })
  if (conflict) bad(conflict)

  // stream-json reads every prompt from stdin, one line per turn, so it is a
  // headless run on its own (no -p needed) and takes no -p prompt.
  if (inputFormat === 'stream-json') {
    if (prompt !== undefined && prompt !== '' && prompt !== '-') {
      bad('--input-format stream-json reads its prompts from stdin; drop the -p prompt')
    }
    if (!json) bad('--input-format stream-json needs --json output')
    prompt = ''
  }
  // `-p -` always reads stdin; a missing prompt does when stdin was piped in.
  const promptFromStdin =
    inputFormat !== 'stream-json' &&
    (prompt === '-' ||
    ((prompt === undefined || prompt === '') &&
      stdin.stdinPiped === true &&
      (promptFlag || stdin.bareStdinPrompt === true)))
  if (inputFormat !== 'stream-json' && !promptFromStdin && (prompt === undefined || prompt === '')) return null
  return {
    prompt: promptFromStdin ? '' : (prompt as string),
    cwd,
    providerId,
    model,
    approvalPolicy,
    // An explicit --on-approval wins regardless of flag order; otherwise the
    // policy picks: full-auto keeps auto-approving, the gating policies deny.
    onApproval: onApproval ?? (approvalPolicy === 'full-auto' ? 'allow' : 'deny'),
    allowShellNetwork,
    ...(allowUnconfinedShell ? { allowUnconfinedShell } : {}),
    json,
    continueSession,
    resumeId,
    ...(promptFromStdin ? { promptFromStdin } : {}),
    ...sessionFlagFields(session),
    ...(maxTurns !== undefined ? { maxTurns } : {}),
    ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
    ...(verifyCommand !== undefined ? { verifyCommand } : {}),
    ...(noMemory ? { noMemory } : {}),
    ...(inputFormat !== undefined ? { inputFormat } : {}),
    ...(outputSchema !== undefined ? { outputSchema } : {}),
    ...(usageError !== undefined ? { usageError } : {})
  }
}

/** Runtime guard: true when `v` is a known `--input-format`. */
export function isHeadlessInputFormat(v: unknown): v is HeadlessInputFormat {
  return typeof v === 'string' && (HEADLESS_INPUT_FORMATS as readonly string[]).includes(v)
}

/** A flag value as it appears in an error message. */
function quoted(value: string | undefined): string {
  return value === undefined ? 'nothing' : JSON.stringify(value)
}

/** The run-level setting overrides a headless invocation's flags ask for. */
export function headlessOverrides(opts: HeadlessOptions): RunSettingsOverrides | undefined {
  const o: RunSettingsOverrides = {
    ...(opts.effort !== undefined ? { reasoningEffort: opts.effort } : {}),
    ...(opts.maxTurns !== undefined ? { maxIterations: opts.maxTurns } : {}),
    ...(opts.maxCostUsd !== undefined ? { maxCostUsd: opts.maxCostUsd } : {}),
    ...(opts.verifyCommand !== undefined ? { verifyCommand: opts.verifyCommand } : {}),
    ...(opts.noMemory ? { memoryEnabled: false } : {})
  }
  return Object.keys(o).length ? o : undefined
}

/**
 * The provider+model to run, or an error. `recoverable` marks the errors that an
 * interactive session can fix by setting up a provider (a missing key, or nothing
 * configured yet) — the TUI opens its `/login` wizard for those instead of exiting.
 * An explicit bad flag (unknown `--provider`, a provider with no model) is NOT
 * recoverable: it's a usage error to report, not a setup step.
 */
export type ResolvedModel =
  | { providerId: string; model: string }
  | { error: string; recoverable: boolean }

/**
 * Resolve the provider + model to use for a headless run from flags and settings.
 * `resumed` is the model a resumed chat last ran on: with no --provider/--model it
 * wins over the saved selection, as long as its provider is still set up.
 */
export function resolveHeadlessModel(
  settings: AppSettings,
  opts: Pick<HeadlessOptions, 'providerId' | 'model'>,
  resumed?: { providerId?: string; model?: string }
): ResolvedModel {
  const pick = (p: ProviderConfig): string => opts.model ?? pickDefaultModel(p) ?? ''
  // Preflight: a provider that needs a key but has none would otherwise start the
  // run and fail deep in the provider adapter with a raw error (e.g. `invalid
  // x-api-key`). Surface an actionable message up front instead. The auto-select
  // path below already skips keyless providers, so this only guards the two paths
  // where the provider is chosen explicitly (--provider or a saved selection).
  const keyError = (p: ProviderConfig | undefined): string | null =>
    p && p.requiresKey && !p.hasKey ? missingKeyHint(p.id) : null

  if (opts.providerId) {
    const p = settings.providers.find((pr) => pr.id === opts.providerId)
    if (!p) return { error: `Unknown provider: ${opts.providerId}`, recoverable: false }
    const model = pick(p)
    if (!model) return { error: `No model for provider "${opts.providerId}". Pass --model.`, recoverable: false }
    const noKey = keyError(p)
    if (noKey) return { error: noKey, recoverable: true }
    return { providerId: p.id, model }
  }

  if (!opts.model && resumed?.providerId && resumed.model) {
    const p = settings.providers.find((pr) => pr.id === resumed.providerId)
    if (p) {
      const noKey = keyError(p)
      if (noKey) return { error: noKey, recoverable: true }
      return { providerId: p.id, model: resumed.model }
    }
  }

  if (settings.selected) {
    const p = settings.providers.find((pr) => pr.id === settings.selected!.providerId)
    const noKey = keyError(p)
    if (noKey) return { error: noKey, recoverable: true }
    return { providerId: settings.selected.providerId, model: opts.model ?? settings.selected.model }
  }

  const ready = settings.providers.find((p) => (!p.requiresKey || p.hasKey) && p.models.length > 0)
  if (ready) return { providerId: ready.id, model: pick(ready) }

  // Host-neutral: this path is shared by the desktop app's headless mode and the
  // standalone CLI, so it can't point at "the app". Both honor --provider/--model,
  // and both need a provider with a usable API key first. Recoverable: the TUI can
  // open /login here; headless just prints it.
  return {
    error:
      'No model configured. Pass --provider and --model, or set up a provider with an API key first.',
    recoverable: true
  }
}

export interface HeadlessDeps {
  getSettings: () => AppSettings
  startRun: (
    req: AgentRunRequest,
    send: (e: AgentEvent) => void,
    onMessages?: (messages: ChatMessage[]) => void
  ) => Promise<void>
  resolveApproval: (
    runId: string,
    callId: string,
    decision: ToolApprovalDecision,
    note?: string
  ) => void
  resolveQuestion: (runId: string, callId: string, answer: string) => void
  resolvePlan: (runId: string, callId: string, decision: PlanDecision) => void
  resolveElicitation: (runId: string, elicitId: string, result: ElicitationResult) => void
  out: (s: string) => void
  err: (s: string) => void
  newId?: () => string
  /** Read all of stdin, for a prompt passed as `-p -` or piped in. */
  readStdin?: () => Promise<string>
  /**
   * The lines of stdin as they arrive, for `--input-format stream-json`. Each turn
   * starts after the previous one finishes, so a driver can write the next line
   * whenever it likes; the iterator ending (EOF) ends the session.
   */
  readStdinLines?: () => AsyncIterable<string>
  /** Read a file named by a flag (`--output-schema`, `--mcp-config`, `--append-system-prompt @file`). */
  readFile?: (path: string) => Promise<string>
  /** The running Houston version, for the `--json` init line. */
  version?: string
  /**
   * The host's shell sandbox, for the unconfined-shell warning and the `--json` init
   * line. Absent (tests, embedders): neither is shown.
   */
  sandboxStatus?: () => SandboxStatus | Promise<SandboxStatus>
  /** Milliseconds clock for the result's `durationMs`; injected so tests are exact. */
  now?: () => number
  /** Stop a live run (abort it, kill its commands); it then ends on `done: aborted`. */
  cancelRun?: (runId: string) => void
  /**
   * Subscribe to the process's termination signals (Ctrl-C, a CI timeout, a closed
   * terminal); returns the unsubscribe. On one, the live run is cancelled, its result
   * line is written, and runHeadless returns HEADLESS_SIGNAL_EXIT for the signal.
   */
  onSignal?: (handler: (signal: HeadlessSignal) => void) => () => void
  /**
   * Session persistence (shared with the TUI/GUI). When present, a headless run is
   * saved as a conversation — so `--continue`/`--resume` can pick it up later and
   * an interactive `-i` session can take over where a script left off. Absent →
   * the run is ephemeral, exactly as before.
   */
  session?: {
    /** Load the target conversation: by `id`, else the most recent for `workspace`. */
    /** The chat's messages, plus the model and reasoning effort it keeps, when it has them. */
    load: (opts: {
      workspace: string
      id?: string
    }) =>
      | ({ id: string; messages: ChatMessage[] } & Pick<ConversationSettingsPatch, 'providerId' | 'model' | 'reasoningEffort'>)
      | null
    create: (input: {
      workspace: string
      providerId: string
      model: string
      reasoningEffort?: ReasoningEffort
    }) => { id: string }
    setMessages: (id: string, messages: ChatMessage[]) => void
    /**
     * Rewrite a resumed conversation's stored model and reasoning effort to the ones
     * this run used, so usage attribution and a later GUI re-open or `/resume` track
     * what actually ran. Never the approval policy: a headless run's policy comes
     * from its flags (default plan) and says nothing about how the chat is used
     * interactively. The fresh-create path stores its settings via `create`.
     */
    setSettings: (id: string, patch: Pick<ConversationSettingsPatch, 'providerId' | 'model' | 'reasoningEffort'>) => void
    /** Give the conversation the `--name` title (marked as chosen, so it is never auto-titled). */
    rename?: (id: string, title: string) => void
  }
}

/** What runHeadless reads and checks from the flags that name files or JSON, before anything runs. */
interface ResolvedInputs extends SessionInputs {
  outputSchema?: Record<string, unknown>
}

/**
 * Read and validate the flag values that hold JSON or name files. Returns the
 * values, or the usage error for the first bad one, so a schema typo or a missing
 * file stops the run before any model call.
 */
export async function resolveHeadlessInputs(
  opts: HeadlessOptions,
  readFile: (path: string) => Promise<string>
): Promise<ResolvedInputs | { error: string }> {
  const out: ResolvedInputs = {}

  if (opts.outputSchema !== undefined) {
    const inline = opts.outputSchema.startsWith('{')
    const text = inline ? opts.outputSchema : await readSessionFile(opts.outputSchema, '--output-schema', readFile)
    if (typeof text !== 'string') return text
    let schema: unknown
    try {
      schema = JSON.parse(text)
    } catch (e) {
      return { error: `--output-schema: ${inline ? 'the schema' : opts.outputSchema} is not valid JSON (${(e as Error).message})` }
    }
    const problems = typeof schema === 'object' && schema !== null && !Array.isArray(schema)
      ? schemaProblems(schema)
      : ['the schema must be a JSON object']
    if (problems.length) return { error: `--output-schema: ${problems.join('; ')}` }
    out.outputSchema = schema as Record<string, unknown>
  }

  // The flags the interactive session shares: system prompt text, MCP servers,
  // tool scope.
  const session = await resolveSessionInputs(opts, { readFile })
  if ('error' in session) return session
  return { ...out, ...session }
}

/**
 * The JSON value in a final answer: the whole text, else the body of a fenced code
 * block, else the span from the first `{` or `[` to the matching last bracket.
 * Undefined when none of those parses.
 */
export function extractJsonAnswer(text: string): { value: unknown } | undefined {
  const tryParse = (s: string): { value: unknown } | undefined => {
    try {
      return { value: JSON.parse(s) }
    } catch {
      return undefined
    }
  }
  const t = text.trim()
  if (!t) return undefined
  const whole = tryParse(t)
  if (whole) return whole
  const fence = /```[a-zA-Z]*\s*\n([\s\S]*?)\n?```/.exec(t)
  if (fence) {
    const inFence = tryParse(fence[1].trim())
    if (inFence) return inFence
  }
  for (const [open, close] of [
    ['{', '}'],
    ['[', ']']
  ]) {
    const a = t.indexOf(open)
    const b = t.lastIndexOf(close)
    if (a >= 0 && b > a) {
      const span = tryParse(t.slice(a, b + 1))
      if (span) return span
    }
  }
  return undefined
}

/** Check a final answer against the `--output-schema`: the parsed value, or why it failed. */
export function checkStructuredAnswer(
  schema: Record<string, unknown>,
  finalText: string
): { ok: true; value: unknown } | { ok: false; errors: string[] } {
  const parsed = extractJsonAnswer(finalText)
  if (!parsed) {
    return { ok: false, errors: [finalText.trim() ? 'the final answer is not JSON' : 'there was no final answer'] }
  }
  const errors = validateJson(schema as JsonSchema, parsed.value)
  if (errors.length) return { ok: false, errors: formatSchemaErrors(errors).split('\n') }
  return { ok: true, value: parsed.value }
}

/** The note that asks for a corrected answer after one failed the `--output-schema`. */
function schemaCorrectionNote(errors: string[]): ChatMessage {
  return systemNoteMessage(
    `Your final answer does not match the required output schema:\n${errors.map((e) => `- ${e}`).join('\n')}\n` +
      'Reply now with only the corrected JSON value that matches the schema: no prose, no code fence, and no tool calls.'
  )
}

/**
 * The stderr warning for a headless run on a host whose OS sandbox can't confine shell
 * commands, or null when there is nothing to say: a read-only (plan) run runs no
 * shell. Every shell command is then a gated call. With `--on-approval allow` they are
 * refused unless `--allow-unconfined-shell` opts in, and then each runs with the
 * user's full access; with `deny`/`fail` they are refused. Exported for tests.
 */
export function unconfinedShellWarning(
  sandbox: SandboxStatus,
  opts: Pick<HeadlessOptions, 'approvalPolicy' | 'onApproval' | 'allowUnconfinedShell'>
): string | null {
  if (sandbox.enforced || opts.approvalPolicy === 'plan') return null
  const why = sandbox.reason ? `${sandbox.reason.summary}.` : `No OS sandbox is available on this host (${sandbox.backend}).`
  const fix = sandbox.reason ? `\nwarning: to fix it, ${sandbox.reason.fix}.` : ''
  if (opts.onApproval !== 'allow') {
    return `· no OS sandbox on this host, so shell commands are refused (--on-approval ${opts.onApproval}). ${why}\n`
  }
  if (!opts.allowUnconfinedShell) {
    return (
      'warning: no OS sandbox on this host, so shell commands will be refused.\n' +
      `warning: ${why}${fix}\n` +
      'warning: pass --allow-unconfined-shell to run them anyway, with your full user access.\n'
    )
  }
  return (
    'warning: SHELL COMMANDS WILL RUN UNCONFINED, with your full user access (no sandbox; --allow-unconfined-shell).\n' +
    `warning: ${why}${fix}\n` +
    'warning: every command the model writes is auto-approved; stop now (Ctrl-C) if that is not what you want.\n'
  )
}

/** A user turn of the headless client: text the caller wrote (`-p`, stdin, or a stream-json line). */
const userTurn = (content: string): ChatMessage => ({ role: 'user', content })

/**
 * Parse one `--input-format stream-json` line into the prompt it carries. A line is
 * `{"type":"user","content":"<prompt>"}`; anything else is an input error.
 */
export function parseStreamJsonLine(line: string): { prompt: string } | { error: string } {
  let v: unknown
  try {
    v = JSON.parse(line)
  } catch {
    return { error: 'not valid JSON' }
  }
  const o = v as { type?: unknown; content?: unknown } | null
  if (typeof o !== 'object' || o === null || Array.isArray(o) || o.type !== 'user') {
    return { error: 'expected {"type":"user","content":"..."}' }
  }
  if (typeof o.content !== 'string' || !o.content.trim()) return { error: '"content" must be a non-empty string' }
  return { prompt: o.content }
}

/** How one turn (one startRun) ended, folded from its events. */
interface TurnTally {
  errored: boolean
  approvalDenied: boolean
  /** The outcome of the last end-of-run verification check, when one ran. */
  verified?: boolean
  limitReason?: HeadlessResult['limitReason']
  stopReason: StopReason | null
  inTok: number
  outTok: number
  cost: number
  costUnknown?: boolean
  turns: number
  finalText: string
  receipt?: TurnReceipt
}

const emptyTally = (): TurnTally => ({
  errored: false,
  approvalDenied: false,
  stopReason: null,
  inTok: 0,
  outTok: 0,
  cost: 0,
  turns: 0,
  finalText: ''
})

/** A run that ended with `t`, before any output-schema check. */
function tallyStatus(t: TurnTally): HeadlessStatus {
  // A failure outranks a budget stop: a run that also hit an error or a refused
  // approval didn't merely run out of room. A failed verification only qualifies a
  // run that otherwise finished: the agent stopped, but the check it was held to (the
  // last one, after its fix-up passes ran out) still fails.
  return t.errored
    ? 'error'
    : t.approvalDenied
      ? 'approval_denied'
      : t.limitReason === 'stalled'
        ? 'stalled'
        : t.limitReason
          ? 'limit'
          : t.verified === false
            ? 'verify_failed'
            : 'success'
}

/**
 * Run a headless session and return an exit code (see HEADLESS_EXIT): one prompt,
 * or with `--input-format stream-json` one turn per stdin line until EOF. In
 * `--json` mode the first line is a `system`/`init` line (see HeadlessInit), every
 * agent event follows as a JSON line, and each turn ends with a `result` line (see
 * HeadlessResult); otherwise assistant text streams to stdout and tool activity to
 * stderr. Approval prompts (from the gating policies, and from the always-prompt
 * cases every policy has: network/MCP first use, unconfined or workspace-escaping
 * shell) are resolved per `opts.onApproval` since there's no human to ask: denied
 * by default, approved under full-auto or an explicit `--on-approval allow`.
 */
export async function runHeadless(inputOpts: HeadlessOptions, deps: HeadlessDeps): Promise<number> {
  let markStopped!: () => void
  const stop: StopState = { stopped: new Promise<void>((r) => (markStopped = r)) }
  const unsubscribe = deps.onSignal?.((signal) => {
    // Once is enough: a repeat signal is the host's cue to force the exit.
    if (stop.signal) return
    stop.signal = signal
    deps.err(`· interrupted (${signal}), stopping the run\n`)
    if (stop.runId) deps.cancelRun?.(stop.runId)
    markStopped()
  })
  try {
    const code = await runHeadlessSession(inputOpts, deps, stop)
    return stop.signal ? HEADLESS_SIGNAL_EXIT[stop.signal] : code
  } finally {
    unsubscribe?.()
  }
}

/** What a termination signal has to reach: the signal itself, and the live run to cancel. */
interface StopState {
  signal?: HeadlessSignal
  runId?: string
  /** Settles on the signal, so a wait for the next stdin turn ends with it. */
  stopped: Promise<void>
}

async function runHeadlessSession(inputOpts: HeadlessOptions, deps: HeadlessDeps, stop: StopState): Promise<number> {
  // A bad flag value stops here, before any model call, so a typo in a budget
  // can't run with no budget at all.
  if (inputOpts.usageError) {
    deps.err(`${inputOpts.usageError}\n`)
    return HEADLESS_EXIT.usage
  }
  const inputs = await resolveHeadlessInputs(inputOpts, deps.readFile ?? readFlagFile)
  if ('error' in inputs) {
    deps.err(`${inputs.error}\n`)
    return HEADLESS_EXIT.usage
  }
  const streamInput = inputOpts.inputFormat === 'stream-json'
  if (streamInput && !deps.readStdinLines) {
    deps.err('--input-format stream-json is not available here: this host has no stdin reader.\n')
    return HEADLESS_EXIT.usage
  }

  let opts = inputOpts
  // A signal while the prompt is still being read ends the wait: stdin may never close.
  let interruptedReading = false
  if (opts.promptFromStdin) {
    const read = deps.readStdin ? await Promise.race([deps.readStdin(), stop.stopped.then(() => null)]) : ''
    interruptedReading = read === null
    const text = (read ?? '').trim()
    if (!text && !interruptedReading) {
      deps.err('No prompt: stdin was empty. Pass -p "<prompt>", or pipe the prompt in.\n')
      return HEADLESS_EXIT.usage
    }
    opts = { ...opts, prompt: text }
  }

  const now = deps.now ?? Date.now
  const settings = deps.getSettings()
  // Best-effort: a status read that fails leaves the warning and the init field off.
  let sandbox: SandboxStatus | undefined
  try {
    sandbox = deps.sandboxStatus ? await deps.sandboxStatus() : undefined
  } catch {
    sandbox = undefined
  }

  // --json: the init line goes first, once. It waits for the run's `run_info` (the
  // tools the loop actually assembled) or, failing that, for the first other line,
  // so the session line and any early error still come after it.
  let initSent = false
  let conversationId: string | undefined
  let resolvedModel: { providerId: string; model: string } | null = null
  const sendInit = (tools?: string[]): void => {
    if (!opts.json || initSent) return
    initSent = true
    const init: HeadlessInit = {
      type: 'system',
      subtype: 'init',
      schemaVersion: HEADLESS_SCHEMA_VERSION,
      houstonVersion: deps.version ?? 'dev',
      cwd: opts.cwd,
      providerId: resolvedModel?.providerId ?? null,
      model: resolvedModel?.model ?? null,
      approvalPolicy: opts.approvalPolicy,
      onApproval: opts.onApproval,
      inputFormat: streamInput ? 'stream-json' : 'text',
      ...(conversationId ? { conversationId } : {}),
      ...(tools ? { tools } : {}),
      ...(opts.allowedTools ? { allowedTools: opts.allowedTools.map(scopeEntryText) } : {}),
      ...(opts.disallowedTools ? { disallowedTools: opts.disallowedTools.map(scopeEntryText) } : {}),
      ...(inputs.mcpServers ? { mcpServers: inputs.mcpServers.map((s) => `run-${s.id}`) } : {}),
      outputSchema: inputs.outputSchema !== undefined,
      ...(opts.createdWorktree ? { worktree: opts.createdWorktree } : {}),
      ...(sandbox ? { sandbox } : {}),
      ...(opts.allowUnconfinedShell ? { allowUnconfinedShell: true } : {})
    }
    deps.out(`${JSON.stringify(init)}\n`)
    // Surface the conversation id so a script can capture it and later `--resume`
    // this exact session: the only place it's observable (--continue is
    // recency-based, and no agent event carries the persistent id).
    if (conversationId) deps.out(`${JSON.stringify({ type: 'session', conversationId })}\n`)
  }

  // The `--json` summary line, one per turn. Written for every run past flag
  // validation, a failed preflight included, so a harness can always read it.
  const writeResult = (r: Omit<HeadlessResult, 'type' | 'schemaVersion'>): void => {
    if (!opts.json) return
    sendInit()
    deps.out(
      `${JSON.stringify({ type: 'result', schemaVersion: HEADLESS_SCHEMA_VERSION, ...r } satisfies HeadlessResult)}\n`
    )
  }
  const writeEarlyResult = (status: HeadlessStatus, error: string): void =>
    writeResult({
      status,
      stopReason: null,
      turns: 0,
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      durationMs: 0,
      finalText: '',
      error
    })

  if (interruptedReading) {
    writeEarlyResult('aborted', `interrupted by ${stop.signal}`)
    return HEADLESS_EXIT.failed
  }

  // --continue / --resume: load the prior conversation first, so a run with no
  // --provider/--model/--effort continues on the chat's own model and effort. Its
  // approval policy is deliberately NOT taken: an unattended run's policy comes from
  // its flags only (default plan), so a chat saved in full-auto can't loosen it.
  const wantsPrior = !!deps.session && (opts.continueSession || opts.resumeId !== undefined)
  const prior = wantsPrior ? deps.session!.load({ workspace: opts.cwd, id: opts.resumeId }) : null
  const priorEffort = isReasoningEffort(prior?.reasoningEffort) ? prior.reasoningEffort : undefined
  // The effort this run uses as the chat's own; --effort still overrides it per run.
  const chatEffort = opts.effort ?? priorEffort

  const resolved = resolveHeadlessModel(settings, opts, prior ?? undefined)
  if ('error' in resolved) {
    deps.err(`${resolved.error}\n`)
    writeEarlyResult('error', resolved.error)
    return HEADLESS_EXIT.failed
  }
  resolvedModel = resolved

  // Session continuity: with --continue / --resume, seed the prior conversation's
  // messages so the run picks up where a previous run (or a TUI session) left off;
  // otherwise start a fresh conversation. Persisted (when a store is wired) so the
  // next --continue — or an interactive `-i` /resume — can take over from here.
  let history: ChatMessage[] = []
  if (deps.session) {
    if (wantsPrior && !prior) {
      deps.err('· no prior session to resume; starting a fresh one\n')
    }
    if (prior) {
      conversationId = prior.id
      history = [...prior.messages]
      // This run can execute under a different model or effort than the chat last
      // used (a --provider/--model/--effort flag). Rewrite the stored settings so
      // usage attribution and a later GUI re-open track what actually ran.
      // Best-effort: a store failure must not crash the run (the create path needs
      // no such rewrite — `create` stored them already).
      try {
        deps.session.setSettings(prior.id, {
          providerId: resolved.providerId,
          model: resolved.model,
          ...(chatEffort ? { reasoningEffort: chatEffort } : {})
        })
      } catch {
        // ignore — persistence is best-effort
      }
    } else {
      conversationId = deps.session.create({
        workspace: opts.cwd,
        providerId: resolved.providerId,
        model: resolved.model,
        ...(opts.effort ? { reasoningEffort: opts.effort } : {})
      }).id
    }
  }

  // --name: the chat's title, chosen by the caller, so it is never auto-titled over.
  if (conversationId && opts.title && deps.session?.rename) {
    try {
      deps.session.rename(conversationId, opts.title)
    } catch {
      // ignore: persistence is best-effort
    }
  }

  // Text mode gets the session id as a stderr marker, keeping stdout clean.
  if (conversationId && !opts.json) deps.err(`· session ${conversationId}\n`)

  // Verify-gate warning: the end-of-run verification command only runs after the
  // model modifies files, which a read-only ('plan') run never does — so a
  // verifyOnStop-enabled profile (or a --verify flag) silently gets no verification
  // headless. Surface that once up front rather than letting it look like a broken
  // setting. Only a policy that can actually edit ('auto-edit'/'full-auto') will
  // exercise the gate.
  if (opts.approvalPolicy === 'plan') {
    if (opts.verifyCommand !== undefined) {
      deps.err(
        'warning: --verify has no effect in a read-only (plan mode) run; ' +
          'pass --full-auto so the agent can edit and the check can run.\n'
      )
    } else if (settings.verifyOnStop === true) {
      deps.err(
        'warning: verifyOnStop is enabled but this headless run is read-only (plan mode); ' +
          'pass --full-auto to run end-of-run verification.\n'
      )
    }
  }

  // Trusted folders: a headless run never prompts, so an undecided (or drifted)
  // folder's elevating project config (allow rules / hooks / MCP servers / command
  // allowed-tools / plugins) is simply left off — the loop enforces that; this just
  // says so once. Trust the
  // folder from the desktop app or an interactive `houston -i` session.
  try {
    const projectCfg = await loadProjectConfig(opts.cwd)
    if (projectCfg.elevatedHash) {
      let path = opts.cwd
      try {
        path = realpathSync(opts.cwd)
      } catch {
        // keep the raw path — the loop normalizes identically
      }
      const state = folderTrustState(settings.trustedFolders, path, projectCfg.elevatedHash)
      if (state !== 'trusted' && !opts.json) {
        deps.err(
          "· ignoring this project's allow rules / hooks / MCP servers / command allowed-tools / plugins (folder not trusted; decide in the desktop app or houston -i)\n"
        )
      }
    }
  } catch {
    // Advisory only — never block a headless run on the trust note.
  }

  // No OS sandbox and gated calls auto-approved: every shell command the model writes
  // runs with the user's full access. Said on stderr in every output mode (stdout
  // stays the answer or the JSON stream), and in the `--json` init line.
  if (sandbox && !sandbox.enforced) {
    const warning = unconfinedShellWarning(sandbox, opts)
    // The refusal note is a progress line like the others, so --json keeps it off.
    if (warning && (opts.onApproval === 'allow' || !opts.json)) deps.err(warning)
  }

  const overrides = headlessOverrides(opts)
  // Plan mode runs no shell, so the grant would be moot there.
  if (opts.allowShellNetwork && opts.approvalPolicy !== 'plan' && !opts.json) {
    deps.err('· shell commands may reach the network this run (--allow-shell-network)\n')
  }
  if (inputs.toolScope && !opts.json) {
    const parts = [
      ...(opts.allowedTools ? [`allowed: ${opts.allowedTools.map(scopeEntryText).join(', ')}`] : []),
      ...(opts.disallowedTools ? [`disallowed: ${opts.disallowedTools.map(scopeEntryText).join(', ')}`] : [])
    ]
    deps.err(`· tools scoped for this run (${parts.join('; ')})\n`)
  }
  if (opts.addDirs?.length && !opts.json) {
    deps.err(`· extra directories for this run: ${opts.addDirs.map(stripControlChars).join(', ')}\n`)
  }

  // Say once that approved shell commands run offline, the first time a prompt says so.
  let notedOffline = false
  // Review findings print once per status change (see createFindingPrinter).
  const printFinding = createFindingPrinter()
  const subagentLines = new SubagentTermLines()

  /**
   * Run the agent once over `messages` and fold its events into a tally. `stepCap`
   * caps this run's steps below the flags' own (the output-schema correction).
   */
  const runOnce = async (messages: ChatMessage[], stepCap?: number): Promise<TurnTally> => {
    const t = emptyTally()
    // Interrupted before this run began: it never starts, and ends as an aborted one.
    if (stop.signal) return { ...t, errored: true, stopReason: 'aborted' }
    const runOverrides = stepCap !== undefined ? { ...(overrides ?? {}), maxIterations: stepCap } : overrides
    const req: AgentRunRequest = {
      runId: (deps.newId ?? randomUUID)(),
      ...(conversationId ? { conversationId } : {}),
      workspace: opts.cwd,
      providerId: resolved.providerId,
      model: resolved.model,
      approvalPolicy: opts.approvalPolicy,
      // The resumed chat's own effort; an --effort flag (in the overrides) still wins.
      ...(priorEffort ? { reasoningEffort: priorEffort } : {}),
      messages,
      // No one can answer ask_user here, so the loop doesn't offer it.
      unattended: true,
      ...(opts.allowShellNetwork ? { allowShellNetwork: true } : {}),
      ...(opts.addDirs?.length ? { addDirs: opts.addDirs } : {}),
      ...(runOverrides ? { overrides: runOverrides } : {}),
      ...(inputs.toolScope ? { toolScope: inputs.toolScope } : {}),
      ...(inputs.appendSystemPrompt !== undefined ? { appendSystemPrompt: inputs.appendSystemPrompt } : {}),
      ...(inputs.outputSchema !== undefined ? { outputSchema: inputs.outputSchema } : {}),
      ...(inputs.mcpServers ? { extraMcpServers: inputs.mcpServers } : {}),
      ...(opts.json ? { announceTools: true } : {})
    }

    // Text mode holds each model round's text until the round ends. stdout is the
    // answer a script captures, and bytes written there can't be taken back, so a round
    // that drops mid-stream and is redone (`turn_discarded`) would otherwise leave its
    // partial copy ahead of the full one. While a round streams only its text and
    // reasoning arrive, so any other event means the round is over and its text stays.
    let roundText = ''
    const releaseRound = (): void => {
      if (roundText) deps.out(roundText)
      roundText = ''
    }
    const send = (e: AgentEvent): void => {
      if (opts.json) {
        // The run's toolset feeds the init line rather than a line of its own.
        if (e.type === 'run_info') sendInit(e.tools)
        else {
          sendInit()
          deps.out(`${JSON.stringify(e)}\n`)
        }
      } else if (e.type === 'turn_discarded') {
        roundText = ''
      } else if (e.type !== 'text' && e.type !== 'reasoning') {
        releaseRound()
      }
      switch (e.type) {
        case 'text':
          t.finalText += e.delta
          if (!opts.json) roundText += e.delta
          break
        case 'turn_discarded':
          // The dropped round's text is the tail of the closing answer too (nothing but
          // its own deltas arrived since it began), so the result line loses it as well.
          t.finalText = t.finalText.slice(0, Math.max(0, t.finalText.length - e.textChars))
          // Text mode dropped the round's held text above; --json consumers got the
          // event itself and retract `textChars` from what they accumulated.
          if (!opts.json) deps.err('· discarded a reply cut off mid-stream; redoing it\n')
          break
        case 'tool_start':
          t.finalText = ''
          if (!opts.json) deps.err(`· ${terminalText(e.name, { lines: false })}\n`)
          break
        case 'tool_result':
          // Surface failures (successes are noise) so a script tailing stderr sees a
          // tool error instead of silence — mirrors the TUI's ✗ marker.
          if (!opts.json && !e.ok) deps.err(`· ${terminalText(e.name, { lines: false })} failed\n`)
          break
        case 'retry':
          if (!opts.json)
            deps.err(`· ${terminalText(retryNoticeText(e))}\n`)
          break
        case 'model_fallback':
          if (!opts.json) deps.err(`· ${terminalText(modelFallbackText(e))}\n`)
          break
        case 'usage':
          t.inTok += e.inputTokens
          t.outTok += e.outputTokens
          t.cost += e.cost
          if (e.costUnknown) t.costUnknown = true
          // One usage event per model round of the agent itself. A subagent's or a
          // review's rounds arrive rolled up as one event with inputTokens 0 (kept off
          // the context meter), so they add cost but not turns.
          if (e.inputTokens > 0) t.turns++
          break
        case 'tool_approval':
          // The full-auto shell-network consent gates only the sandbox's network, not the
          // command (it runs either way), so it's not a permission wall — resolve it per
          // --on-approval without ever flipping the failure flag. 'allow' lets shell reach
          // the network this run; otherwise shell runs offline.
          // The egress-host question is raised only in an attended run, so a headless
          // one never sees it; if one arrives, keep the host blocked, as the run's
          // own policy would.
          if (e.egressHost) {
            deps.resolveApproval(e.runId, e.callId, 'deny')
            break
          }
          if (e.shellNetwork) {
            const grant = opts.onApproval === 'allow'
            if (!opts.json) {
              deps.err(
                grant
                  ? '· allowing shell network access for this run\n'
                  : '· shell commands will run offline (pass --allow-shell-network to permit network)\n'
              )
            }
            deps.resolveApproval(e.runId, e.callId, grant ? 'allow' : 'deny')
            break
          }
          // No human to answer the prompt: resolve per --on-approval. 'allow'
          // approves the call; 'deny'/'fail' refuse it, so the policy's gates hold
          // in unattended runs instead of being rubber-stamped ('fail' also flips
          // the exit code so a script can tell the run hit a permission wall).
          // A shell command with no OS sandbox to confine it runs with the user's full
          // access, so 'allow' alone never approves it: that takes --allow-unconfined-shell.
          if (opts.onApproval === 'allow' && e.sandboxed === false && !opts.allowUnconfinedShell) {
            if (!opts.json) {
              deps.err(
                `· refusing ${terminalText(e.name, { lines: false })}: no OS sandbox to confine it (pass --allow-unconfined-shell to run it unconfined)\n`
              )
            }
            deps.resolveApproval(e.runId, e.callId, 'deny')
            break
          }
          if (opts.onApproval === 'allow') {
            if (!opts.json) deps.err(`· auto-approving ${terminalText(e.name, { lines: false })}\n`)
            // 'allow' is plain "Allow", which runs shell offline until the run has the
            // shell-network grant, and only --allow-shell-network gives that here.
            if (e.shellOffline && !notedOffline && !opts.json) {
              notedOffline = true
              deps.err('· shell commands run without network (pass --allow-shell-network to permit it)\n')
            }
            deps.resolveApproval(e.runId, e.callId, 'allow')
          } else {
            if (!opts.json) {
              // Say why when it is a check that holds in every mode, so a script's author
              // sees that full auto alone won't clear it.
              const why = approvalAskReasonShort(e)
              deps.err(
                `· denying ${terminalText(e.name, { lines: false })}${why ? ` (it ${why})` : ''} (no interactive user; pass --on-approval allow to permit gated calls)\n`
              )
            }
            if (opts.onApproval === 'fail') t.approvalDenied = true
            deps.resolveApproval(e.runId, e.callId, 'deny')
          }
          break
        case 'tool_question':
          // A headless run is unattended, so the loop doesn't offer `ask_user` at all.
          // This is the backstop for a model that calls it anyway: auto-answer so the
          // call can't hang the run forever, with a clear signal to proceed on its own
          // rather than a silent empty string.
          if (!opts.json) deps.err('· no interactive user (headless): auto-answering ask_user\n')
          deps.resolveQuestion(
            e.runId,
            e.callId,
            '[No interactive user is available in headless mode. Proceed using your best judgment.]'
          )
          break
        case 'limit':
          // The loop ended by hitting a budget/guard rather than a natural stop.
          // Surface every reason so a script can see WHY the run stopped short. A
          // 'stalled' termination is a failure (the agent gave up looping); a budget
          // stop (max-steps/max-output) gets its own exit code, so a harness can tell
          // "ran out of room" from both a finished task and a crash.
          t.limitReason = e.reason
          if (!opts.json) {
            const why =
              e.reason === 'stalled'
                ? 'stopped: the agent stalled (no forward progress)'
                : e.reason === 'max-output'
                  ? 'stopped: the model hit its output limit'
                  : e.reason === 'max-cost'
                    ? 'stopped: reached the cost limit (--max-cost)'
                    : 'stopped: reached the maximum number of steps'
            deps.err(`· ${why}\n`)
          }
          break
        case 'receipt':
          t.receipt = e.receipt
          // Meta output like a notice: stderr, so stdout stays the model's answer. The
          // labels are model-written commands, so control characters are kept off the terminal.
          if (!opts.json) {
            for (const line of formatReceiptLines(e.receipt)) deps.err(`· ${stripControlChars(line)}\n`)
          }
          break
        case 'reply_sent_back':
          // The loop sent the reply back for another round, so it is no longer the
          // run's answer: the result line keeps only what comes after. Text mode
          // already printed it, so a blank line keeps the next reply apart from it.
          if (!opts.json && t.finalText) deps.out('\n\n')
          t.finalText = ''
          break
        case 'verification':
          // The end-of-run verification command ran; report pass/fail. A failing
          // pass is fed back for self-correction inside the loop (it doesn't end the
          // run here), so this is informational — the final exit code follows 'done'.
          // A failure sends the agent back to work, so the answer before it is no
          // longer its last word; a pass follows the final answer and keeps it.
          if (!e.passed) t.finalText = ''
          // The last check decides the run's status: a later pass clears an earlier failure.
          t.verified = e.passed
          if (!opts.json) deps.err(`· ${verificationNoticeText(e.passed)}\n`)
          break
        case 'error':
          t.errored = true
          deps.err(`Error: ${terminalText(e.message)}\n`)
          break
        case 'done':
          if (!opts.json) {
            deps.out('\n')
            if (t.inTok || t.outTok || t.cost) deps.err(`· ${t.inTok}+${t.outTok} tok · ${formatCost(t.cost, t.costUnknown)}\n`)
          }
          t.stopReason = e.stopReason
          if (e.stopReason === 'error' || e.stopReason === 'aborted') t.errored = true
          break
        case 'plan_ready':
          // No interactive reviewer in headless. Print the plan (the deliverable of a
          // plan-mode run) and reject so present_plan unblocks without editing anything,
          // matching the read-only intent of the default policy. Re-run with --full-auto
          // (which isn't Plan mode, so this is never reached) to actually make changes.
          if (!opts.json) {
            // The plan is the model's text: printed for a reader, so without its control characters.
            deps.out(`\n${terminalText(e.plan.title, { lines: false })}\n`)
            if (e.plan.body) deps.out(`${terminalText(e.plan.body)}\n`)
            if (e.plan.readiness) {
              for (const line of formatReadinessLines(e.plan.readiness)) deps.err(`· ${stripControlChars(line)}\n`)
            }
            deps.err('· no interactive reviewer (headless): plan not executed; use --full-auto to make changes\n')
          }
          deps.resolvePlan(e.runId, e.callId, { kind: 'reject' })
          break
        case 'compaction':
          if (!opts.json) deps.err(`· ${compactionNoticeText(e.summarized)}\n`)
          break
        case 'notice':
          // A user-addressed note (a hook's systemMessage, a budget extension). Meta output, so stderr —
          // stdout stays the model's answer; --json already emitted the raw event.
          if (!opts.json) deps.err(`· ${terminalText(e.message)}\n`)
          break
        case 'runtime_missing':
          // Meta output like a notice: stderr, so stdout stays the model's answer.
          if (!opts.json) deps.err(`${runtimeMissingLine(e)}\n`)
          break
        case 'subagent_start':
        case 'subagent_step':
        case 'subagent_end': {
          // A subagent's start, each finished step, and its end: what it is doing and
          // how far along it is. stderr, like the other tool activity; --json already
          // emitted the raw event.
          const line = opts.json ? null : subagentLines.line(e)
          if (line) deps.err(`·   ${'  '.repeat(line.depth - 1)}${terminalText(line.text, { lines: false })}\n`)
          break
        }
        case 'tool_progress':
          // Live progress from a long-running tool (a multi-dimension review) — without
          // it the run reads as a stall between tool_start and its result. stderr, like
          // the other tool activity.
          if (!opts.json && e.message.trim()) deps.err(`·   ${terminalText(e.message, { lines: false }).trim()}\n`)
          break
        case 'subagent':
          // A nested subagent row (e.g. one review dimension) starting/finishing.
          if (!opts.json) deps.err(`·   ${e.status === 'running' ? '▷' : e.status === 'done' ? '✓' : '✗'} ${terminalText(e.label, { lines: false })}\n`)
          break
        case 'review_finding': {
          // A review finding as it's raised, then its verdict. stderr, like the rows above.
          const line = opts.json ? null : printFinding(e.parentCallId, e.finding)
          if (line) deps.err(`·     ${terminalText(line, { lines: false })}\n`)
          break
        }
        case 'elicitation':
          // No interactive user in headless mode — decline, so the MCP server takes
          // its documented no-answer path instead of hanging the run. Deliberately
          // NOT governed by --on-approval: that flag approves Houston's own tool
          // calls; auto-accepting would send fabricated field values to an external
          // server as if the user typed them.
          if (!opts.json) {
            deps.err(`· declining input request from MCP server "${terminalText(e.serverId, { lines: false })}" (no interactive user in headless mode)\n`)
          }
          deps.resolveElicitation(e.runId, e.elicitId, { action: 'decline' })
          break
        // Internal/streaming events with no headless surface: the --json path above
        // already emits each verbatim, and the human output doesn't show them.
        // `steered` is here for the same reason — headless has no one at the keyboard
        // to steer a turn, so it can only arrive on a run adopted from elsewhere, and
        // `steers_returned` with it. `run_info` feeds the --json init line above.
        case 'reasoning':
        case 'turn_start':
        case 'steered':
        case 'steers_returned':
        case 'run_info':
        case 'question_answered':
          break
        default:
          assertNever(e, 'headless:unhandled agent event')
      }
    }

    let latest: ChatMessage[] | undefined
    // startRun registers the run before its first await, so a signal from here on
    // can cancel it.
    stop.runId = req.runId
    try {
      await deps.startRun(req, send, (m) => {
        latest = m
        if (deps.session && conversationId) deps.session.setMessages(conversationId, m)
      })
    } finally {
      stop.runId = undefined
    }
    // A run always ends on `done` or `error`, which releases the last round; this only
    // guarantees held text can't be lost if one never comes.
    if (!opts.json) releaseRound()
    // The conversation as the run left it, for the next turn. A host that never
    // reports messages gets the closing answer appended so the next turn has it.
    history = latest ?? [...messages, ...(t.finalText ? [{ role: 'assistant' as const, content: t.finalText }] : [])]
    return t
  }

  /**
   * One turn of the session: the user's prompt, then (with `--output-schema`) a
   * single corrective round when the answer doesn't match. Writes the turn's result
   * line and returns its exit code.
   */
  const runTurn = async (prompt: string): Promise<number> => {
    const startedAt = now()
    const t = await runOnce([...history, userTurn(prompt)])
    let status = tallyStatus(t)
    let check = inputs.outputSchema ? checkStructuredAnswer(inputs.outputSchema, t.finalText) : undefined
    // Bounded: one more model round with no tool budget to speak of, and only after a
    // run that otherwise finished. A run that failed or ran out of budget keeps that
    // status; its answer is still checked and reported.
    if (check && !check.ok && status === 'success') {
      if (!opts.json) deps.err('· the final answer does not match --output-schema; asking for a corrected one\n')
      const fix = await runOnce([...history, schemaCorrectionNote(check.errors)], 1)
      t.inTok += fix.inTok
      t.outTok += fix.outTok
      t.cost += fix.cost
      t.turns += fix.turns
      t.receipt = fix.receipt ?? t.receipt
      t.stopReason = fix.stopReason
      t.finalText = fix.finalText
      const fixStatus = tallyStatus(fix)
      check = checkStructuredAnswer(inputs.outputSchema!, fix.finalText)
      // The correction's own failure (an error, a refused approval) outranks the schema.
      status = fixStatus === 'success' || fixStatus === 'limit' ? (check.ok ? 'success' : 'schema_invalid') : fixStatus
      if (fix.limitReason) t.limitReason = fix.limitReason
    }
    // Stopped by a signal before it finished: the run was cancelled, not failed, so a
    // harness can tell a kill or a closed terminal from an error without parsing text.
    if (stop.signal && status !== 'success') status = 'aborted'
    if (check && !check.ok && !opts.json) {
      deps.err(`· the final answer does not match --output-schema:\n${check.errors.map((e) => `·   ${e}`).join('\n')}\n`)
    }
    writeResult({
      status,
      stopReason: t.stopReason,
      ...(t.limitReason ? { limitReason: t.limitReason } : {}),
      turns: t.turns,
      // Rounded past a millionth of a cent: the sum of per-round floats carries
      // representation noise (0.024000000000000004) a harness shouldn't have to strip.
      costUsd: Math.round(t.cost * 1e6) / 1e6,
      ...(t.costUnknown ? { costUnknown: true } : {}),
      inputTokens: t.inTok,
      outputTokens: t.outTok,
      durationMs: Math.max(0, now() - startedAt),
      finalText: t.finalText,
      ...(t.receipt ? { receipt: t.receipt } : {}),
      ...(check ? (check.ok ? { structured_output: check.value } : { schemaErrors: check.errors }) : {}),
      ...(stop.signal && status !== 'success' ? { error: `interrupted by ${stop.signal}` } : {})
    })
    return headlessExitCode(status)
  }

  if (!streamInput) return runTurn(opts.prompt)

  // stream-json: one turn per line, each after the previous finishes; EOF ends the
  // session. The exit code is the first turn's that did not succeed, else 0. A
  // malformed line ends the session as a usage error: guessing at what a driver
  // meant could run a task it never asked for.
  let code: number = HEADLESS_EXIT.ok
  let lineNo = 0
  const lines = deps.readStdinLines!()[Symbol.asyncIterator]()
  try {
    // An interrupted session takes no further turns, and stops waiting for one.
    while (!stop.signal) {
      const next = await Promise.race([lines.next(), stop.stopped.then(() => null)])
      if (!next || next.done) break
      const line = next.value
      lineNo++
      if (!line.trim()) continue
      const parsed = parseStreamJsonLine(line)
      if ('error' in parsed) {
        const message = `stdin line ${lineNo}: ${parsed.error}`
        deps.err(`${message}\n`)
        writeEarlyResult('input_error', message)
        return code === HEADLESS_EXIT.ok ? HEADLESS_EXIT.usage : code
      }
      const turnCode = await runTurn(parsed.prompt)
      if (code === HEADLESS_EXIT.ok) code = turnCode
    }
  } finally {
    // Let the reader go (a pending read stays pending; the process is exiting).
    void lines.return?.()?.catch(() => {})
  }
  // A session that never got a turn still says how it ended.
  if (!initSent) sendInit()
  return code
}

/** The process exit code for a run that ended with `status`. */
export function headlessExitCode(status: HeadlessStatus): number {
  switch (status) {
    case 'success':
      return HEADLESS_EXIT.ok
    case 'limit':
      return HEADLESS_EXIT.limit
    case 'stalled':
    case 'approval_denied':
    case 'error':
    case 'aborted':
      return HEADLESS_EXIT.failed
    case 'schema_invalid':
      return HEADLESS_EXIT.schema
    case 'input_error':
      return HEADLESS_EXIT.usage
    case 'verify_failed':
      return HEADLESS_EXIT.verify
    default:
      return assertNever(status, 'headless:unhandled status')
  }
}
