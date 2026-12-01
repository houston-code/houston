import { createHash } from 'node:crypto'
import { clearChildReportFlag, setWakeHost, takeBackgroundEvents, wakeNote } from './agent/backgroundEvents'
import { getMcpRegistryServer, searchMcpRegistry } from './mcpRegistry'
import { existsSync, fstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { readdir, stat } from 'node:fs/promises'
import { isatty } from 'node:tty'
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { McpServerConfig } from '@shared/types'
import {
  isSupportedImageType,
  exceedsImageSizeLimit,
  SUPPORTED_IMAGE_TYPES
} from '@shared/images'
import {
  startRun,
  steerRun,
  unsteerRun,
  resolveApproval,
  resolveQuestion,
  resolvePlan,
  resolveElicitation,
  cancelRun,
  setRunPolicy,
  setRunEffort,
  cancelAllRuns,
  waitForRunsToEnd,
  activeRunForConversation
} from './agent/loop'
import { createDraftStore } from './tui-drafts'
import { conversationRunningElsewhere } from './runMarkers'
import { killAllShells, killShell, listShells, shellTail } from './agent/shells'
import { stopSubagent } from './agent/subagentStops'
import { backgroundForegroundShells } from './agent/foregroundShells'
import { lspManager } from './agent/lsp/manager'
import { flushRuleUsage, getRuleUsage } from './ruleUsage'
import { describePermissionPolicy, defaultPolicyDeps } from './permissionPolicy'
import { installSignalCleanup, type CleanupSignal, type SignalCleanup, type SignalProcess } from './signalCleanup'
import { connectedMcpResources, disconnectAllMcp, getMcpStatuses, reconnectMcpServers } from './mcp/manager'
import { openWithSystemHandler, runMcpOAuthFlow } from './mcp/oauth'
import { canStoreMcpOAuth, collectSecrets, setMcpOAuth } from './agentHost'
import { sandboxStatus } from './sandbox'
import { resolveEgressMode } from '@shared/egress'
import { ISSUES_URL, issueReportBody, issueReportUrl } from '@shared/issueReport'
import { overrideForConversation } from './agent/overrides'
import { loadManagedPolicy, resolveManagedPolicyPath } from './agent/managedPolicy'
import { createSecretRedactor, redactSecrets } from './agent/redact'
import type { AgentEvent, ConversationMeta, SideChatTurn } from '@shared/agent'
import { setSpawnBackend } from './agent/spawn'
import { setSchedulerBackend } from './agent/scheduler'
import { createSpawnBackend } from './spawnSession'
import { POLL_MS, createSchedulerService, fireViaSpawn, schedulesFilePath, type SchedulerService } from './schedulerService'
import { appSchedulerRunning, daemonPidPath, holdPidFile, wakeDetector } from './scheduleDaemon'
import { createWorktree, removeWorktree } from './agent/worktree'
import { readFlagFile, resolveSessionInputs } from './sessionFlags'
import { launchDetached, urlOpener } from '../cli/openInApp'
import { chatDeepLink } from '@shared/deepLink'
import { maybeSuggestNext } from './agent/suggest'
import {
  conversationWorktree,
  createSessionWorktree,
  finishSessionWorktree,
  comeBackCommand,
  resumeWorktreeFolder,
  resumeChatFolder,
  worktreeWork,
  type SessionWorktree
} from './sessionWorktree'
import { decideProposal, hostProposalDeps, proposalsIn, startProposal } from './proposals'
import { askSideChat, cancelSideChat, clearSideChat, hostSideChatDeps, sideChatView } from './sideChat'
import { findFiles } from './agent/mentions'
import { loadSkills } from './agent/skills'
import { captureUserShell, runUserShell, userShellInForeground } from './userShell'
import { loadAgents } from './agent/agents'
import { loadSlashCommands } from './agent/commands'
import { loadWorkspaceSlashCommands, workspaceMcpPromptCommands, workspaceMcpPromptFetch } from './agent/mcpPromptWorkspace'
import { deleteChat, planChatDelete, stopAndDeleteConversation } from './deleteChat'
import { compactConversationNow, summarizeConversationPart } from './agent/compact'
import {
  getConversationCheckpoint,
  restoreCheckpoint,
  reapplyCheckpoint
} from './agent/checkpoints'
import { previewRewind, rewindConversation, undoRewind } from './agent/rewind'
import { collectWorkingTreeChanges } from './agent/workingTree'
import { branchSyncFor, commitAll, lookupPr, pushBranch, suggestCommitMessage } from './agent/gitActions'
import { YIELDS_TO_CUSTOM } from './tui-git'
import { collectChatChanges, revertChange } from './agent/changes'
import { listModels } from './providers'
import { runGitCapture } from './agent/gitRead'
import { readHeadBranch } from './headBranch'
import { writeExportFile } from './tui-sessions'
import { importChatFile } from './tui-import'
import {
  addPermissionRule,
  canPersistHeaderSecrets,
  canRemoveKey,
  canSetKey,
  folderTrustFor,
  getSettings,
  removeProviderKey,
  setProviderKey,
  updateSettings
} from './store'
import { allowRulesForDenial, forgetDenial, listRecentDenials } from './agent/recentDenials'
import { getUserDataDir } from './userData'
import { ReadStateStore } from './readState'
import { log, logFilePath } from './logger'
import { takeTerminalWhatsNew } from './update-state'
import {
  createKeybindingStore,
  describeBindings,
  ensureKeybindingsFile,
  keybindingsPath,
  BINDING_CONTEXTS
} from './tui-keybindings'
import { keysSection, shortcutLines } from './tui-shortcuts'
import {
  runTui,
  HELP_TEXT,
  makePainter,
  resolveTheme,
  setUserThemes,
  mediaTypeForImagePath,
  type BackgroundSession,
  type ResumeEntry,
  type TuiIo,
  type TuiOptions
} from './tui'
import { detectTerminalBackground } from './tui-background'
import type { DoctorFacts } from './tui-doctor'
import { gatherDoctorFacts } from './doctor'
import { saveMemory } from './memory'
import { memoryStore } from './agent/memoryStore'
import { globalRulesDir, legacyRulesNoticeApplies } from './globalRules'
import { loadUserThemes } from './tui-themes'
import { progressSupport } from './tui-notify'
import { maybeGenerateTitle } from './agent/title'
import { takeLegacyRulesTerminalNotice } from './legacyRulesNotice'
import {
  checkForUpdate,
  formatHeadlessUpdateNotice,
  headlessUpdateNoticeAllowed,
  type UpdateAvailable
} from './update-check'
import { currentInstallMethod, upgradeHint } from './install-method'

/** The interactive update check runs alongside the session, so it can wait longer than -p's. */
const INTERACTIVE_UPDATE_TIMEOUT_MS = 10_000
import { readClipboardImage, noClipboardHint } from './clipboard-image'
import { writeClipboardText } from './clipboard-text'
import {
  HEADLESS_SIGNAL_EXIT,
  HEADLESS_SIGNALS,
  runHeadless,
  type HeadlessOptions,
  type HeadlessSignal
} from './headless'
import { serveAcp, type AcpLaunchOptions } from './acp'
import { createTerminalIo, resolveColor } from './tui-io'
import { resolveAccessibility } from './tui-a11y'
import {
  makeCompleter,
  commandMenuView,
  folderCompletions,
  makeMentionMenuView,
  makeMentionFinder,
  COMMANDS,
  type CommandSpec
} from './tui-complete'
import { expandMessageMentions } from './agent/messageMentions'
import { loadProjectConfig, mergeProjectMcpServers } from './agent/projectConfig'
import { workspaceTrusted } from './agent/commandRun'
import { mergeWithBuiltins } from '@shared/commands'
import { runOutcome, runOutcomePhrase } from '@shared/runEnd'
import { parseHistory, serializeHistory, appendHistory } from './tui-history'
import { highlightToHtml, type HljsLike } from './syntax'
import { filterTerminalOutput, stripControlChars } from './tui-wrap'
import { prepareSandbox } from './sandbox'
import {
  createConversation,
  setMessages,
  updateConversationMeta,
  setConversationSettings,
  listConversations,
  getConversation,
  conversationRunOutcome,
  peekConversation,
  peekConversationHeader,
  searchConversations,
  forkConversation,
  forkConversationAt,
  setConversationWorkspace,
  importConversation,
  organizeConversation,
  conversationExists,
  detachConversationWorktree,
  setGeneratedTitle,
  reportChildToParent,
  takeChildReports,
  saveSideChat,
  computeUsageReport,
  computeScorecard
} from './conversations'

/** Resume-picker rows, each marked with the desktop app's unread state for it. */
function withUnread(
  convs: { id: string; title: string; updatedAt: number; workspace?: string; pinned?: boolean }[]
): ResumeEntry[] {
  const unread = new ReadStateStore(join(getUserDataDir(), 'read-state.json')).snapshot()
  return convs.map((c) => ({
    id: c.id,
    title: c.title,
    updatedAt: c.updatedAt,
    ...(c.workspace ? { workspace: c.workspace } : {}),
    ...(c.pinned ? { pinned: true } : {}),
    ...(unread[c.id] ? { unread: unread[c.id].outcome } : {})
  }))
}

/** How many chats the resume picker lists: per folder, and across every folder. */
const RESUME_LIMIT = 20
const RESUME_ALL_LIMIT = 50

/**
 * Newest first, `limit` at most, with the desktop's unread state. Archived chats are
 * left out, as the desktop sidebar leaves them out of its folders (its Archived
 * section has them), so neither the picker nor `--continue` lands on one.
 */
function resumeEntries(convs: ConversationMeta[], limit: number): ResumeEntry[] {
  return withUnread(
    convs
      .filter((c) => !c.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
  )
}

/**
 * Terminal-facing entry points — the full wiring of the interactive TUI (`-i`)
 * and one-shot headless (`-p`) clients onto the shared agent core, settings
 * store, and conversation persistence. Everything here is Electron-free: the
 * desktop app calls these from inside `app.whenReady()` (index.ts) and the
 * standalone CLI calls them directly (src/cli/run.ts), each after wiring the
 * userData seam and host credentials for its environment. Extracted from
 * index.ts so the two hosts can't drift apart.
 *
 * Both entries return the process exit code rather than exiting, since the two
 * hosts exit differently (`app.exit` vs `process.exit`), and both tear down the
 * agent's background shells, MCP connections, and language servers before returning
 * (or, on a signal, before exiting: see {@link guardTerminalExit}).
 */

/** What a terminal host hands its entry, beyond the shared wiring. */
export interface TerminalHost {
  version?: string
  /**
   * Anything the host must write before the process ends (the desktop app's pending
   * credential writes). Run only on the signal path, which never returns to the host's
   * own exit step; a normal exit leaves it to the host.
   */
  flush?: () => Promise<unknown>
  /**
   * Start-up work the host put off so it doesn't delay the interactive client's first
   * paint (the CLI's read of the system certificate store). Run once, right after the
   * first prompt is drawn.
   */
  afterFirstPrompt?: () => void
}

/**
 * `io` that runs `afterFirstPrompt` once, on the turn of the event loop after its first
 * composer read starts. That read draws the prompt before it returns, so work moved here
 * lands just after the first paint instead of ahead of it.
 */
export function onFirstPrompt<T extends Pick<TuiIo, 'readComposer'>>(io: T, afterFirstPrompt: () => void): T {
  const read = io.readComposer
  if (!read) return io
  let fired = false
  return {
    ...io,
    readComposer: (...args: Parameters<NonNullable<TuiIo['readComposer']>>) => {
      const reading = read(...args)
      if (!fired) {
        fired = true
        setImmediate(afterFirstPrompt)
      }
      return reading
    }
  }
}

/** Longest an exit waits for cancelled runs to unwind (recording why they stopped). */
export const RUN_STOP_GRACE_MS = 2_000

/**
 * Cancel whatever runs are still live (a signal arrived mid-turn, or background
 * sessions were abandoned) and give them a moment to unwind, so each records that it
 * was aborted instead of vanishing mid-step when the process exits.
 */
export async function stopLiveRuns(graceMs = RUN_STOP_GRACE_MS): Promise<void> {
  if (cancelAllRuns() > 0) await waitForRunsToEnd(graceMs)
}

/**
 * Tear down what a terminal client started, once, on a normal exit or a signal
 * (SIGHUP when the terminal closes, SIGTERM from `kill`, `timeout`, or an editor
 * stopping `--acp`, SIGINT for the clients that don't read Ctrl-C themselves). Each
 * entry's `finally` awaits `run()` and then disposes the listeners; a signal runs the
 * same cleanup and exits with `128 + n`. Background shells lead their own process
 * groups, so without this they never see the hangup and keep their ports.
 */
export function guardTerminalExit(
  signals: CleanupSignal[],
  host: Pick<TerminalHost, 'flush'> & { ignore?: (signal: CleanupSignal) => boolean } = {},
  proc?: SignalProcess
): SignalCleanup {
  return installSignalCleanup(
    async () => {
      await stopLiveRuns()
      killAllShells()
      disconnectAllMcp()
      await lspManager.stopAll()
    },
    {
      signals,
      // What the host's own exit step does after the entry returns, which a signal skips.
      beforeSignalExit: async () => {
        flushRuleUsage()
        await host.flush?.()
      },
      ...(proc ? { proc } : {}),
      ...(host.ignore ? { ignore: host.ignore } : {}),
      onSignal: (sig) => log.info(`received ${sig}; stopping background shells and servers before exiting`)
    }
  )
}

/**
 * True when stdin carries data piped or redirected in (a pipe, a socket, or a
 * file) rather than a terminal or an empty device such as /dev/null, which is
 * what a GUI launch or a CI step with no input gets. Decides whether a headless
 * run with no prompt reads one from stdin. Reads only file-descriptor metadata,
 * so it never consumes input or blocks.
 */
export function stdinIsPiped(): boolean {
  if (isatty(0)) return false
  try {
    const st = fstatSync(0)
    return st.isFIFO() || st.isFile() || st.isSocket()
  } catch {
    return false
  }
}

/** Read all of stdin as UTF-8 (a piped prompt, or a key piped into `providers set-key`). */
export function readAllStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => (data += chunk))
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', reject)
  })
}

