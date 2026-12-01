import type { ApprovalPolicy } from '@shared/types'
import { parseMcpToolName, sanitizeServerId } from '@shared/mcp'
import type { ToolDef, ToolKind } from './tools'

/**
 * Tools whose "Allow for run" grant is their own, not their kind's: each starts
 * something that keeps acting without the user (a schedule, a background session, a
 * writable subagent). A write-kind grant must not cover them, and their grant must not
 * cover ordinary writes.
 */
const OWN_GRANT_TOOLS: ReadonlySet<string> = new Set(['schedule_run', 'spawn_session', 'dispatch_writable_agent'])

/** MCP meta-tools whose call acts on the one server its `server` argument names. */
const MCP_SERVER_META_TOOLS: ReadonlySet<string> = new Set(['mcp_read_resource', 'mcp_get_prompt'])

/**
 * The key an "Allow for run" grant is recorded and checked under (RunState.override,
 * ConversationOverride.grants); both sides use it, so a grant means what the check reads.
 *
 * - {@link OWN_GRANT_TOOLS}: `tool:<name>`.
 * - An MCP tool (`mcp__<serverId>__<tool>`): `mcp:<serverId>`. Consent to one server
 *   never extends to another.
 * - `mcp_read_resource` / `mcp_get_prompt`: `mcp:<serverId>` for their `server` arg, or
 *   `tool:<name>` (shared with nothing) when it is missing.
 * - Everything else: its kind. Network grants are per destination (networkDestination).
 */
export function grantKey(toolName: string, kind: ToolKind, args?: Record<string, unknown>): string {
  if (OWN_GRANT_TOOLS.has(toolName)) return `tool:${toolName}`
  const mcp = parseMcpToolName(toolName)
  if (mcp) return `mcp:${mcp.serverId}`
  if (MCP_SERVER_META_TOOLS.has(toolName)) {
    const server = typeof args?.server === 'string' ? sanitizeServerId(args.server) : ''
    return server ? `mcp:${server}` : `tool:${toolName}`
  }
  return kind
}

/**
 * Tools that start an agent which runs shell commands without asking, so they prompt
 * wherever shell does (every mode but full auto) though their kind is `write`: else
 * auto-edit would hand the agent the shell it withholds. Its own grant or an allow rule
 * clears it.
 */
const RUNS_SHELL_TOOLS: ReadonlySet<string> = new Set(['dispatch_writable_agent'])

/** Whether this tool starts an agent that runs shell commands unprompted (see RUNS_SHELL_TOOLS). */
export function startsShellAgent(toolName: string): boolean {
  return RUNS_SHELL_TOOLS.has(toolName)
}

/**
 * Tools that launch a session (now, or per schedule occurrence) whose first message the
 * model writes. It arrives as a USER turn, so after outside text was read these can
 * launder an injected instruction into a session that trusts it. See `taintedLaunch`.
 */
const LAUNCH_TOOLS: ReadonlySet<string> = new Set(['schedule_run', 'spawn_session'])

/** Whether this tool launches a session seeded with model-written text (see LAUNCH_TOOLS). */
export function launchesSession(toolName: string): boolean {
  return LAUNCH_TOOLS.has(toolName)
}

/**
 * Plan mode is read-only: writes, shell, MCP, and network tools flagged `blockedInPlan`
 * (they change remote or repo state) are refused outright, not prompted. Reads and other
 * network fetches still run (network via its usual prompt). The single source for what
 * plan mode refuses: the loop enforces it and the system prompt lists it from here.
 */
export function isBlockedByPlan(
  policy: ApprovalPolicy,
  tool: Pick<ToolDef, 'kind' | 'blockedInPlan'>
): boolean {
  if (policy !== 'plan') return false
  const { kind } = tool
  return kind === 'write' || kind === 'shell' || kind === 'mcp' || tool.blockedInPlan === true
}