/**
 * The lines of stdin as they arrive (`--input-format stream-json`). Lines that come
 * in while a turn runs wait in the stream until the next turn asks for them.
 */
export async function* readStdinLines(): AsyncIterable<string> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of rl) yield line
}

/** Read a file, returning null if it doesn't exist / can't be read. */
function safeRead(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/**
 * Open `initial` in the user's `$VISUAL`/`$EDITOR` and return the saved text — the
 * "edit the plan" action of plan review, and the composer's Ctrl-X Ctrl-E draft
 * hand-off. Returns null when no editor is configured or it exits non-zero
 * (aborted), so the caller falls back. Blocking (spawnSync) on purpose: the TUI is
 * idle waiting for the decision, and a terminal editor owns the screen while open.
 * Best-effort — a user without $EDITOR can use "suggest" / keep typing.
 */
async function editInEditor(initial: string, filename = 'PLAN.md'): Promise<string | null> {
  const editor = process.env.VISUAL || process.env.EDITOR
  if (!editor) return null
  const dir = mkdtempSync(join(tmpdir(), 'houston-edit-'))
  const file = join(dir, filename)
  try {
    // Owner-only: a draft or a transcript can hold anything pasted into the chat.
    writeFileSync(file, initial, { encoding: 'utf8', mode: 0o600 })
    if (!runEditor(editor, file)) return null
    return readFileSync(file, 'utf8')
  } catch {
    return null
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Open a file itself (not a copy) in the user's `$VISUAL`/`$EDITOR`, for
 * `/keybindings`. False when no editor is set or it could not run.
 */
async function editFileInEditor(path: string): Promise<boolean> {
  const editor = process.env.VISUAL || process.env.EDITOR
  if (!editor) return false
  try {
    return runEditor(editor, path)
  } catch {
    return false
  }
}

/**
 * How to run the user's `$VISUAL`/`$EDITOR` on `file`: through a shell, as git does,
 * so `code --wait`, a quoted path with spaces in it, and a Windows `.cmd` shim all
 * work. On POSIX the file goes in as `"$@"`, never into the command string.
 */
export function editorCommand(
  editor: string,
  file: string,
  platform: NodeJS.Platform = process.platform
): { cmd: string; args: string[]; shell: boolean } {
  // cmd.exe: a Windows path never holds a `"`, so quoting it is enough.
  if (platform === 'win32') return { cmd: `${editor} "${file}"`, args: [], shell: true }
  return { cmd: '/bin/sh', args: ['-c', `${editor} "$@"`, editor, file], shell: false }
}

/**
 * Run the editor on `file` and wait for it. True when it exited cleanly. An editor
 * that could not be started says so, rather than looking like one that was quit
 * without saving.
 */
export function runEditor(
  editor: string,
  file: string,
  opts: {
    platform?: NodeJS.Platform
    spawn?: typeof spawnSync
    report?: (line: string) => void
  } = {}
): boolean {
  const platform = opts.platform ?? process.platform
  const run = opts.spawn ?? spawnSync
  const report = opts.report ?? ((line: string) => void process.stderr.write(line))
  const { cmd, args, shell } = editorCommand(editor, file, platform)
  const res = run(cmd, args, { stdio: 'inherit', shell })
  const shown = stripControlChars(editor)
  if (res.error) {
    report(`· could not start your editor (${shown}): ${stripControlChars(res.error.message)}\n`)
    return false
  }
  // The shell's "not found" (127) and "not runnable" (126); cmd.exe's is 9009.
  const notFound = platform === 'win32' ? res.status === 9009 : res.status === 126 || res.status === 127
  if (notFound) report(`· could not start your editor (${shown}); check $VISUAL or $EDITOR\n`)
  return res.status === 0
}

/**
 * Non-interactive resolution for a background session's blocking events — the
 * terminal hosts' counterpart of the GUI's approval cards and the foreground
 * TUI prompts, so a background run can never hang on a question nobody sees.
 * Approvals are DECLINED (never silently granted — the session already inherits
 * its parent's approval policy, so a full-auto parent still gets an autonomous
 * child), `ask_user` gets a "use your best judgment" answer, and a presented
 * plan is rejected. Exported for the blocking-interaction parity tests.
 */
export function resolveBackgroundEvent(
  e: AgentEvent,
  r: {
    resolveApproval: typeof resolveApproval
    resolveQuestion: typeof resolveQuestion
    resolvePlan: typeof resolvePlan
    resolveElicitation: typeof resolveElicitation
  }
): void {
  switch (e.type) {
    case 'tool_approval':
      r.resolveApproval(e.runId, e.callId, 'deny')
      break
    case 'tool_question':
      r.resolveQuestion(
        e.runId,
        e.callId,
        '[No interactive user is available for this background session. Proceed using your best judgment.]'
      )
      break
    case 'plan_ready':
      r.resolvePlan(e.runId, e.callId, { kind: 'reject' })
      break
    case 'elicitation':
      // An MCP server asked for input nobody can give — decline, never fabricate.
      r.resolveElicitation(e.runId, e.elicitId, { action: 'decline' })
      break
    default:
      break // nothing renders in the background; the conversation persists via onMessages
  }
}

/**
 * Wire `spawn_session` + the scheduler for a terminal host, so both work beyond
 * the desktop app. A spawned (or scheduled) session is a real persisted
 * conversation with a background run in THIS process — but a terminal host has
 * no window to answer its prompts, so the run resolves them non-interactively
 * and safely: approvals are DECLINED (never silently granted — the session
 * inherits the parent policy, so a full-auto parent still gets an autonomous
 * child), `ask_user` is answered with "use your best judgment", and a presented
 * plan is rejected. The conversation persists throughout, so the user can open
 * it afterwards with `/resume` (TUI) or `--resume <id>` (headless).
 *
 * Returns a handle for the headless entry, which must wait for still-running
 * background sessions before the one-shot process exits (the TUI is long-lived
 * and needs no wait; its `notify` prints a line when a session settles).
 */
export function wireTerminalSessionBackends(opts: {
  /** Surface a background session's completion (TUI prints a dim line; headless stderr). */
  notify?: (message: string) => void
  /** Start the scheduler's timers (TUI). The headless one-shot manages schedules without firing them. */
  startScheduler: boolean
  /** Whether the scheduler may fire now (the daemon defers to the open desktop app). Absent: always. */
  shouldFire?: () => boolean
}): {
  /** The scheduler this host wired (the daemon stops it on exit). */
  scheduler: SchedulerService
  pendingBackgroundSessions: () => number
  waitForBackgroundSessions: () => Promise<void>
  /**
   * The background sessions spawned this session, running ones first. The set was
   * always tracked (to bound the fan-out); it was just never exposed, so a
   * terminal user could start parallel work and then had no way to see it.
   */
  backgroundSessions: () => BackgroundSession[]
} {
  // Live spawned runs → whether each counts toward the agent's concurrency cap.
  const liveSpawnedRuns = new Map<string, boolean>()
  // Everything spawned this session, so a finished one is still listable (and
  // openable) rather than vanishing the moment its run ends.
  const spawned: { id: string; startedAt: number }[] = []
  const pending = new Set<Promise<void>>()

  const backgroundSend = (e: AgentEvent): void =>
    resolveBackgroundEvent(e, { resolveApproval, resolveQuestion, resolvePlan, resolveElicitation })

  const backend = createSpawnBackend({
    createWorktree,
    createConversation,
    seedMessages: setMessages,
    setTitle: (id, title) => {
      setGeneratedTitle(id, title)
    },
    getTitle: (id) => peekConversation(id)?.title,
    // Terminal hosts keep no recent-workspace list (that's the GUI's welcome screen).
    rememberWorkspace: () => {},
    liveSpawnCount: () => [...liveSpawnedRuns.values()].filter(Boolean).length,
    removeWorktree: (wt) => removeWorktree(wt),
    startBackgroundRun: (conversationId, req, { countsTowardCap }) => {
      liveSpawnedRuns.set(conversationId, countsTowardCap)
      spawned.push({ id: conversationId, startedAt: Date.now() })
      const run = startRun(req, backgroundSend, (m) => setMessages(conversationId, m))
        .catch((e) => {
          log.warn(`background session ${conversationId} failed: ${String(e)}`)
        })
        .finally(() => {
          liveSpawnedRuns.delete(conversationId)
          const conv = getConversation(conversationId)
          // The model chose the title: nothing in it may drive the terminal it is printed to.
          const title = stripControlChars(conv?.title ?? conversationId)
          // How it ended, from the record its run left (a stall, a limit, a stop, an
          // error): "finished" for every one of them hid that the work was not done.
          const how = conv ? runOutcomePhrase(runOutcome(conv.messages, conv.lastError)) : 'ended'
          opts.notify?.(`background session "${title}" ${how}. Resume it to see the result (id ${conversationId})`)
        })
      pending.add(run)
      void run.finally(() => pending.delete(run))
      return run
    },
    reportToParent: reportChildToParent
  })
  setSpawnBackend({
    // Terminal hosts run spawned sessions non-interactively; say so in the tool
    // result instead of the desktop's "answer an approval" affordance.
    spawn: async (input) => ({
      ...(await backend.spawn(input)),
      note:
        'In this terminal host the session runs non-interactively: anything needing an approval is declined automatically (it inherits your approval policy). Resume the conversation later to see its result.'
    })
  })

  const scheduler = createSchedulerService({
    file: schedulesFilePath(),
    fire: fireViaSpawn(conversationRunOutcome, () => getSettings().approvalPolicy ?? 'ask'),
    ...(opts.shouldFire ? { shouldFire: opts.shouldFire } : {})
  })
  setSchedulerBackend(scheduler)
  if (opts.startScheduler) scheduler.start()

  return {
    scheduler,
    pendingBackgroundSessions: () => pending.size,
    waitForBackgroundSessions: async (): Promise<void> => {
      // Settle everything, including sessions spawned by sessions while we wait.
      while (pending.size > 0) await Promise.all([...pending])
    },
    backgroundSessions: () =>
      spawned.map((s) => {
        const conv = getConversation(s.id)
        const running = liveSpawnedRuns.has(s.id)
        const end = !running && conv ? runOutcome(conv.messages, conv.lastError) : undefined
        return {
          id: s.id,
          title: conv?.title ?? '(untitled)',
          running,
          startedAt: s.startedAt,
          ...(end ? { outcome: end.outcome, ...(end.limit ? { limit: end.limit } : {}) } : {}),
          // The worktree is the point of a fan-out: it says which branch this
          // session is actually working on.
          ...(conv?.worktree?.branch ? { branch: conv.worktree.branch } : {})
        }
      })
  }
}

/** How long the setup menu waits for a host to list its models. */
const HOST_PROBE_MS = 2500

/** How long `/model refresh` waits for a provider to list its models. */
const MODEL_FETCH_MS = 30_000

/** Reject with a timeout when `p` takes longer than `ms`; a late result is dropped. */
/**
 * The terminal's side chat (`/btw`): ask, start over, and stop an answer in flight,
 * which Ctrl-C or Esc does while one is pending (the answer is stored as stopped).
 */
export function terminalSideChat(): {
  ask: (input: Parameters<typeof askSideChat>[0]) => ReturnType<typeof askSideChat>
  clear: (conversationId: string) => void
  cancel: (conversationId: string) => void
  recent: (conversationId: string) => SideChatTurn[]
} {
  return {
    ask: (input) => askSideChat(input, hostSideChatDeps()),
    clear: (conversationId) => clearSideChat(conversationId, { saveSideChat }),
    cancel: (conversationId) => cancelSideChat(conversationId),
    recent: (conversationId) => sideChatView(conversationId, { getConversation }).turns
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  p.catch(() => {}) // a late rejection after the timeout won the race is not an error
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms)
    timer.unref?.()
    p.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e: unknown) => {
        clearTimeout(timer)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    )
  })
}