/**
 * The policy primitive: whether a call prompts, before rules and the hard checks that
 * {@link decideApproval} adds.
 *
 * - `override` ("Allow for run") approves.
 * - Network and MCP prompt even in full auto: they leave the machine or run outside the
 *   sandbox.
 * - Unconfined shell (`sandboxed` false) prompts even in full auto, whose shell approval
 *   assumes the sandbox. File tools enforce their own containment, so they don't need it.
 * - Otherwise full auto approves; reads never prompt; writes prompt only under `ask`;
 *   shell always prompts.
 */
export function needsApproval(
  policy: ApprovalPolicy,
  kind: ToolKind,
  override: boolean,
  sandboxed = true
): boolean {
  if (override) return false
  if (kind === 'network' || kind === 'mcp') return true
  // Unconfined shell is never silently auto-approved, regardless of policy.
  if (kind === 'shell' && !sandboxed) return true
  if (policy === 'full-auto') return false
  if (kind === 'read') return false
  if (kind === 'write') return policy === 'ask' // auto-edit auto-approves writes
  return true // shell
}

/** A permission rule's verdict for a specific tool call, or null when no rule matched. */
export type RuleAction = 'allow' | 'ask' | 'deny' | null

export interface ApprovalInputs {
  /** The matched permission rule's action, or null. */
  ruleAction: RuleAction
  policy: ApprovalPolicy
  kind: ToolKind
  /** "Allow for run" under this call's {@link grantKey} (network: its destination). */
  override: boolean
  /** Whether the active sandbox backend OS-confines shell execution on this host. */
  shellSandboxed: boolean
  /** Per-run consent specifically to run UNCONFINED shell ("Allow for run" on such a prompt). */
  shellUnsandboxedOverride: boolean
  /** Shell command references a path outside the workspace (absolute, `~`, `..`). */
  shellEscapesWorkspace?: boolean
  /** A sandboxed shell command names a credential file or folder (see shellReadsSecretStore). */
  shellReadsSecret?: boolean
  /** A read of a credential / secret file (see isSensitivePath). */
  sensitiveRead?: boolean
  /** A write or shell command changes a credential / secret file (see writesSensitivePath). */
  sensitiveWrite?: boolean
  /**
   * A write or shell command changes an in-project control file (see isProtectedWrite).
   * Unlike `sensitiveWrite`, "Allow for run" does not clear it.
   */
  protectedWrite?: boolean
  /** Shell command can throw away work in the project (see shellDiscardsWork). */
  shellDiscardsWork?: boolean
  /** Network call only reads (see fullAutoNetworkRead), so full auto skips its prompt. */
  networkRead?: boolean
  /** A memory save or delete after outside text was read (see memoryTaintSource). */
  memoryTainted?: boolean
  /** A {@link launchesSession} call after outside text was read (see memoryTaintSource). */
  taintedLaunch?: boolean
  /** The call starts an agent that runs shell unprompted ({@link startsShellAgent}). */
  startsShellAgent?: boolean
  /**
   * One of the USER's own PreToolUse hooks approved (never a project-tier hook, and the
   * loop passes false when a managed or project `ask` rule matched). Clears only a
   * non-{@link ApprovalDecision.hard hard} prompt.
   */
  hookApproved?: boolean
}

/** What {@link decideApproval} decided for one call. */
export interface ApprovalDecision {
  mustApprove: boolean
  /** The prompt is about running unconfined shell (the card carries the warning). */
  unsandboxedShell: boolean
  /**
   * The prompt comes from a check that holds in every mode (see {@link decideApproval},
   * plus unconfined shell without its consent), not the mode or a user rule. A hook's
   * approve can't clear it: these checks exist for the user to see the call.
   */
  hard: boolean
}