/**
 * Probe the environment for `/doctor` and `houston doctor`. The shared gatherer collects
 * the facts common to every client; the terminal adds how this copy was installed and
 * its own `terminal` group (tty, color, width), which the desktop app has no analogue for.
 */
export function terminalDoctorFacts(
  cwd: string,
  version: string,
  color: boolean,
  update: { latest: string; url: string; hint?: string } | null
): DoctorFacts {
  const method = currentInstallMethod()
  return {
    ...gatherDoctorFacts(cwd, { version, update }),
    install: { method, upgrade: upgradeHint(method).fix },
    terminal: {
      tty: Boolean(process.stdin.isTTY),
      color,
      columns: process.stdout.columns || 80,
      term: process.env.TERM ?? ''
    }
  }
}

/**
 * Run the interactive terminal client to completion. Returns the exit code.
 *
 * `version` is supplied by the host (the CLI bundle has it defined at build time,
 * the desktop app gets it from Electron), since this module is shared by both and
 * neither can read the other's source of truth.
 */
export async function runTuiEntry(tui: TuiOptions, host: TerminalHost = {}): Promise<number> {
  // Interactive mode needs a real terminal for the composer and inline
  // approval prompts. In a pipe/CI there's no TTY to read from — point the
  // user at headless (`-p`) rather than hanging on a dead stdin.
  if (!process.stdin.isTTY) {
    process.stderr.write('Interactive mode (-i) needs a terminal. In a pipe, use `-p "<prompt>"`.\n')
    return 2
  }
  // Choose the sandbox backend while the client starts (an asynchronous spawn on
  // Linux), so the first run never blocks on a synchronous probe.
  void prepareSandbox()
  // The launch flags that name files, tools or folders are read and checked before
  // the session starts, as a one-shot run does: a missing file is a usage error, not
  // a session that quietly runs without it. A bad flag value is runTui's to report.
  if (!tui.usageError) {
    const inputs = await resolveSessionInputs(tui, { readFile: readFlagFile })
    if ('error' in inputs) {
      process.stderr.write(`${inputs.error}\n`)
      return 2
    }
    tui.sessionInputs = inputs
  }
  // -w: the session runs in a fresh worktree, created before anything reads the
  // folder (history, commands, trust). --resume of a worktree chat opens its worktree.
  let sessionWt: SessionWorktree | null = null
  if (!tui.usageError) {
    const launchCwd = tui.cwd
    const wt = await startInWorktree(tui)
    // The session moved (a worktree, a resumed chat's folder): the exit hint names it.
    if (typeof wt !== 'number' && tui.cwd !== launchCwd) tui.launchCwd = launchCwd
    if (typeof wt === 'number') return wt
    sessionWt = wt
  }
  // Colorize only when the environment says so (TTY, NO_COLOR, TERM, FORCE_COLOR).
  tui.color = resolveColor(process.env, Boolean(process.stdout.isTTY))
  // Screen-reader mode (--screen-reader, HOUSTON_SCREEN_READER, the saved setting) and
  // reduced motion (HOUSTON_REDUCE_MOTION, the saved setting, or implied by the first).
  const a11y = resolveAccessibility({ screenReader: tui.screenReader }, process.env, getSettings())
  tui.screenReader = a11y.screenReader
  tui.reduceMotion = a11y.reduceMotion
  // Load highlight.js lazily (dynamic import) so it stays out of the module graph
  // that index.test.ts loads — only the real interactive path pulls it in.
  // `./syntax` itself carries no heavy deps (highlight.js is injected below), so
  // it's imported statically at the top; the dynamic wrapper bought no chunk split.
  // Loaded once the first prompt is drawn, not before it: nothing is highlighted
  // until a reply, plan or write preview arrives, and a bundled import finishes in the
  // same turn of the event loop it starts in, ahead of any keystroke or reply.
  let hljs: HljsLike | null = null
  const loadHighlighter = (): void => {
    import('highlight.js/lib/common').then(
      (m) => {
        hljs = m.default
      },
      (e) => log.warn(`syntax highlighting unavailable: ${String(e)}`)
    )
  }

  // Per-workspace composer history (Up/Down recall across restarts). Keyed by a
  // hash of the cwd so each project keeps its own history under userData.
  const histDir = join(getUserDataDir(), 'tui-history')
  const historyFileFor = (cwd: string): string =>
    join(histDir, `${createHash('sha1').update(cwd).digest('hex').slice(0, 16)}.txt`)
  let histFile = historyFileFor(tui.cwd)
  let history = parseHistory(safeRead(histFile))
  const persistHistory = (line: string): void => {
    history = appendHistory(line, history)
    try {
      mkdirSync(histDir, { recursive: true })
      // Write-then-rename so a concurrent session (or a crash mid-write) can't leave
      // a truncated/interleaved history file — rename is atomic on the same filesystem.
      const tmp = `${histFile}.${process.pid}.tmp`
      writeFileSync(tmp, serializeHistory(history), { mode: 0o600 })
      renameSync(tmp, histFile)
    } catch (e) {
      log.warn(`failed to persist TUI history: ${String(e)}`)
    }
  }

  const version = host.version ?? 'dev'
  // Remembered from the background update check so /doctor can report it without
  // a second network round trip.
  let latestUpdate: { latest: string; url: string; hint: string } | null = null
  const hint = upgradeHint(currentInstallMethod())

  // The user's own themes (~/.houston/themes/*.json), offered by /theme beside the
  // built-ins. Registered before anything resolves the saved theme.
  const userThemes = loadUserThemes(join(globalRulesDir(), 'themes'))
  setUserThemes(userThemes.themes)
  // Built-ins plus this workspace's own .houston/commands. The Tab completer only
  // ever knew the built-ins, so a project's commands were undiscoverable unless you
  // already knew their names. Loaded once; the menu redraws on every keystroke and
  // must not touch the disk.
  // The one project the git commands may act on: this session's folder.
  const gitDeps = { knownWorkspace: (ws: string) => ws === tui.cwd }
  let menuCommands: CommandSpec[] = [...COMMANDS]
  const loadMenuCommands = (cwd: string): void => {
    void loadSlashCommands(cwd)
      .then((custom) => {
        // A /cd since this load began: the newer folder's commands win.
        if (cwd !== tui.cwd) return
        // A project's own /commit (/push, /ship, /pr) runs instead of the built-in, so
        // the menu lists it rather than the built-in it replaces.
        const own = new Set(custom.map((c) => c.name.toLowerCase()))
        const builtins = COMMANDS.filter((c) => !(YIELDS_TO_CUSTOM.has(c.name) && own.has(c.name)))
        menuCommands = mergeWithBuiltins(builtins, custom).map((c) => ({
          name: c.name,
          description: c.description,
          ...(c.args ? { args: c.args } : {})
        }))
      })
      .catch(() => {
        /* no custom commands — the built-ins still list */
      })
  }
  loadMenuCommands(tui.cwd)
  // The connected MCP servers' prompts (/mcp__<server>__<prompt>): a server connects
  // with a turn, so they are read again (at most every few seconds) while `/mcp` is
  // being typed, and the menu redraws when they change.
  let mcpMenu: CommandSpec[] = []
  let mcpMenuAt = -Infinity
  const refreshMcpMenu = (redraw: () => void): void => {
    if (Date.now() - mcpMenuAt < 3000) return
    mcpMenuAt = Date.now()
    void workspaceMcpPromptCommands(tui.cwd, getSettings())
      .then((cmds) => {
        const next = cmds.map((c) => ({ name: c.name, description: c.description, ...(c.args ? { args: c.args } : {}) }))
        if (JSON.stringify(next) === JSON.stringify(mcpMenu)) return
        mcpMenu = next
        redraw()
      })
      .catch(() => {})
  }
  const allMenuCommands = (): CommandSpec[] => {
    if (!mcpMenu.length) return menuCommands
    const taken = new Set(menuCommands.map((c) => c.name.toLowerCase()))
    return [...menuCommands, ...mcpMenu.filter((c) => !taken.has(c.name.toLowerCase()))]
  }

  // A light terminal with no saved theme starts on the light theme. Asked before the
  // composer starts reading the keyboard, so the terminal's reply never lands in it.
  if (tui.color && !resolveTheme(getSettings().tuiTheme ?? '')) {
    const bg = await detectTerminalBackground({ input: process.stdin, output: process.stdout }, process.env)
    if (bg === 'light') tui.detectedTheme = 'light'
  }
  // The saved theme, else the detected background's: the theme the driver starts on
  // (and hands the adapter again on /theme), so nothing is drawn in the wrong one.
  const paint = makePainter(tui.color, resolveTheme(getSettings().tuiTheme ?? '') ?? tui.detectedTheme ?? 'default')
  // The MCP servers this folder's chats use: the user's own, plus a trusted folder's
  // project servers under their `proj-` ids, exactly as a run merges them. An
  // untrusted folder's servers are never offered or expanded.
  const chatMcpServers = async (): Promise<McpServerConfig[]> => {
    const s = getSettings()
    const trusted = await workspaceTrusted(tui.cwd, s.trustedFolders).catch(() => false)
    const servers = trusted
      ? mergeProjectMcpServers(s.mcpServers, (await loadProjectConfig(tui.cwd)).elevated.mcpServers, tui.cwd)
      : (s.mcpServers ?? [])
    return servers.filter((c) => c.enabled)
  }
  const chatMcpServerIds = async (): Promise<string[]> => (await chatMcpServers()).map((c) => c.id)
  // Typing `@` lists matching files under the composer, as `/` lists commands, and
  // agents (`@agent-`), line ranges (`@path#`) and MCP resources (`@server:`) too.
  const mentionFinder = makeMentionFinder({
    files: (q) => findFiles(tui.cwd, q),
    agents: async () => (await loadAgents(tui.cwd)).map((a) => ({ name: a.name, description: a.description })),
    resources: async () => connectedMcpResources(await chatMcpServers())
  })
  const mentionMenu = makeMentionMenuView(mentionFinder, paint as never)

  // ~/.houston/keybindings.json: read now, and again whenever it changes. What is
  // wrong with it is kept for the driver to say once the banner is up.
  let keybindingProblems: string[] = []
  let onKeybindingProblems: (() => void) | null = null
  const keybindings = createKeybindingStore({
    path: keybindingsPath(homedir()),
    report: (problems) => {
      keybindingProblems = problems
      onKeybindingProblems?.()
    }
  })

  const terminalIo = createTerminalIo({
    keybindings: () => keybindings.get(),
    shortcutHelp: () => shortcutLines(keysSection(HELP_TEXT), describeBindings(keybindings.get())),
    // Turn progress for the terminal itself (OSC 9;4, OSC 7501), per tuiProgress.
    progress: process.stdout.isTTY ? progressSupport(getSettings().tuiProgress, process.env) : null,
    // Painted with the composer's painter, so the menus follow /theme.
    menuFor: (line, redraw, menuPaint) => {
      if (line.startsWith('/mcp')) refreshMcpMenu(redraw)
      return (
        commandMenuView(line, allMenuCommands(), menuPaint as never) ??
        mentionMenu(line, redraw, menuPaint as never) ?? { rows: [], options: [] }
      )
    },
    paint,
    // Read live: an entry submitted this session must be recallable on the next
    // composer read, not just the ones loaded at launch.
    history: () => history,
    // A draft discarded unsent (Ctrl-C, Esc Esc) joins the same history, so Up
    // brings it back in this session and the next.
    remember: persistHistory,
    columns: () => process.stdout.columns || 80,
    // Ctrl-X Ctrl-E in the composer, same editor hand-off plan review uses.
    editText: (initial) => editInEditor(initial, 'MESSAGE.md'),
    // Read live, like the menu: the workspace's commands load after startup.
    completer: makeCompleter(
      mentionFinder,
      allMenuCommands,
      // `/cd` and `/add-dir` complete folder names, a link to a folder included.
      (partial) =>
        folderCompletions(partial, tui.cwd, homedir(), async (dir) =>
          Promise.all(
            (await readdir(dir, { withFileTypes: true })).map(async (e) => ({
              name: e.name,
              isDir:
                e.isDirectory() ||
                (e.isSymbolicLink() && (await stat(join(dir, e.name)).then((s) => s.isDirectory(), () => false)))
            }))
          )
        )
    ),
    // Read live, so /vim applies at the next prompt rather than the next launch.
    editorMode: () => (getSettings().tuiEditor === 'vim' ? 'vim' : 'emacs'),
    rows: () => process.stdout.rows || 24,
    // The transcript viewer's `v`: the same hand-off, read-only (the edit is dropped).
    viewText: async (text) => {
      if (!(process.env.VISUAL || process.env.EDITOR)) return false
      await editInEditor(text, 'TRANSCRIPT.md')
      return true
    }
  })
  const io = onFirstPrompt(terminalIo, () => {
    host.afterFirstPrompt?.()
    loadHighlighter()
  })

  // spawn_session + scheduled runs work in the TUI too: background sessions run
  // in-process (non-interactively) and schedules fire while the TUI is open.
  const sessions = wireTerminalSessionBackends({
    notify: (m) => io.out(paint(`\n· ${m}\n`, 'dim')),
    startScheduler: true
  })

  // The session's latest chat, for the worktree's come-back command.
  let lastConversationId: string | null = null
  // Ctrl-C is the TUI's own key (clear the composer, stop a turn), read from the
  // raw terminal, which never turns it into a SIGINT. So a SIGINT, like a SIGHUP or
  // SIGTERM, comes from outside (`kill -INT`, a supervisor): stop the runs, restore
  // the terminal and exit rather than die with the terminal modes still on.
  // A signal never removes the worktree (it may hold work, and there is no one to
  // ask): it says where the worktree is, then exits.
  // The exception is a `!command`: it runs in the foreground with the terminal back
  // in cooked mode (so a password prompt it opens works), and there Ctrl-C IS the
  // terminal's SIGINT, sent to the command and to Houston alike. It stops the
  // command, as in a shell, and must not take Houston down with it.
  const exitGuard = guardTerminalExit(['SIGHUP', 'SIGTERM', 'SIGINT'], {
    ignore: (sig) => sig === 'SIGINT' && userShellInForeground(),
    flush: async () => {
      await host.flush?.()
      if (sessionWt) process.stderr.write(keptWorktreeNote(sessionWt, lastConversationId))
    }
  })
  // Exiting would kill background sessions mid-run; finish them first (their
  // conversations are what a later /resume opens). Ctrl-C still force-quits.
  const waitForBackground = async (): Promise<void> => {
    const outstanding = sessions.pendingBackgroundSessions()
    if (outstanding === 0) return
    io.out(
      paint(
        `· waiting for ${outstanding} background session${outstanding === 1 ? '' : 's'} to finish (Ctrl-C to abandon)…\n`,
        'dim'
      )
    )
    await sessions.waitForBackgroundSessions()
  }
  let code = 1
  try {
    code = await runTui(tui, {
      getSettings,
      version,
      // Exiting now would kill background sessions mid-run; finish them first, before
      // the farewell, so "Bye." is the last line rather than above the wait.
      beforeExit: () => waitForBackground(),
      // /doctor: probe on demand, reusing whatever the update check already found
      // rather than making the report wait on the network.
      // Roll a turn's writes back: the snapshots exist for every write already,
      // the terminal just had no way to reach them.
      checkpoint: {
        info: (conversationId) => getConversationCheckpoint(conversationId),
        undo: (runId) => restoreCheckpoint(runId),
        redo: (runId) => reapplyCheckpoint(runId)
      },
      // /rewind: the same engine as the desktop app's Rewind menu.
      // /open-in-app: the chat as a houston://chat/<id> link, through the OS's URL
      // handler (an argv array, never a shell string), like `houston open --chat`.
      openInApp: async (id) => {
        const { cmd, args } = urlOpener(process.platform, chatDeepLink(id))
        await launchDetached(cmd, args)
      },
      // The desktop app's suggested next message (agent/drain.ts uses the same helper),
      // when suggestNextPrompt is on.
      chatAssist: {
        suggest: (conversationId, providerId, model, onSuggestion) =>
          void maybeSuggestNext({ conversationId, providerId, model, onSuggestion })
      },
      rewind: {
        preview: (conversationId, turn, mode, text) => previewRewind(conversationId, turn, mode, text),
        apply: (conversationId, turn, mode, text) => rewindConversation(conversationId, turn, mode, text),
        undo: (conversationId) => undoRewind(conversationId)
      },
      // The setup menu's probe of local servers and added endpoints: a host that
      // doesn't answer quickly is reported as not running rather than holding up
      // the menu (the SDK's own retries can take far longer).
      listModels: (provider) => withTimeout(listModels(provider), HOST_PROBE_MS),
      // Read from the repository's HEAD file, so drawing the status line runs no git.
      // Only a HEAD the file can't answer for asks git: symbolic-ref names the branch
      // (even an unborn one) and fails on a detached HEAD or outside a repository,
      // where the status line shows no branch.
      gitBranch: () => {
        const fromFile = readHeadBranch(tui.cwd)
        if (fromFile !== undefined) return fromFile
        return runGitCapture(['symbolic-ref', '--short', '-q', 'HEAD'], tui.cwd).then((head) =>
          head.ok ? head.stdout.trim() || null : null
        )
      },
      writeExport: (path, content) => writeExportFile(tui.cwd, path, content),
      // /import: the desktop's parser and size cap; the chat always lands in this
      // folder, never one the file names. Model and provider fall back to the session's.
      importChat: (path) =>
        importChatFile(tui.cwd, path, {
          save: (data, workspace) => {
            const selected = getSettings().selected
            return importConversation(data, {
              workspace,
              providerId: selected?.providerId ?? '',
              model: selected?.model ?? ''
            })
          }
        }),
      // /commit, /push, /ship, /pr: the Changes view's and the PR chip's own handlers,
      // with this session's folder as the one project they may touch.
      git: {
        tree: () => collectWorkingTreeChanges(tui.cwd),
        sync: () => branchSyncFor(tui.cwd, gitDeps),
        suggest: (conversationId) => suggestCommitMessage(tui.cwd, conversationId, gitDeps),
        commit: (message) => commitAll(tui.cwd, message, gitDeps),
        push: () => pushBranch(tui.cwd, gitDeps),
        pr: () => lookupPr(tui.cwd, gitDeps)
      },
      // /changes: the desktop Changes view's loaders and its revert, for this folder.
      changes: {
        load: async (scope, conversationId) => {
          if (scope === 'tree') {
            const c = await collectWorkingTreeChanges(tui.cwd)
            return { isRepo: c.isRepo, branch: c.branch, files: c.files, added: c.added, removed: c.removed }
          }
          const c = await collectChatChanges(conversationId ?? '', scope)
          return { isRepo: true, branch: null, files: c.files, added: c.added, removed: c.removed, unavailable: c.unavailable }
        },
        revert: (req) =>
          revertChange(
            { ...req, workspace: tui.cwd },
            {
              runActive: (id) => activeRunForConversation(id) !== null,
              knownWorkspace: (ws) => ws === tui.cwd
            }
          )
      },
      doctor: async () => terminalDoctorFacts(tui.cwd, version, tui.color, latestUpdate),
      runUserShell: (command, onOutput) => runUserShell(tui.cwd, command, onOutput),
      ...(userThemes.errors.length ? { themeErrors: userThemes.errors } : {}),
      // The custom status line: the user's command, in their shell like `!`.
      runStatusLine: (command, input, o) => captureUserShell(tui.cwd, command, { ...o, input }),
      // A project's own status line runs only once the folder is trusted.
      projectStatusLine: async () => {
        const config = (await loadProjectConfig(tui.cwd)).elevated.statusLine ?? null
        return { config, trusted: config ? await workspaceTrusted(tui.cwd, getSettings().trustedFolders) : false }
      },
      generateTitle: (conversationId, providerId, model, onTitle) =>
        void maybeGenerateTitle({ conversationId, providerId, model, onTitle }),
      saveMemory: (scope, text) => saveMemory(tui.cwd, scope, text),
      memoryStore: () => memoryStore({ workspace: tui.cwd }),
      backgroundSessions: () => sessions.backgroundSessions(),
      // A chat a background session of this process, or another Houston process, is writing.
      chatRunning: (id) => activeRunForConversation(id) !== null || conversationRunningElsewhere(id) !== null,
      backgroundTasks: {
        shells: () => listShells(),
        shellTail: (id, maxLines) => shellTail(id, maxLines),
        // `user`: the agent hears of it with the next message rather than being woken.
        killShell: (id) => killShell(id, { by: 'user' }),
        stopSubagent: (runId, recordId) => stopSubagent(runId, recordId)
      },
      proposals: {
        list: (conversationId) => {
          const conv = getConversation(conversationId)
          if (!conv) return []
          return proposalsIn(conv.messages).map((p) => ({
            callId: p.callId,
            title: p.args.title,
            prompt: p.args.prompt,
            ...(conv.proposals?.[p.callId] ? { status: conv.proposals[p.callId].status } : {})
          }))
        },
        start: async (conversationId, callId, policy) => {
          const { result } = await startProposal(
            { conversationId, callId, approvalPolicy: policy },
            hostProposalDeps()
          )
          return { conversationId: result.conversationId, title: result.title }
        },
        decide: (conversationId, callId, status) => {
          decideProposal({ conversationId, callId, status }, hostProposalDeps())
        }
      },
      sideChat: terminalSideChat(),
      takeLegacyRulesNotice: () => takeLegacyRulesTerminalNotice(() => legacyRulesNoticeApplies()),
      // Once per upgrade, from the terminal's own record (the app keeps its own).
      takeWhatsNew: () => (version === 'dev' ? null : takeTerminalWhatsNew(version)),
      // Wake the session when background work it started finishes at an idle composer.
      wake: {
        register: (tryWake) =>
          setWakeHost({ enabled: () => getSettings().backgroundWake !== false, start: tryWake }),
        take: (id) => {
          clearChildReportFlag(id)
          const note = wakeNote(takeBackgroundEvents(id), takeChildReports(id))
          return note ? { content: note.content, ...(note.taintSource ? { taintSource: note.taintSource } : {}) } : null
        }
      },
      checkUpdate: async () => {
        // The session never waits on this, so it can afford a slow network.
        const found = await checkForUpdate(version, { timeoutMs: INTERACTIVE_UPDATE_TIMEOUT_MS })
        latestUpdate = found ? { latest: found.latest, url: found.url, hint: hint.fix } : null
        return found ? { ...found, hint: hint.line } : null
      },
      // Real terminal width (re-read each turn) so status-line truncation and
      // markdown wrapping track the actual terminal, not a hardcoded 80 columns.
      columns: () => process.stdout.columns || 80,
      startRun,
      resolveApproval,
      resolveQuestion,
      resolvePlan,
      resolveElicitation,
      cancelRun,
      setRunPolicy,
      setRunEffort,
      steerRun,
      unsteerRun,
      // Each chat's unsent draft, one 0600 file per chat under userData.
      drafts: createDraftStore(join(getUserDataDir(), 'tui-drafts'), { warn: (m) => log.warn(m) }),
      backgroundShells: (runId) => backgroundForegroundShells(runId),
      editText: (initial) => editInEditor(initial),
      editFile: editFileInEditor,
      keybindings: {
        path: keybindingsPath(homedir()),
        ensureFile: () => ensureKeybindingsFile(keybindingsPath(homedir())),
        reload: () => keybindings.reload(),
        problems: () => keybindings.problems(),
        takeProblems: () => {
          const out = keybindingProblems
          keybindingProblems = []
          return out
        },
        onProblems: (cb) => {
          onKeybindingProblems = cb
        },
        count: () => BINDING_CONTEXTS.reduce((n, ctx) => n + keybindings.get()[ctx].size, 0)
      },
      // A message's `@path#20-45`, `@server:uri` and `@agent-<name>`, filled in at send.
      expandMentions: async (text, { confirm, addDirs }) => {
        const s = getSettings()
        const [agents, mcpServers] = await Promise.all([
          loadAgents(tui.cwd).then((list) => list.map((a) => a.name)).catch(() => [] as string[]),
          chatMcpServerIds().catch(() => [] as string[])
        ])
        return expandMessageMentions(text, {
          workspace: tui.cwd,
          roots: [tui.cwd, ...(s.additionalRoots ?? []), ...addDirs],
          agents,
          mcpServers,
          confirm
        })
      },
      persistHistory,
      // /copy: the platform's clipboard helper when this is a local session (never
      // over SSH, where OSC 52 is the way to the user's own clipboard).
      copyText: (text) => writeClipboardText(text),
      // /cd: the command menu and composer history are per folder, so they follow it.
      onCwdChange: (cwd) => {
        menuCommands = [...COMMANDS]
        loadMenuCommands(cwd)
        // The MCP prompts are the new folder's servers': read them again on next use.
        mcpMenu = []
        mcpMenuAt = -Infinity
        histFile = historyFileFor(cwd)
        history = parseHistory(safeRead(histFile))
      },
      // /export: the transcript redacter, with this install's stored secrets read fresh.
      secretRedactor: () => createSecretRedactor(collectSecrets()),
      // /usage: the desktop usage view's report, summed locally from the saved chats.
      usageReport: () => computeUsageReport(),
      // /scorecard: the desktop's loop scorecard, aggregated locally from the saved chats.
      scorecard: (groupBy) => computeScorecard(groupBy),
      clipboardImage: () => {
        const img = readClipboardImage()
        if (!img) return { error: `no image on the clipboard (${noClipboardHint(process.platform)})` }
        if (exceedsImageSizeLimit(img.data)) return { error: 'that image is too large' }
        return { image: { mediaType: img.mediaType, data: img.data } }
      },
      loadImage: (p) => {
        const mediaType = mediaTypeForImagePath(p)
        if (!mediaType || !isSupportedImageType(mediaType)) {
          return { error: `unsupported image type (use ${SUPPORTED_IMAGE_TYPES.join(', ')})` }
        }
        try {
          const data = readFileSync(isAbsolute(p) ? p : join(tui.cwd, p)).toString('base64')
          if (exceedsImageSizeLimit(data)) return { error: 'image is too large' }
          return { image: { mediaType, data } }
        } catch (e) {
          // `missing` lets a pasted path that names no file paste as plain text.
          const code = (e as NodeJS.ErrnoException).code
          const missing = code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR'
          return { error: `could not read ${p}`, ...(missing ? { missing } : {}) }
        }
      },
      capabilities: async () => {
        const s = getSettings()
        const [skills, agents] = await Promise.all([loadSkills(tui.cwd), loadAgents(tui.cwd)])
        return {
          skills: skills.map((k) => ({ name: k.name, detail: k.description })),
          agents: agents.map((a) => ({ name: a.name, detail: a.description })),
          mcp: (s.mcpServers ?? []).map((m) => ({ name: m.name ?? m.id, detail: m.id })),
          hooks: (s.hooks ?? []).map((h) => ({ name: h.event, detail: `${h.matcher} → ${h.command}` }))
        }
      },
      // Custom slash commands from the workspace's .houston/commands (for /<name>).
      commands: () => loadSlashCommands(tui.cwd),
      // The connected MCP servers' prompts, as /mcp__<server>__<prompt>.
      mcpPrompts: {
        commands: () => workspaceMcpPromptCommands(tui.cwd, getSettings()),
        fetch: (server, prompt, args) => workspaceMcpPromptFetch(tui.cwd, getSettings())(server, prompt, args)
      },
      // On-demand context compaction for the /compact command.
      compact: (id, providerId, model, opts) => compactConversationNow(id, providerId, model, opts),
      // The rewind picker's "Summarize from here" / "Summarize up to here".
      summarize: (id, providerId, model, part, opts) => summarizeConversationPart(id, providerId, model, part, opts),
      // Settings editing for /hooks and /mcp (writes the shared settings.json, 0600).
      updateSettings: (patch) => {
        updateSettings(patch)
      },
      // /permissions: this session's denials, and "allow this" through the same
      // rule-building and save path as an approval prompt's "Always allow".
      recentDenials: () => listRecentDenials(),
      allowRecentDenial: (id) => {
        const r = allowRulesForDenial(id, getSettings().permissionRules ?? [])
        if (!r) return null
        for (const rule of r.rules) addPermissionRule(rule)
        forgetDenial(id)
        return { added: r.rules, deniedByRule: r.deniedByRule }
      },
      // Live connection badges + OAuth sign-in/out for /mcp. Sign-in runs the full
      // interactive flow (discovery, registration, browser, exchange) and persists
      // the tokens through the wired host store.
      mcpStatuses: () => getMcpStatuses(),
      // Read-only MCP Registry browsing for /mcp search and /mcp add-from-registry.
      mcpRegistry: { search: searchMcpRegistry, get: getMcpRegistryServer },
      // /mcp reconnect: the user's own servers from settings (the manager reads their
      // header and env values from the secret store itself).
      mcpReconnect: (ids) => reconnectMcpServers(getSettings().mcpServers ?? [], ids),
      // /permissions: every tier the gate reads, as Settings > Permissions shows them.
      permissionPolicy: () => describePermissionPolicy(tui.cwd, defaultPolicyDeps(folderTrustFor)),
      ruleUsage: () => getRuleUsage(),
      ...(canStoreMcpOAuth()
        ? {
            mcpOAuth: {
              login: async (server: McpServerConfig, onStatus: (m: string) => void) => {
                const tokens = await runMcpOAuthFlow(server.url ?? '', { onStatus })
                setMcpOAuth(server.id, tokens)
              },
              logout: (serverId: string) => setMcpOAuth(serverId, null)
            }
          }
        : {}),
      canStoreHeaderSecrets: canPersistHeaderSecrets(),
      // In-session API-key entry for /login. Writes through the host's key store
      // (safeStorage on the desktop, cli-credentials.json on the CLI); absent only
      // if no writable store was wired, which disables /login gracefully.
      ...(canSetKey() ? { setKey: (id: string, key: string) => setProviderKey(id, key) } : {}),
      // /schedule and /loop: the same scheduler service (and schedules.json) the
      // agent's schedule tools and the desktop's Scheduled runs page use.
      schedules: sessions.scheduler,
      ...(canRemoveKey() ? { removeKey: (id: string) => removeProviderKey(id) } : {}),
      // /model refresh: a cloud provider's listing can take a while, so it gets far
      // longer than the setup menu's quick probe above.
      fetchModels: (provider) => withTimeout(listModels(provider), MODEL_FETCH_MS),
      isMac: process.platform === 'darwin',
      settingsPath: () => join(getUserDataDir(), 'settings.json'),
      // /status: what only the host knows. The network state is this chat's own
      // grants, read from the same in-memory store the loop seeds each turn from.
      statusFacts: async (conversationId) => {
        const managedPath = resolveManagedPolicyPath()
        const managed = existsSync(managedPath)
          ? { path: managedPath, rules: (await loadManagedPolicy(managedPath)).permissionRules.length }
          : null
        const o = conversationId ? overrideForConversation(conversationId) : null
        return {
          installMethod: currentInstallMethod(),
          sandbox: sandboxStatus(),
          egressMode: resolveEgressMode(getSettings().sandboxEgress),
          network: o
            ? {
                shellGranted: o.shellNetworkGranted,
                shellDecided: o.shellNetworkDecided,
                hosts: o.networkHosts.size,
                shellHosts: o.egressHosts.size
              }
            : null,
          managed
        }
      },
      // /feedback: the desktop's Help > Report an Issue text. The doctor probe runs
      // against the profile folder, not the project, so no project path reaches it,
      // and the redacter runs over it anyway before the user sees it.
      issueReport: {
        body: () =>
          redactSecrets(
            issueReportBody(gatherDoctorFacts(getUserDataDir(), { version, update: null })),
            collectSecrets()
          ),
        url: (body) => (body === null ? ISSUES_URL : issueReportUrl(ISSUES_URL, body)),
        open: (url) => openWithSystemHandler(url),
        // Shown on screen only, never put in the report: the log can name your folders.
        logPath: () => {
          try {
            return logFilePath()
          } catch {
            return null
          }
        }
      },
      io,
      highlightHtml: (lang, codeStr) => (hljs ? highlightToHtml(hljs, lang, codeStr) : null),
      persist: {
        // A chat started in the session's worktree records it, as the desktop app's
        // worktree chats do, so the app shows its branch and cleans it up the same way.
        create: (input) => {
          const conv = createConversation({
            ...input,
            ...(sessionWt && input.workspace === sessionWt.path ? { worktree: conversationWorktree(sessionWt) } : {})
          })
          lastConversationId = conv.id
          return conv
        },
        setMessages: (id, messages) => {
          lastConversationId = id
          setMessages(id, messages)
        },
        // Keep the chat's stored settings current after a `/model`, `/reasoning` or
        // `/approval` change (the GUI's per-send updateConversationMeta counterpart).
        setSettings: (id, patch) => updateConversationMeta(id, patch),
        // Recent conversations for this folder, newest first, for the `/resume` picker,
        // marked with the desktop app's unread state (read fresh each time, and only
        // read: the app owns that file and would overwrite a write from here).
        list: (workspace) =>
          resumeEntries(
            listConversations().filter((c) => c.workspace === workspace),
            RESUME_LIMIT
          ),
        search: (workspace, query) =>
          resumeEntries(
            searchConversations(query).filter((c) => c.workspace === workspace),
            RESUME_LIMIT
          ),
        // The picker's Ctrl-A scope: every folder's chats, each with its folder.
        listAll: () => resumeEntries(listConversations(), RESUME_ALL_LIMIT),
        searchAll: (query) => resumeEntries(searchConversations(query), RESUME_ALL_LIMIT),
        fork: (id) => {
          const forked = forkConversation(id)
          return forked ? { id: forked.id } : null
        },
        // The desktop's fork from a message.
        forkAt: (id, point) => {
          const forked = forkConversationAt(id, point)
          return forked ? { id: forked.id } : null
        },
        // Read from the chat itself, so a chat outside the folder's newest 20 (or in
        // another folder) still shows its title. Asked on every pass of the prompt loop,
        // so only the header: this process's own chat answers without reading its file.
        title: (id) => peekConversationHeader(id)?.title,
        pin: (id, pinned) => organizeConversation(id, { pinned }),
        archive: (id) => organizeConversation(id, { archived: true }),
        // /cd: the chat now lives in the new folder, for the app's sidebar and /resume.
        setWorkspace: (id, workspace) => setConversationWorkspace(id, workspace),
        // The desktop sidebar's rename: marks the title as chosen, so it is never
        // replaced by a generated one.
        rename: (id, title) => organizeConversation(id, { title }),
        // The desktop app's delete: a live run, shells and queue stop too, and the
        // worktree goes only when the user chose that (or it holds nothing).
        remove: (id, choice) =>
          choice ? deleteChat(id, choice.plan, choice.removeWorktree) : stopAndDeleteConversation(id),
        planDelete: (id) => planChatDelete(id),
        get: (id) => {
          const conv = getConversation(id)
          return conv
            ? {
                messages: conv.messages,
                title: conv.title,
                workspace: conv.workspace,
                providerId: conv.providerId,
                model: conv.model,
                ...(conv.reasoningEffort ? { reasoningEffort: conv.reasoningEffort } : {}),
                ...(conv.approvalPolicy ? { approvalPolicy: conv.approvalPolicy } : {})
              }
            : null
        }
      }
    })
    // Normally done before the farewell (beforeExit); here too in case the TUI left
    // without it.
    await waitForBackground()
  } catch (e) {
    process.stderr.write(`Fatal: ${(e as Error).message}\n`)
  } finally {
    // Runs, shells and servers stop first: a dev server left running in the worktree
    // must not hold it while it is removed.
    await exitGuard.run()
    if (sessionWt) {
      const wt = sessionWt
      try {
        await finishSessionWorktree(wt, {
          out: (s) => io.out(s),
          ask: (prompt) => io.readLine(prompt, { discardPending: true }),
          dim: (s) => paint(s, 'dim'),
          conversationId: lastConversationId,
          detach: (w) => detachWorktreeChats(w)
        })
      } catch (e) {
        log.warn(`worktree exit step failed: ${String(e)}`)
        process.stderr.write(keptWorktreeNote(wt, lastConversationId))
      }
    }
    exitGuard.dispose()
  }
  return code
}

/** The stderr lines that say a session's worktree was kept and how to come back. */
function keptWorktreeNote(wt: SessionWorktree, conversationId: string | null): string {
  const path = stripControlChars(wt.path)
  return `· kept the worktree at ${path} (branch ${wt.branch})\n  come back with: ${stripControlChars(
    comeBackCommand(wt.path, conversationId)
  )}\n`
}

/** Point every chat that ran in a removed worktree back at its repository. */
function detachWorktreeChats(wt: { path: string; repoRoot: string }): void {
  for (const c of listConversations()) {
    if (c.worktree?.path === wt.path) detachConversationWorktree(c.id, wt.repoRoot)
  }
}

/**
 * Settle the folder a terminal session runs in, for `-w` and `--resume`: create the
 * session's worktree (and move the session into it), or open a resumed worktree
 * chat in its worktree. Returns the created worktree (null when none), or the exit
 * code when it couldn't be created. Says what it did on stderr.
 */
async function startInWorktree(opts: {
  cwd: string
  worktree?: { name?: string }
  resumeId?: string
}): Promise<SessionWorktree | null | number> {
  if (opts.worktree) {
    const setup = await createSessionWorktree(opts.cwd, opts.worktree.name)
    if (!setup.ok) {
      process.stderr.write(`${stripControlChars(setup.error)}\n`)
      return setup.code
    }
    opts.cwd = setup.worktree.path
    process.stderr.write(
      `· working in a new worktree: ${stripControlChars(setup.worktree.path)} (branch ${setup.worktree.branch})\n`
    )
    return setup.worktree
  }
  if (opts.resumeId) {
    const conv = peekConversation(opts.resumeId)
    const folder = resumeWorktreeFolder(conv, opts.cwd)
    if (folder) {
      opts.cwd = folder
      process.stderr.write(`· opening the chat in its worktree: ${stripControlChars(folder)}\n`)
      return null
    }
    // A chat saved in another folder runs there: its tools, rules and trust are that
    // folder's, as when the desktop app opens it.
    const home = resumeChatFolder(conv, opts.cwd)
    if (home) {
      opts.cwd = home
      process.stderr.write(`· opening the chat in its folder: ${stripControlChars(home)}\n`)
    }
  }
  return null
}