/**
 * The full approval decision for one call: permission rules, policy, and the honest
 * sandbox status.
 *
 * Unconfined shell (`shellSandboxed` false): neither an `allow` rule nor a generic
 * "Allow for run" (perhaps granted for another tool, or on a sandboxed machine) stands
 * in for consent to run unconfined; only `shellUnsandboxedOverride` does, and it never
 * silences an `ask` rule (managed/project tiers are tighten-only).
 *
 * Checks that ask in every mode, full auto and "Allow for run" included:
 * - `shellEscapesWorkspace` (no OS sandbox) / `shellReadsSecret` (under one): the
 *   command reads outside the project, or, sandboxed, reads a credential store, which
 *   the sandbox doesn't stop. Only an `allow` rule clears it.
 * - `sensitiveRead` / `sensitiveWrite`: credential files. `read_file` never prompts
 *   otherwise, and only the user can restore an overwritten key. An `allow` rule or this
 *   run's override for the kind clears it.
 * - `protectedWrite`: control files (`.houston/`, `.vscode/`, `.envrc`, `.husky/`, CI
 *   workflows, ...) run code outside the sandbox later or steer the agent's guardrails,
 *   so a grant to edit the project doesn't cover them. Only an `allow` rule clears it,
 *   not the unconfined-shell consent either.
 * - `shellDiscardsWork`: the sandbox confines to the project, but the project is what
 *   `git reset --hard` destroys, and shell effects aren't checkpointed. Only an `allow`
 *   rule clears it, not the unconfined-shell consent either.
 * - `memoryTainted` / `taintedLaunch`: once outside text was read, a memory save
 *   (persists into every later prompt) or a session launch (its model-written first
 *   message reads as the user's own words; a schedule repeats it) is where an injected
 *   instruction would go. Nothing clears it, not even an `allow` rule.
 *
 * `startsShellAgent` asks wherever shell asks (every mode but full auto). `networkRead`
 * skips the per-destination prompt in full auto (it neither leaks data nor publishes);
 * `ask`/`deny` rules still apply first. `hookApproved` clears only a non-`hard` prompt.
 */
export function decideApproval(inputs: ApprovalInputs): ApprovalDecision {
  const d = baseDecision(inputs)
  // A user hook's approve stands in for the user's click on an ordinary prompt only.
  if (d.mustApprove && inputs.hookApproved && !d.hard) return { ...d, mustApprove: false }
  return d
}

function baseDecision(inputs: ApprovalInputs): ApprovalDecision {
  const { ruleAction, policy, kind, override, shellSandboxed, shellUnsandboxedOverride } = inputs
  const ask = (hard: boolean, unsandboxedShell = false): ApprovalDecision => ({
    mustApprove: true,
    unsandboxedShell,
    hard
  })
  const pass: ApprovalDecision = { mustApprove: false, unsandboxedShell: false, hard: false }

  if (kind === 'shell' && !shellSandboxed) {
    // An `ask` rule, a work-discarding command, or an unallowed control-file write wins
    // over the unconfined-shell consent (the prompt keeps the unconfined banner). Without
    // that consent the prompt is hard: a hook's approve is not the user's conscious consent.
    const protectedAsk = !!inputs.protectedWrite && ruleAction !== 'allow'
    const hard = !!inputs.shellDiscardsWork || protectedAsk || !shellUnsandboxedOverride
    if (ruleAction === 'ask' || inputs.shellDiscardsWork || protectedAsk) return ask(hard, true)
    return shellUnsandboxedOverride ? { ...pass, unsandboxedShell: true } : ask(true, true)
  }
  if (inputs.memoryTainted || inputs.taintedLaunch) return ask(true)
  if (ruleAction === 'allow') return pass
  // The checks that hold in every mode, short of an allow rule (handled above).
  // Credential reads/writes also yield to this run's override; the others don't.
  const hardCheck =
    (kind === 'shell' &&
      (!!inputs.shellEscapesWorkspace || !!inputs.shellReadsSecret || !!inputs.shellDiscardsWork)) ||
    (kind === 'read' && !!inputs.sensitiveRead && !override) ||
    ((kind === 'write' || kind === 'shell') && !!inputs.sensitiveWrite && !override) ||
    ((kind === 'write' || kind === 'shell') && !!inputs.protectedWrite)
  if (ruleAction === 'ask') return ask(hardCheck)
  if (hardCheck) return ask(true)
  if (kind === 'network' && inputs.networkRead && policy === 'full-auto') return pass
  // A writable subagent runs shell commands on its own, so it asks wherever shell does.
  if (inputs.startsShellAgent && policy !== 'full-auto' && !override) return ask(false)
  return needsApproval(policy, kind, override, shellSandboxed) ? ask(false) : pass
}