/**
 * Hand the first SIGINT / SIGTERM / SIGHUP to `onFirst` so the client can stop its
 * runs cleanly (Node's default would kill the process and skip every cleanup, while
 * the agent's commands, each in its own process group, kept running). A second
 * signal stops the commands and exits at once. Returns the unsubscribe.
 */
export function watchTerminationSignals(
  onFirst: (signal: HeadlessSignal) => void,
  proc: Pick<NodeJS.Process, 'on' | 'off' | 'exit'> = process
): () => void {
  let seen = false
  const handlers = HEADLESS_SIGNALS.map((signal) => {
    const handler = (): void => {
      if (seen) {
        killAllShells()
        proc.exit(HEADLESS_SIGNAL_EXIT[signal])
        return
      }
      seen = true
      onFirst(signal)
    }
    proc.on(signal, handler)
    return [signal, handler] as const
  })
  return () => {
    for (const [signal, handler] of handlers) proc.off(signal, handler)
  }
}

/**
 * Call `onClosed` once when `stream` errors: the reader of a piped stdout went away
 * (EPIPE), or the stream otherwise can't be written. Without a listener the error is
 * uncaught and the process dies on it with no cleanup. Returns the unsubscribe; the
 * listener stays to absorb any later error until then.
 */
export function watchOutputClosed(
  stream: Pick<NodeJS.EventEmitter, 'on' | 'off'>,
  onClosed: (err: Error) => void
): () => void {
  let closed = false
  const listener = (err: Error): void => {
    if (closed) return
    closed = true
    onClosed(err)
  }
  stream.on('error', listener)
  return () => void stream.off('error', listener)
}

/**
 * Wait for the background sessions a run spawned, unless `stopped` settles first (a
 * termination signal: the sessions are then stopped by the caller's cleanup rather
 * than awaited). Says on `write` how many it waits for. Returns whether it was stopped.
 */
export async function waitForBackgroundSessionsUnless(
  sessions: { pendingBackgroundSessions: () => number; waitForBackgroundSessions: () => Promise<void> },
  stopped: Promise<unknown>,
  write: (s: string) => void
): Promise<boolean> {
  const outstanding = sessions.pendingBackgroundSessions()
  if (outstanding === 0) return false
  write(`· waiting for ${outstanding} background session${outstanding === 1 ? '' : 's'} to finish…\n`)
  return Promise.race([sessions.waitForBackgroundSessions().then(() => false), stopped.then(() => true)])
}

/**
 * The schedule daemon: fire scheduled runs while no Houston window or terminal session
 * is open, as background sessions (approvals declined, as for any terminal-hosted
 * background session). Runs until a signal stops it. One per profile (a pid file), and
 * it leaves firing to the desktop app while that is open (see scheduleDaemon.ts).
 * Returns the exit code: 0 when another daemon already runs.
 */
export async function runScheduleDaemonEntry(
  host: TerminalHost & {
    /** Ends the daemon without a signal (tests). */
    signal?: AbortSignal
    /** Signals to stop on; the default is SIGHUP, SIGTERM and SIGINT. */
    proc?: SignalProcess
    out?: (s: string) => void
    /** Whether the desktop app's scheduler is up (tests). */
    appRunning?: () => boolean
    /** The clock that tells a wake from sleep (tests). */
    now?: () => number
  } = {}
): Promise<number> {
  const out = host.out ?? ((s: string) => void process.stdout.write(s))
  const held = holdPidFile(daemonPidPath())
  if (!held.ok) {
    out(`The schedule daemon is already running (pid ${held.pid}).\n`)
    return 0
  }
  const appRunning = host.appRunning ?? (() => appSchedulerRunning())
  const justWoke = wakeDetector(POLL_MS, host.now)
  let deferring = false
  const backends = wireTerminalSessionBackends({
    startScheduler: true,
    notify: (m) => log.info(`schedule daemon: ${m}`),
    shouldFire: () => {
      // After sleep the app's marker can look stale until its heartbeat catches up:
      // leave this one poll to the app (see wakeDetector).
      if (justWoke()) {
        log.info('schedule daemon: woke from sleep; checking again at the next poll')
        return false
      }
      const app = appRunning()
      if (app !== deferring) {
        deferring = app
        log.info(app ? 'schedule daemon: the desktop app is open; leaving scheduled runs to it' : 'schedule daemon: firing scheduled runs')
      }
      return !app
    }
  })
  log.info(`schedule daemon${host.version ? ` ${host.version}` : ''} started (pid ${process.pid})`)
  out(`Houston schedule daemon running (pid ${process.pid}). Stop it with Ctrl-C.\n`)

  let stop: () => void = () => {}
  const stopped = new Promise<void>((resolve) => (stop = resolve))
  host.signal?.addEventListener('abort', () => stop(), { once: true })
  // The scheduler's timers don't hold the process open; this does, until stopped.
  const keepAlive = setInterval(() => {}, 1 << 30)
  const cleanup = installSignalCleanup(
    async () => {
      stop()
      backends.scheduler.stop()
      // Runs in flight record that they were stopped; then their commands and servers go.
      await stopLiveRuns()
      killAllShells()
      disconnectAllMcp()
      await lspManager.stopAll()
      held.release()
    },
    {
      signals: ['SIGHUP', 'SIGTERM', 'SIGINT'],
      ...(host.proc ? { proc: host.proc } : {}),
      beforeSignalExit: async () => {
        flushRuleUsage()
        await host.flush?.()
      },
      onSignal: (sig) => log.info(`schedule daemon: received ${sig}; stopping`)
    }
  )
  try {
    await stopped
    await cleanup.run()
  } finally {
    clearInterval(keepAlive)
    cleanup.dispose()
    held.release()
  }
  log.info('schedule daemon stopped')
  return 0
}

/** Run the one-shot headless client to completion. Returns the exit code. */
export async function runHeadlessEntry(headless: HeadlessOptions, opts: TerminalHost = {}): Promise<number> {
  // Choose the sandbox backend alongside the rest of the start (an asynchronous spawn
  // on Linux); the run awaits it rather than blocking on a synchronous probe.
  void prepareSandbox()
  // spawn_session works headless too: children run concurrently in this process
  // and are awaited below so the one-shot exit doesn't kill them mid-run. The
  // scheduler backend is wired without starting timers — a headless run can
  // create/list/cancel schedules, which then fire in a long-lived host (GUI/TUI).
  const sessions = wireTerminalSessionBackends({
    notify: (m) => process.stderr.write(process.stderr.isTTY ? filterTerminalOutput(`· ${m}\n`) : `· ${m}\n`),
    startScheduler: false
  })
  // The update check runs alongside the task and is never waited for: its answer is
  // printed after the run only if it is already in (it is cached for a day, so it
  // usually is), and process exit does not wait on a fetch still in flight.
  const pendingUpdate: { found: UpdateAvailable | null } = { found: null }
  if (
    opts.version &&
    headlessUpdateNoticeAllowed(headless.json, Boolean(process.stderr.isTTY), process.env)
  ) {
    void checkForUpdate(opts.version)
      .then((found) => {
        pendingUpdate.found = found
      })
      .catch(() => {
        /* a failed update check is a non-event */
      })
  }
  // -w: a one-shot run in a fresh worktree keeps it (the run's result is in it). A
  // bad flag value is runHeadless's to report, before any worktree is made.
  let runWt: SessionWorktree | null = null
  if (!headless.usageError) {
    const wt = await startInWorktree(headless)
    if (typeof wt === 'number') return wt
    runWt = wt
    if (runWt) headless.createdWorktree = { path: runWt.path, branch: runWt.branch }
  }
  let code = 1
  let interrupted = false
  // stdout's reader went away (`houston -p ... | head -1`): nothing more can be written
  // there, so the run is stopped the way a signal stops it, as SIGPIPE (exit 141),
  // rather than the write error killing the process with no cleanup.
  let outputClosed = false
  let onOutputClosed: (() => void) | undefined
  const stopWatchingOutput = watchOutputClosed(process.stdout, (e) => {
    outputClosed = true
    log.info(`headless: stdout closed (${(e as NodeJS.ErrnoException).code ?? e.message}); stopping`)
    onOutputClosed?.()
  })
  // Whether the run got as far as starting: a launch refused before that (a missing
  // file, an empty prompt, no usable model) leaves no worktree behind.
  let runStarted = false
  // Watches for a signal once the run is over, while its background sessions finish.
  let stopWatching: (() => void) | undefined
  try {
    code = await runHeadless(headless, {
      getSettings,
      startRun: (...args) => {
        runStarted = true
        return startRun(...args)
      },
      resolveApproval,
      resolveQuestion,
      resolvePlan,
      resolveElicitation,
      cancelRun,
      onSignal: (handler) => {
        const stop = (signal: HeadlessSignal): void => {
          interrupted = true
          handler(signal)
        }
        const unwatch = watchTerminationSignals(stop)
        onOutputClosed = () => stop('SIGPIPE')
        if (outputClosed) onOutputClosed()
        return () => {
          unwatch()
          onOutputClosed = undefined
        }
      },
      // On a terminal, the answer and the progress lines are text the model and its
      // tools wrote, so they pass the TUI's output filter: no escape in them can drive
      // the terminal. Piped output stays byte-exact for the script reading it. Nothing
      // is written once the reader has gone.
      out: (s) => {
        if (!outputClosed) process.stdout.write(process.stdout.isTTY ? filterTerminalOutput(s) : s)
      },
      err: (s) => process.stderr.write(process.stderr.isTTY ? filterTerminalOutput(s) : s),
      readStdin: readAllStdin,
      readStdinLines,
      // Awaits the launch-time probe, so the answer is the one the run's commands get.
      sandboxStatus: async () => {
        await prepareSandbox()
        return sandboxStatus()
      },
      ...(opts.version ? { version: opts.version } : {}),
      // Persist headless runs as conversations (shared with the TUI/GUI) so
      // --continue / --resume and an interactive `-i` handoff can pick them up.
      session: {
        load: ({ workspace, id }) => {
          const conv = id
            ? getConversation(id)
            : (() => {
                const meta = listConversations()
                  .filter((c) => c.workspace === workspace)
                  .sort((a, b) => b.updatedAt - a.updatedAt)[0]
                return meta ? getConversation(meta.id) : null
              })()
          return conv
            ? {
                id: conv.id,
                messages: conv.messages,
                providerId: conv.providerId,
                model: conv.model,
                ...(conv.reasoningEffort ? { reasoningEffort: conv.reasoningEffort } : {})
              }
            : null
        },
        create: (input) =>
          createConversation({
            ...input,
            ...(runWt && input.workspace === runWt.path ? { worktree: conversationWorktree(runWt) } : {})
          }),
        setMessages,
        // Keep a resumed conversation's stored model and effort in step with what this
        // run actually used, so usage attribution and a GUI re-open don't diverge.
        setSettings: (id, patch) => updateConversationMeta(id, patch),
        // --name: a chosen title, never replaced by a generated one.
        rename: (id, title) => organizeConversation(id, { title })
      }
    })
    // Don't let the one-shot exit tear down sessions the run spawned; their
    // conversations persist, so a later --resume can pick each one up. An
    // interrupted run doesn't wait on them: the signal asked Houston to stop, and a
    // signal during the wait stops them the same way.
    if (!interrupted) {
      let onSignal!: (signal: HeadlessSignal) => void
      const signalled = new Promise<HeadlessSignal>((r) => (onSignal = r))
      stopWatching = watchTerminationSignals((signal) => {
        interrupted = true
        code = HEADLESS_SIGNAL_EXIT[signal]
        process.stderr.write(`· interrupted (${signal}), stopping the background sessions\n`)
        onSignal(signal)
      })
      await waitForBackgroundSessionsUnless(sessions, signalled, (s) => process.stderr.write(s))
    }
    if (pendingUpdate.found && opts.version && !interrupted) {
      process.stderr.write(
        formatHeadlessUpdateNotice(pendingUpdate.found, opts.version, upgradeHint(currentInstallMethod()).line)
      )
    }
  } catch (e) {
    process.stderr.write(`Fatal: ${(e as Error).message}\n`)
  } finally {
    // Interrupted: background sessions the run spawned are not waited for, so stop
    // them here rather than let the exit cut them off mid-step.
    if (interrupted) await stopLiveRuns()
    killAllShells()
    disconnectAllMcp()
    await lspManager.stopAll()
    if (runWt && !runStarted) await dropUnusedRunWorktree(runWt)
    stopWatching?.()
    stopWatchingOutput()
  }
  return code
}

/** Remove a `-w` worktree a refused launch made, when it holds nothing (it never ran). */
async function dropUnusedRunWorktree(wt: SessionWorktree): Promise<void> {
  const work = await worktreeWork(wt)
  if (!work || work.dirty || work.commits > 0) return
  const res = await removeWorktree(wt, { branch: 'force' })
  if (res.removed) {
    process.stderr.write(`· removed the unused worktree ${stripControlChars(wt.path)} and its branch ${stripControlChars(wt.branch)}\n`)
  }
}

/** Settles when `signal` aborts (at once when it already has). */
function abortedPromise(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((r) => signal.addEventListener('abort', () => r(), { once: true }))
}

/**
 * Point `process.stdout.write` at stderr and return the real stdout writer. In ACP
 * mode stdout is the protocol channel, so anything else that writes there (a stray
 * `console.log` in a dependency, a library banner) would corrupt the stream. The
 * global `console` writes through the same stream object, so this covers it too.
 */
export function reserveStdoutForProtocol(): (frame: string) => void {
  const stdout = process.stdout
  const real = stdout.write.bind(stdout) as (chunk: string) => boolean
  stdout.write = ((chunk: unknown, ...rest: unknown[]) =>
    (process.stderr.write as (...a: unknown[]) => boolean)(chunk, ...rest)) as typeof stdout.write
  return (frame) => {
    real(frame)
  }
}

/**
 * Run Houston as an Agent Client Protocol server on stdio (`--acp`) until the
 * editor closes the connection. Returns the exit code.
 */
export async function runAcpEntry(host: TerminalHost = {}, launch: AcpLaunchOptions = {}): Promise<number> {
  const writeFrame = reserveStdoutForProtocol()
  // Choose the sandbox backend while the editor connects (an asynchronous spawn on
  // Linux), so the first prompt never blocks on a synchronous probe.
  void prepareSandbox()
  // The editor went away mid-write: there is no one left to serve, so live prompts
  // are cancelled rather than left editing files for a reader that is gone.
  const outputClosed = new AbortController()
  process.stdout.on('error', () => outputClosed.abort())
  // Ctrl-C, a kill, or a closed terminal: cancel every live prompt and stop serving.
  const shutdown = new AbortController()
  let signalled: HeadlessSignal | undefined
  const stopWatching = watchTerminationSignals((signal) => {
    signalled = signal
    shutdown.abort()
  })
  const sessions = wireTerminalSessionBackends({
    notify: (m) => process.stderr.write(`· ${m}\n`),
    startScheduler: false
  })
  let code = 0
  try {
    await serveAcp(
      process.stdin,
      {
        getSettings,
        startRun,
        resolveApproval,
        resolveQuestion,
        resolvePlan,
        resolveElicitation,
        cancelRun,
        setRunPolicy,
        write: writeFrame,
        log: (m) => {
          log.info(m)
          process.stderr.write(`${m}\n`)
        },
        version: host.version ?? 'dev',
        ...launch,
        store: {
          create: ({ workspace, providerId, model }) => createConversation({ workspace, providerId, model }),
          get: (id) => {
            const conv = getConversation(id)
            return conv
              ? {
                  id: conv.id,
                  workspace: conv.workspace,
                  messages: conv.messages,
                  title: conv.title,
                  updatedAt: conv.updatedAt,
                  providerId: conv.providerId,
                  model: conv.model,
                  ...(conv.reasoningEffort ? { reasoningEffort: conv.reasoningEffort } : {}),
                  ...(conv.approvalPolicy ? { approvalPolicy: conv.approvalPolicy } : {})
                }
              : null
          },
          list: () =>
            listConversations().map((c) => ({
              id: c.id,
              workspace: c.workspace,
              title: c.title,
              updatedAt: c.updatedAt
            })),
          setMessages,
          setModel: (id, providerId, model) => updateConversationMeta(id, { providerId, model }),
          // A setting the user changed on the chat (model, effort, approval mode), saved
          // as they change it, the way the desktop app and the terminal keep it.
          setSettings: (id, patch) => void setConversationSettings(id, patch),
          title: (id) => peekConversation(id)?.title,
          // session/delete: the desktop app's delete, so a live run and shells stop too.
          remove: (id) => {
            if (!conversationExists(id)) return false
            stopAndDeleteConversation(id)
            return true
          }
        },
        // The workspace's own slash commands, skills and agents, read fresh each time.
        commands: (cwd, mcpServers) => loadWorkspaceSlashCommands(cwd, getSettings(), mcpServers),
        mcpPrompt: (cwd, mcpServers) => workspaceMcpPromptFetch(cwd, getSettings(), mcpServers),
        skills: async (cwd) => (await loadSkills(cwd)).map((k) => ({ name: k.name, description: k.description })),
        agents: async (cwd) => (await loadAgents(cwd)).map((a) => ({ name: a.name, description: a.description })),
        compact: (id, providerId, model, opts) => compactConversationNow(id, providerId, model, opts)
      },
      { shutdown: shutdown.signal, outputClosed: outputClosed.signal }
    )
    // Stopped by a signal or a broken pipe: nothing is left to wait for them. A
    // signal during the wait ends it, and the cleanup below stops them.
    if (!signalled && !outputClosed.signal.aborted) {
      await waitForBackgroundSessionsUnless(sessions, abortedPromise(shutdown.signal), (s) => process.stderr.write(s))
    }
  } catch (e) {
    process.stderr.write(`Fatal: ${(e as Error).message}\n`)
    code = 1
  } finally {
    stopWatching()
    if (signalled || outputClosed.signal.aborted) await stopLiveRuns()
    killAllShells()
    disconnectAllMcp()
    await lspManager.stopAll()
  }
  return signalled ? HEADLESS_SIGNAL_EXIT[signalled] : code
}
