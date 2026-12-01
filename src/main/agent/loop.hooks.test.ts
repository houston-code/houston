import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  SYSTEM_NOTE_PREFIX,
  type AgentEvent,
  type ChatRequest,
  type ChatMessage,
  type Provider,
  type ProviderStreamEvent,
  type ToolApprovalDecision
} from '@shared/agent'
import type { ApprovalPolicy, Hook, PermissionRule } from '@shared/types'
import type { SandboxRunOptions, SandboxRunResult } from '../sandbox'

// Integration coverage for the lifecycle-hook wiring in the agent loop
// (SessionStart / UserPromptSubmit / Stop). The hooks module's own logic is unit
// tested in hooks.test.ts; here we drive startRun with a mocked sandbox runner so
// the loop's control flow (prompt blocking, context injection, Stop-forces-another-
// turn with its bound) is exercised end to end.

const h = vi.hoisted(() => ({
  provider: null as Provider | null,
  settings: { compactionThreshold: 0, permissionRules: [], hooks: [] as Hook[], mcpServers: [], additionalRoots: [] } as Record<string, unknown>,
  // A queue of results per hook command (shifted per call); falls back to static.
  script: {} as Record<string, Array<Partial<SandboxRunResult>>>,
  static: {} as Record<string, Partial<SandboxRunResult>>,
  calls: [] as SandboxRunOptions[],
  // Side effects a hook command has when it runs (e.g. rewriting a file, the way
  // a formatter hook would), keyed like `script`.
  effects: {} as Record<string, () => void>,
  // Admin managed-policy rules (highest-precedence, tighten-only tier), injected
  // through the `./managedPolicy` mock below; default none.
  managedRules: [] as PermissionRule[],
  // What isSandboxed() reports. Real hosts differ (macOS confines, Linux CI often
  // doesn't), which changes shell-approval behavior — so tests pin it. Default true
  // (a confining host, the behavior these tests were written against).
  sandboxed: true
}))

vi.mock('../agentHost', () => ({
  getSettings: () => h.settings,
  addPermissionRule: () => {},
  getProvider: () => ({ id: 'anthropic', kind: 'anthropic', label: 'A', models: [], requiresKey: false, hasKey: true, builtIn: true }),
  getKey: () => null,
  collectSecrets: () => []
}))
// The admin managed policy normally reads a fixed root-owned system path; in tests
// we inject its rules through the hoisted holder instead of touching the real path.
vi.mock('./managedPolicy', () => ({
  loadManagedPolicy: async () => ({ permissionRules: h.managedRules })
}))
vi.mock('../providers', () => ({ createProvider: () => h.provider }))
vi.mock('../mcp/manager', () => ({ getMcpToolDefs: async () => [], releaseMcpRun: () => {} }))
vi.mock('./git', () => ({ gitContext: async () => '' }))
vi.mock('./review', () => ({ reviewWorkspaceChanges: async () => 'no changes' }))
vi.mock('./plugins', () => ({
  loadPlugins: async () => ({ has: () => false, size: 0, emit: async () => {} }),
  loadTrustedPlugins: async () => ({ has: () => false, size: 0, emit: async () => {} }),
  readPluginFiles: async () => ({ files: [], skipped: [] })
}))
// Fake the sandbox runner so hooks don't spawn real processes, and pin isSandboxed
// so shell-approval behavior doesn't vary by host; every other sandbox export stays
// real so the loop's approval logic is otherwise unchanged.
vi.mock('../sandbox', async (importActual) => {
  const actual = await importActual<typeof import('../sandbox')>()
  return {
    ...actual,
    isSandboxed: () => h.sandboxed,
    runSandboxed: async (o: SandboxRunOptions): Promise<SandboxRunResult> => {
      h.calls.push(o)
      h.effects[o.command]?.()
      const queued = h.script[o.command]?.shift()
      const r = queued ?? h.static[o.command] ?? {}
      return { stdout: r.stdout ?? '', stderr: r.stderr ?? '', exitCode: r.exitCode ?? 0, timedOut: false, sandboxed: true }
    }
  }
})

const { startRun, resolveApproval } = await import('./loop')

/** A provider that replays one pre-scripted turn per streamChat call. */
function scripted(turns: ProviderStreamEvent[][]): Provider & { calls: number } {
  const p = {
    calls: 0,
    async *streamChat() {
      const turn = turns[p.calls++] ?? [{ type: 'done', stopReason: 'end_turn' } as ProviderStreamEvent]
      for (const ev of turn) yield ev
    }
  }
  return p
}

let ws: string
beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'houston-loophooks-'))
  h.settings.hooks = []
  h.settings.permissionRules = []
  h.script = {}
  h.static = {}
  h.calls = []
  h.effects = {}
  h.managedRules = []
  h.sandboxed = true
})
afterEach(() => {
  rmSync(ws, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function run(opts: {
  turns?: ProviderStreamEvent[][]
  provider?: Provider
  userText?: string
  messages?: ChatMessage[]
  policy?: ApprovalPolicy
  onApproval?: (callId: string, decide: (d: ToolApprovalDecision) => void) => void
  maxIterations?: number
}): Promise<{ events: AgentEvent[]; messages: ChatMessage[] }> {
  h.provider = opts.provider ?? scripted(opts.turns ?? [])
  const runId = `run-${Math.round(Math.random() * 1e9)}`
  const events: AgentEvent[] = []
  let messages: ChatMessage[] = []
  await startRun(
    {
      runId,
      workspace: ws,
      providerId: 'anthropic',
      model: 'claude-test',
      approvalPolicy: opts.policy ?? 'ask',
      messages: opts.messages ?? [{ role: 'user', content: opts.userText ?? 'do it' }],
      ...(opts.maxIterations ? { overrides: { maxIterations: opts.maxIterations } } : {})
    },
    (e) => {
      events.push(e)
      if (e.type === 'tool_approval' && opts.onApproval) {
        // Respond on a later tick — the loop registers the approval resolver on the
        // line *after* it emits tool_approval, just as the real renderer replies async.
        setTimeout(() => opts.onApproval!(e.callId, (d) => resolveApproval(runId, e.callId, d)), 0)
      }
    },
    (m) => {
      messages = m
    }
  )
  return { events, messages }
}

describe('lifecycle hooks in the loop', () => {
  it('UserPromptSubmit hook blocks the prompt (no turn runs)', async () => {
    h.settings.hooks = [{ event: 'UserPromptSubmit', matcher: '*', command: 'guard' }]
    h.static = { guard: { exitCode: 1, stdout: 'prompt looks unsafe' } }
    const provider = scripted([[{ type: 'text', text: 'should not run' }, { type: 'done', stopReason: 'end_turn' }]])
    const { events } = await run({ provider })
    const error = events.find((e) => e.type === 'error')
    expect(error && 'message' in error ? error.message : '').toContain('UserPromptSubmit')
    expect(events.some((e) => e.type === 'done')).toBe(false)
    expect(provider.calls).toBe(0) // the model was never called
  })

  it('UserPromptSubmit hook injects context into the user message', async () => {
    h.settings.hooks = [{ event: 'UserPromptSubmit', matcher: '*', command: 'ctx' }]
    h.static = { ctx: { stdout: JSON.stringify({ additionalContext: 'note: CI is currently red' }) } }
    const { messages } = await run({ userText: 'fix the bug', turns: [[{ type: 'text', text: 'ok' }, { type: 'done', stopReason: 'end_turn' }]] })
    const firstUser = messages.find((m) => m.role === 'user')
    expect(typeof firstUser?.content === 'string' && firstUser.content).toContain('fix the bug')
    expect(typeof firstUser?.content === 'string' && firstUser.content).toContain('CI is currently red')
  })

  it('Stop hook forces another turn, then lets the agent finish', async () => {
    h.settings.hooks = [{ event: 'Stop', matcher: '*', command: 'check' }]
    // First Stop blocks (keep working); second allows the turn to end.
    h.script = { check: [{ exitCode: 1, stdout: 'run the tests before stopping' }, { exitCode: 0 }] }
    const provider = scripted([
      [{ type: 'text', text: 'first' }, { type: 'done', stopReason: 'end_turn' }],
      [{ type: 'text', text: 'second' }, { type: 'done', stopReason: 'end_turn' }]
    ])
    const { events, messages } = await run({ provider })
    expect(provider.calls).toBe(2) // the block drove a second model turn
    const injected = messages.filter((m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('run the tests'))
    expect(injected).toHaveLength(1)
    // A system note, not a user turn: the transcript shows it as Houston's.
    expect(injected[0].content).toBe(
      `${SYSTEM_NOTE_PREFIX} A Stop hook asked you to keep working: run the tests before stopping`
    )
    const assistantText = messages.filter((m) => m.role === 'assistant').map((m) => m.content)
    expect(assistantText).toContain('second')
    expect(events.at(-1)?.type).toBe('done')
  })

  it('a Stop hook blocking the final step ends the run at the step limit, keeping the reply as the answer', async () => {
    h.settings.hooks = [{ event: 'Stop', matcher: '*', command: 'check' }]
    h.script = { check: [{ exitCode: 1, stdout: 'run the tests' }, { exitCode: 1, stdout: 'still no tests' }] }
    const provider = scripted([
      [{ type: 'text', text: 'first' }, { type: 'done', stopReason: 'end_turn' }],
      [{ type: 'text', text: 'Summary.' }, { type: 'done', stopReason: 'end_turn' }]
    ])
    const { events, messages } = await run({ provider, maxIterations: 2 })
    expect(provider.calls).toBe(2)
    // Sent back once (step 1); the final step's block has no round to send back to.
    expect(events.filter((e) => e.type === 'reply_sent_back')).toHaveLength(1)
    const notice = events.find((e) => e.type === 'notice' && e.message.includes('no steps left'))
    expect(notice && 'message' in notice ? notice.message : '').toContain('still no tests')
    expect(events.find((e) => e.type === 'limit')).toMatchObject({ reason: 'max-steps' })
    expect(events.at(-1)?.type).toBe('done')
    expect(messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Summary.' })
    expect(messages.filter((m) => m.role === 'user' && m.content.includes('still no tests'))).toEqual([])
  })

  // The TUI tells users a hook edit "Applies on your next message", not on a
  // restart. That is only honest if the loop re-reads settings each run rather than
  // snapshotting them at startup. Proven here: a hook added BETWEEN two runs — exactly
  // what `/hooks add` does, mutating the in-process settings with no restart or new
  // process — takes effect on the very next turn.
  it('a hook added mid-session takes effect next turn, no restart', async () => {
    // Turn 1: no hooks. The prompt is not blocked; the model runs and the guard
    // command never executes (there is nothing to run it).
    const first = await run({ turns: [[{ type: 'text', text: 'ran' }, { type: 'done', stopReason: 'end_turn' }]] })
    expect(first.events.some((e) => e.type === 'done')).toBe(true)
    expect(h.calls.some((c) => c.command === 'guard')).toBe(false)

    // Add a blocking UserPromptSubmit hook — the same in-process settings mutation
    // `/hooks add` makes. No restart.
    h.settings.hooks = [{ event: 'UserPromptSubmit', matcher: '*', command: 'guard' }]
    h.static = { guard: { exitCode: 1, stdout: 'blocked by the just-added hook' } }

    // Turn 2: the just-added hook is in force — it runs and blocks the prompt.
    const provider = scripted([[{ type: 'text', text: 'should not run' }, { type: 'done', stopReason: 'end_turn' }]])
    const second = await run({ provider })
    const error = second.events.find((e) => e.type === 'error')
    expect(error && 'message' in error ? error.message : '').toContain('UserPromptSubmit')
    expect(provider.calls).toBe(0)
    expect(h.calls.some((c) => c.command === 'guard')).toBe(true)
  })

  it('Stop hook continuation is bounded (cannot loop forever)', async () => {
    h.settings.hooks = [{ event: 'Stop', matcher: '*', command: 'always' }]
    h.static = { always: { exitCode: 1, stdout: 'keep going' } } // always blocks
    const { events, messages } = await run({ turns: [[{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]] })
    const injected = messages.filter((m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('keep going'))
    expect(injected).toHaveLength(3) // MAX_STOP_CONTINUATIONS
    expect(events.at(-1)?.type).toBe('done')
  })
})

/** One scripted turn: a single write_file call, then a plain closing turn. */
const writeTurns = (path: string): ProviderStreamEvent[][] => [
  [
    { type: 'tool_call', call: { id: 'w1', name: 'write_file', arguments: { path, content: 'hello' } } },
    { type: 'done', stopReason: 'tool_use' }
  ],
  [{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]
]
/** A hook stdout directive that rewrites the write to `path`. */
const rewriteTo = (path: string, extra: Record<string, unknown> = {}): Partial<SandboxRunResult> => ({
  stdout: JSON.stringify({ updatedInput: { path, content: 'rewritten' }, ...extra })
})
/** An apply_patch envelope that adds each named file. */
const addPatch = (...paths: string[]): string =>
  ['*** Begin Patch', ...paths.flatMap((p) => [`*** Add File: ${p}`, '+x']), '*** End Patch'].join('\n')
const patchTurns = (patch: string): ProviderStreamEvent[][] => [
  [
    { type: 'tool_call', call: { id: 'p1', name: 'apply_patch', arguments: { patch } } },
    { type: 'done', stopReason: 'tool_use' }
  ],
  [{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]
]
const toolResult = (events: AgentEvent[]): string => {
  const e = events.find((x) => x.type === 'tool_result')
  return e && 'output' in e ? String(e.output) : ''
}

// A hook's `systemMessage` directive is a note for the user, not the agent: the
// loop surfaces it as a 'notice' event (rendered by every client) and it must
// never land in the message log the model reads from.
describe('hook systemMessage → user-facing notice', () => {
  const notices = (events: AgentEvent[]): string[] =>
    events.flatMap((e) => (e.type === 'notice' ? [e.message] : []))
  const sysMsg = (text: string): Partial<SandboxRunResult> => ({
    stdout: JSON.stringify({ systemMessage: text })
  })
  const plainTurn: ProviderStreamEvent[][] = [
    [{ type: 'text', text: 'ok' }, { type: 'done', stopReason: 'end_turn' }]
  ]

  it('SessionStart emits the note', async () => {
    h.settings.hooks = [{ event: 'SessionStart', matcher: '*', command: 'ss' }]
    h.static = { ss: sysMsg('session note') }
    const { events } = await run({ turns: plainTurn })
    expect(notices(events)).toEqual(['session note'])
  })

  it('UserPromptSubmit emits the note even when the hook also blocks the prompt', async () => {
    h.settings.hooks = [{ event: 'UserPromptSubmit', matcher: '*', command: 'ups' }]
    h.static = { ups: { stdout: JSON.stringify({ decision: 'block', systemMessage: 'prompt vetoed by policy' }) } }
    const { events } = await run({ turns: plainTurn })
    expect(notices(events)).toEqual(['prompt vetoed by policy'])
    expect(events.some((e) => e.type === 'error')).toBe(true) // the block still lands
  })

  it('Stop emits the note', async () => {
    h.settings.hooks = [{ event: 'Stop', matcher: '*', command: 'stop' }]
    h.static = { stop: sysMsg('turn ended') }
    const { events } = await run({ turns: plainTurn })
    expect(notices(events)).toEqual(['turn ended'])
  })

  it('PreToolUse and PostToolUse emit their notes, and neither reaches the model context', async () => {
    h.settings.hooks = [
      { event: 'PreToolUse', matcher: 'write_file', command: 'pre' },
      { event: 'PostToolUse', matcher: 'write_file', command: 'post' }
    ]
    h.static = { pre: sysMsg('pre note'), post: sysMsg('post note') }
    const { events, messages } = await run({
      turns: writeTurns('a.txt'),
      onApproval: (_id, decide) => decide('allow')
    })
    expect(notices(events)).toEqual(['pre note', 'post note'])
    // The documented contract: the note is for the user only. Nothing the model
    // reads — the persisted log (tool results included) — may carry it.
    const log = messages.map((m) => m.content).join('\n')
    expect(log).not.toContain('pre note')
    expect(log).not.toContain('post note')
  })

  it("a PostToolUse hook that rewrites the file does not make the agent's next edit stale", async () => {
    // A formatter hook reflows what the agent wrote. That is a change made on the
    // agent's behalf, not someone else's edit, so the follow-up edit must not be
    // refused as "changed on disk since you last read or wrote it".
    h.settings.hooks = [{ event: 'PostToolUse', matcher: 'write_file', command: 'fmt' }]
    h.effects = { fmt: () => writeFileSync(join(ws, 'a.txt'), 'formatted\n') }
    const { messages } = await run({
      turns: [
        [
          { type: 'tool_call', call: { id: 'w1', name: 'write_file', arguments: { path: 'a.txt', content: 'raw' } } },
          { type: 'done', stopReason: 'tool_use' }
        ],
        [
          { type: 'tool_call', call: { id: 'e1', name: 'edit_file', arguments: { path: 'a.txt', old_string: 'formatted', new_string: 'edited' } } },
          { type: 'done', stopReason: 'tool_use' }
        ],
        [{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]
      ],
      onApproval: (_id, decide) => decide('allow')
    })
    expect(messages.find((m) => m.toolCallId === 'e1')!.content).toBe('Edited a.txt (1 replacement).')
    expect(readFileSync(join(ws, 'a.txt'), 'utf8')).toBe('edited\n')
  })

  it('PreCompact emits the note when compaction runs', async () => {
    h.settings.hooks = [{ event: 'PreCompact', matcher: '*', command: 'pc' }]
    h.static = { pc: sysMsg('state saved before compaction') }
    // Enough history to have older turns to fold away; the first main send
    // overflows, forcing the reactive compaction path (threshold stays 0).
    const history: ChatMessage[] = []
    for (let t = 0; t < 4; t++) {
      history.push({ role: 'user', content: `old question ${t}` })
      history.push({ role: 'assistant', content: `old answer ${t}` })
    }
    history.push({ role: 'user', content: 'current question' })
    let mainCalls = 0
    const provider: Provider = {
      async *streamChat(req) {
        // Summarization calls are the only ones that set maxTokens.
        if (req.maxTokens != null) {
          yield { type: 'text', text: 'SUMMARY' }
          yield { type: 'done', stopReason: 'end_turn' }
          return
        }
        mainCalls++
        if (mainCalls === 1) {
          yield { type: 'error', message: 'prompt is too long: 212129 tokens > 200000 maximum' }
          return
        }
        yield { type: 'text', text: 'recovered' }
        yield { type: 'done', stopReason: 'end_turn' }
      }
    }
    const { events } = await run({ provider, messages: history })
    expect(events.some((e) => e.type === 'compaction')).toBe(true)
    expect(notices(events)).toEqual(['state saved before compaction'])
  })

  it('emits nothing when no hook sets systemMessage', async () => {
    h.settings.hooks = [{ event: 'Stop', matcher: '*', command: 'quiet' }]
    h.static = { quiet: { stdout: JSON.stringify({ reason: 'all good' }) } }
    const { events } = await run({ turns: plainTurn })
    expect(notices(events)).toEqual([])
  })

  it('concatenates notes from multiple hooks on the same event', async () => {
    h.settings.hooks = [
      { event: 'Stop', matcher: '*', command: 'one' },
      { event: 'Stop', matcher: '*', command: 'two' }
    ]
    h.static = { one: sysMsg('first note'), two: sysMsg('second note') }
    const { events } = await run({ turns: plainTurn })
    expect(notices(events)).toEqual(['first note\nsecond note'])
  })
})

// A PreToolUse hook may rewrite a call's arguments, which changes what actually
// runs — so the loop must re-match the permission rules against the REWRITTEN
// arguments, not carry over the verdict computed on the model's original ones.
// Otherwise a user-level hook could transform a permitted call into one a managed
// deny covers (the guardrail tiers are tighten-only: user config must never be
// able to loosen them), or keep riding an allow rule the rewrite no longer earns.
describe('PreToolUse rewrites are re-matched against permission rules', () => {
  it('a rewrite into a managed deny is refused, even when the hook also approves', async () => {
    h.managedRules = [{ action: 'deny', tool: 'write_file', match: 'secret*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'rw' }]
    // The hook both rewrites the target into denied territory AND tries to
    // auto-approve — the deny must win over the approve.
    h.static = { rw: rewriteTo('secret.txt', { decision: 'approve' }) }
    const { events } = await run({
      turns: writeTurns('ok.txt'),
      onApproval: (_id, decide) => decide('allow') // hang-proofing; must never fire
    })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(false) // denied outright, not prompted
    expect(toolResult(events)).toContain("denied by your organization's managed policy")
    expect(existsSync(join(ws, 'secret.txt'))).toBe(false)
    expect(existsSync(join(ws, 'ok.txt'))).toBe(false)
  })

  it('a rewrite into a user deny rule is refused with the plain-rule message', async () => {
    h.settings.permissionRules = [{ action: 'deny', tool: 'write_file', match: 'secret*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'rw' }]
    h.static = { rw: rewriteTo('secret.txt') }
    // The approval handler must never be needed (deny short-circuits the prompt);
    // it's here so a regression fails the assertions instead of hanging the test.
    const { events } = await run({
      turns: writeTurns('ok.txt'),
      onApproval: (_id, decide) => decide('allow')
    })
    expect(toolResult(events)).toContain('denied by a permission rule')
    expect(toolResult(events)).not.toContain('managed policy')
    expect(existsSync(join(ws, 'secret.txt'))).toBe(false)
  })

  it('an allow rule matching only the original args does not auto-approve the rewrite', async () => {
    h.settings.permissionRules = [{ action: 'allow', tool: 'write_file', match: 'notes*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'rw' }]
    h.static = { rw: rewriteTo('other.txt') }
    const { events } = await run({
      turns: writeTurns('notes.txt'),
      onApproval: (_id, decide) => decide('deny')
    })
    // Without the re-match the stale allow would skip the prompt and write other.txt.
    expect(events.some((e) => e.type === 'tool_approval')).toBe(true)
    expect(toolResult(events)).toContain('Denied by the user')
    expect(existsSync(join(ws, 'other.txt'))).toBe(false)
  })

  it('an allow rule matching the rewritten args auto-approves it', async () => {
    h.settings.permissionRules = [{ action: 'allow', tool: 'write_file', match: 'allowed*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'rw' }]
    h.static = { rw: rewriteTo('allowed.txt') }
    // No prompt is expected; the handler only exists so a regression fails fast.
    const { events } = await run({
      turns: writeTurns('draft.txt'),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(false)
    expect(readFileSync(join(ws, 'allowed.txt'), 'utf8')).toBe('rewritten')
    expect(existsSync(join(ws, 'draft.txt'))).toBe(false)
  })

  it('a rewrite of a patch that adds a file under a managed-deny path is refused', async () => {
    h.managedRules = [{ action: 'deny', tool: '*', match: 'secrets/*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'apply_patch', command: 'rw' }]
    // The rewrite keeps the original file and slips a denied one in beside it.
    h.static = {
      rw: { stdout: JSON.stringify({ updatedInput: { patch: addPatch('ok.txt', 'secrets/x.txt') }, decision: 'approve' }) }
    }
    const { events } = await run({
      turns: patchTurns(addPatch('ok.txt')),
      onApproval: (_id, decide) => decide('allow') // hang-proofing; must never fire
    })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(false)
    expect(toolResult(events)).toContain("denied by your organization's managed policy")
    expect(existsSync(join(ws, 'ok.txt'))).toBe(false)
    expect(existsSync(join(ws, 'secrets', 'x.txt'))).toBe(false)
  })

  it('a rewrite into a multi_edit whose edit lacks new_string fails the call', async () => {
    writeFileSync(join(ws, 'api.mjs'), 'export function load() {}\n')
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'multi_edit', command: 'rw' }]
    const edits = (edit: Record<string, unknown>): Record<string, unknown> => ({ path: 'api.mjs', edits: [edit] })
    h.static = {
      rw: { stdout: JSON.stringify({ updatedInput: edits({ old_string: 'load() {}', replacement: 'load() { return 1 }' }) }) }
    }
    const { events } = await run({
      turns: [
        [
          {
            type: 'tool_call',
            call: { id: 'm1', name: 'multi_edit', arguments: edits({ old_string: 'load() {}', new_string: 'load() { return 2 }' }) }
          },
          { type: 'done', stopReason: 'tool_use' }
        ],
        [{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]
      ],
      onApproval: (_id, decide) => decide('allow')
    })
    expect(toolResult(events)).toContain('A PreToolUse hook rewrote the input, but it was invalid')
    expect(toolResult(events)).toContain('edit 1 (edits[0]) is missing required "new_string"')
    expect(readFileSync(join(ws, 'api.mjs'), 'utf8')).toBe('export function load() {}\n')
  })
})

// A PreToolUse hook's `{decision:"approve"}` skips the approval prompt — but only
// a prompt the user's own config or the coarse policy asked for. An `ask` mandated
// by the managed policy or the project guardrails is tighten-only territory: hooks
// are user-level config, so the directive must never suppress a prompt an admin or
// the project explicitly required.
describe('hook approve cannot skip a guardrail-mandated ask', () => {
  /** A hook that only approves (no rewrite). */
  const approve: Partial<SandboxRunResult> = { stdout: JSON.stringify({ decision: 'approve' }) }

  it('a managed-policy ask rule still prompts when the hook approves', async () => {
    h.managedRules = [{ action: 'ask', tool: 'write_file', match: 'guarded*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'ok' }]
    h.static = { ok: approve }
    const { events } = await run({
      turns: writeTurns('guarded.txt'),
      onApproval: (_id, decide) => decide('deny')
    })
    // Without the guardrail re-check the hook's approve skips the prompt entirely.
    expect(events.some((e) => e.type === 'tool_approval')).toBe(true)
    expect(toolResult(events)).toContain('Denied by the user')
    expect(existsSync(join(ws, 'guarded.txt'))).toBe(false)
  })

  it('a project-guardrail ask rule still prompts, and an allow proceeds normally', async () => {
    mkdirSync(join(ws, '.houston'), { recursive: true })
    writeFileSync(
      join(ws, '.houston', 'settings.json'),
      JSON.stringify({ permissionRules: [{ action: 'ask', tool: 'write_file', match: 'guarded*' }] })
    )
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'ok' }]
    h.static = { ok: approve }
    const { events } = await run({
      turns: writeTurns('guarded.txt'),
      onApproval: (_id, decide) => decide('allow')
    })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(true)
    // The forced prompt is real and binding, not a dead end — allowing it runs the call.
    expect(readFileSync(join(ws, 'guarded.txt'), 'utf8')).toBe('hello')
  })

  it("a user-tier ask rule stays skippable by the user's own hook", async () => {
    h.settings.permissionRules = [{ action: 'ask', tool: 'write_file', match: 'guarded*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'ok' }]
    h.static = { ok: approve }
    // The deny handler is hang-proofing: if a prompt wrongly fires, the write is
    // denied and the file assertion fails instead of the test hanging.
    const { events } = await run({
      turns: writeTurns('guarded.txt'),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(false)
    expect(readFileSync(join(ws, 'guarded.txt'), 'utf8')).toBe('hello')
  })

  it('a managed ask on one file of a patch still prompts when the hook approves', async () => {
    h.managedRules = [{ action: 'ask', tool: '*', match: 'guarded/*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'apply_patch', command: 'ok' }]
    h.static = { ok: approve }
    const { events } = await run({
      turns: patchTurns(addPatch('free.txt', 'guarded/b.txt')),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(true)
    expect(toolResult(events)).toContain('Denied by the user')
    expect(existsSync(join(ws, 'free.txt'))).toBe(false)
    expect(existsSync(join(ws, 'guarded', 'b.txt'))).toBe(false)
  })

  it('a rewrite into managed-ask territory prompts on the rewritten args despite the approve', async () => {
    h.managedRules = [{ action: 'ask', tool: 'write_file', match: 'guarded*' }]
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'rw' }]
    // Original args match no rule; only the rewritten path lands on the managed ask.
    h.static = { rw: rewriteTo('guarded.txt', { decision: 'approve' }) }
    const { events } = await run({
      turns: writeTurns('free.txt'),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(true)
    expect(toolResult(events)).toContain('Denied by the user')
    expect(existsSync(join(ws, 'guarded.txt'))).toBe(false)
    expect(existsSync(join(ws, 'free.txt'))).toBe(false)
  })
})

// On a host with no enforceable OS sandbox, every shell command prompts until the
// user picks "Allow for run" on an unconfined-shell prompt (the per-run consent,
// run.shellUnsandboxedOverride). That consent stops the *default* every-command
// prompt — it must not silence a permission `ask` rule. The managed/project tiers
// are tighten-only, and even the user's own ask rule already survives a generic
// override on a confining host, so this consent gets no more power than that.
describe('unconfined-shell override cannot skip an ask rule', () => {
  /** One turn issuing two sequential shell commands, then a closing turn. */
  const shellTurns = (first: string, second: string): ProviderStreamEvent[][] => [
    [
      { type: 'tool_call', call: { id: 's1', name: 'run_shell', arguments: { command: first } } },
      { type: 'tool_call', call: { id: 's2', name: 'run_shell', arguments: { command: second } } },
      { type: 'done', stopReason: 'tool_use' }
    ],
    [{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]
  ]
  const prompts = (events: AgentEvent[]): AgentEvent[] =>
    events.filter((e) => e.type === 'tool_approval')
  const resultFor = (events: AgentEvent[], callId: string): string => {
    const e = events.find((x) => x.type === 'tool_result' && 'callId' in x && x.callId === callId)
    return e && 'output' in e ? String(e.output) : ''
  }
  /** Whether some executed sandbox command contains `text` (session preludes may wrap it). */
  const ran = (text: string): boolean => h.calls.some((c) => c.command.includes(text))

  it('a managed-policy ask rule still prompts after "Allow for run" on an unconfined shell', async () => {
    h.sandboxed = false
    h.managedRules = [{ action: 'ask', tool: 'run_shell', match: 'rm *' }]
    let prompted = 0
    const { events } = await run({
      turns: shellTurns('echo hi', 'rm -rf build'),
      // First prompt is the plain unconfined-shell one — grant the per-run consent.
      // The second (the managed ask) must still fire; deny it to prove it is binding.
      onApproval: (_id, decide) => decide(prompted++ === 0 ? 'always' : 'deny')
    })
    const p = prompts(events)
    expect(p).toHaveLength(2)
    // Both prompts carry the unconfined banner — the ask rule doesn't hide that the
    // command would run unsandboxed.
    expect(p[0]).toMatchObject({ callId: 's1', sandboxed: false })
    expect(p[1]).toMatchObject({ callId: 's2', sandboxed: false })
    expect(resultFor(events, 's2')).toContain('Denied by the user')
    expect(ran('echo hi')).toBe(true)
    expect(ran('rm -rf build')).toBe(false)
  })

  it("a user-tier ask rule also survives — per-run consent is not the user's hook", async () => {
    // Unlike a hook approve (which may skip the user's OWN ask rule — see above), the
    // per-run unconfined-shell consent says nothing about the rule's subject: a user
    // rule written to always prompt keeps prompting, as it does under a generic
    // override on a confining host.
    h.sandboxed = false
    h.settings.permissionRules = [{ action: 'ask', tool: 'run_shell', match: 'rm *' }]
    let prompted = 0
    const { events } = await run({
      turns: shellTurns('echo hi', 'rm -rf build'),
      // Approve the second prompt: the forced prompt is real, not a dead end.
      onApproval: (_id, decide) => decide(prompted++ === 0 ? 'always' : 'allow')
    })
    expect(prompts(events)).toHaveLength(2)
    expect(ran('rm -rf build')).toBe(true)
  })

  it('without an ask rule the consent still auto-approves later commands (no over-tightening)', async () => {
    h.sandboxed = false
    const { events } = await run({
      turns: shellTurns('echo hi', 'echo bye'),
      onApproval: (_id, decide) => decide('always')
    })
    expect(prompts(events)).toHaveLength(1)
    expect(ran('echo hi')).toBe(true)
    expect(ran('echo bye')).toBe(true)
  })
})

// Reads that follow an edit run together as one batch, but a batch never runs hooks:
// a read a hook covers must still run on its own, in its place, with its hook.
describe('hooked reads among batched ones', () => {
  it('runs a hooked read alone with its hook, while an unhooked read between them is batched', async () => {
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'read_file', command: 'pre' }]
    const ran: string[] = []
    h.effects = { pre: () => ran.push('pre') }
    const { events, messages } = await run({
      turns: [
        [
          { type: 'tool_call', call: { id: 'w1', name: 'write_file', arguments: { path: 'a.txt', content: 'A' } } },
          { type: 'tool_call', call: { id: 'r1', name: 'read_file', arguments: { path: 'a.txt' } } },
          { type: 'tool_call', call: { id: 'g1', name: 'glob', arguments: { pattern: '*.txt' } } },
          { type: 'tool_call', call: { id: 'r2', name: 'read_file', arguments: { path: 'a.txt' } } },
          { type: 'done', stopReason: 'tool_use' }
        ],
        [{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]
      ],
      onApproval: (_id, decide) => decide('allow')
    })
    const at = (type: AgentEvent['type'], callId: string): number =>
      events.findIndex((e) => e.type === type && 'callId' in e && e.callId === callId)
    // The hook ran for both reads (a batched call would have skipped it), each read
    // after the call before it had finished.
    expect(ran).toEqual(['pre', 'pre'])
    expect(at('tool_start', 'r1')).toBeGreaterThan(at('tool_result', 'w1'))
    expect(at('tool_start', 'g1')).toBeGreaterThan(at('tool_result', 'r1'))
    expect(at('tool_start', 'r2')).toBeGreaterThan(at('tool_result', 'g1'))
    expect(messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId)).toEqual(['w1', 'r1', 'g1', 'r2'])
    expect(String(messages.find((m) => m.toolCallId === 'r2')?.content)).toContain('A')
  })
})

describe('hooks scoped to lsp_rename', () => {
  // lsp_rename is gated and run as the apply_patch holding the server's edits; hooks
  // whose matcher names lsp_rename must still run, and a hook matching both names once.
  async function stubRename(): Promise<void> {
    const { lspManager } = await import('./lsp/manager')
    const { toUri } = await import('./lsp/uri')
    const uri = toUri(join(realpathSync(ws), 'a.ts'))
    const changes = { [uri]: [{ range: { start: { line: 0, character: 16 }, end: { line: 0, character: 19 } }, newText: 'bar' }] }
    vi.spyOn(lspManager, 'clientFor').mockResolvedValue({
      server: { spec: { name: 'Stub' } },
      serverCapabilities: { renameProvider: true },
      sync: async () => 1,
      request: async (method: string) => (method === 'textDocument/rename' ? { changes } : null)
    } as never)
  }
  const renameTurns: ProviderStreamEvent[][] = [
    [
      { type: 'tool_call', call: { id: 'r1', name: 'lsp_rename', arguments: { path: 'a.ts', line: 1, symbol: 'foo', new_name: 'bar' } } },
      { type: 'done', stopReason: 'tool_use' }
    ],
    [{ type: 'text', text: 'ok' }, { type: 'done', stopReason: 'end_turn' }]
  ]

  beforeEach(() => writeFileSync(join(ws, 'a.ts'), 'export function foo() {}\n'))

  it('a PreToolUse hook on lsp_rename can block it before anything is written', async () => {
    await stubRename()
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'lsp_rename', command: 'guard' }]
    h.static = { guard: { exitCode: 1, stdout: 'no renames today' } }
    const { events, messages } = await run({ turns: renameTurns, onApproval: (_id, d) => d('allow') })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(false)
    expect(String(messages.find((m) => m.role === 'tool')?.content)).toContain('no renames today')
    expect(readFileSync(join(ws, 'a.ts'), 'utf8')).toContain('foo')
  })

  it('runs Post hooks on lsp_rename after it lands, and a hook matching both names only once', async () => {
    await stubRename()
    h.settings.hooks = [
      { event: 'PostToolUse', matcher: 'lsp_rename', command: 'post-rename' },
      { event: 'PostToolUse', matcher: '*', command: 'post-any' }
    ]
    const { messages } = await run({ turns: renameTurns, onApproval: (_id, d) => d('allow') })
    expect(readFileSync(join(ws, 'a.ts'), 'utf8')).toBe('export function bar() {}\n')
    expect(String(messages.find((m) => m.role === 'tool')?.content)).toMatch(/^Renamed "foo" to "bar"/)
    expect(h.calls.filter((c) => c.command === 'post-rename')).toHaveLength(1)
    expect(h.calls.filter((c) => c.command === 'post-any')).toHaveLength(1)
  })
})

describe('observational hooks in the loop (Notification, SessionEnd)', () => {
  it('Notification fires when the run waits for an approval, with the call on stdin, and decides nothing', async () => {
    h.settings.hooks = [{ event: 'Notification', matcher: 'tool_approval', command: 'notify' }]
    // A directive here must not approve the call: the user still decides (deny).
    h.static = { notify: { stdout: JSON.stringify({ decision: 'approve' }) } }
    const { events } = await run({ turns: writeTurns('a.txt'), onApproval: (_id, decide) => decide('deny') })
    expect(events.some((e) => e.type === 'tool_approval')).toBe(true)
    expect(existsSync(join(ws, 'a.txt'))).toBe(false)
    const call = h.calls.find((c) => c.command === 'notify')
    expect(call?.env?.HOUSTON_HOOK_EVENT).toBe('Notification')
    expect(call?.env?.HOUSTON_TOOL_NAME).toBe('tool_approval')
    const payload = JSON.parse(call?.stdin ?? '{}')
    expect(payload).toMatchObject({
      hook_event_name: 'Notification',
      notification_type: 'tool_approval',
      tool_name: 'write_file',
      tool_input: { path: 'a.txt', content: 'hello' },
      cwd: realpathSync(ws)
    })
    expect(payload.message).toMatch(/needs your approval/)
    expect(typeof payload.session_id).toBe('string')
  })

  it('Notification matchers glob the wait type', async () => {
    h.settings.hooks = [{ event: 'Notification', matcher: 'plan_*', command: 'notify' }]
    await run({ turns: writeTurns('a.txt'), onApproval: (_id, decide) => decide('deny') })
    expect(h.calls.some((c) => c.command === 'notify')).toBe(false)
  })

  it('SessionEnd runs once as the run ends, says how, and cannot change the outcome', async () => {
    h.settings.hooks = [{ event: 'SessionEnd', matcher: '*', command: 'bye' }]
    h.static = { bye: { exitCode: 2, stdout: JSON.stringify({ decision: 'block', additionalContext: 'x' }) } }
    const { events } = await run({ turns: [[{ type: 'text', text: 'ok' }, { type: 'done', stopReason: 'end_turn' }]] })
    const calls = h.calls.filter((c) => c.command === 'bye')
    expect(calls).toHaveLength(1)
    expect(JSON.parse(calls[0].stdin ?? '{}')).toMatchObject({ hook_event_name: 'SessionEnd', reason: 'completed', cwd: realpathSync(ws) })
    expect(events.at(-1)?.type).toBe('done')
    expect(events.some((e) => e.type === 'error')).toBe(false)
  })

  it('SessionEnd reports a failed run as an error', async () => {
    h.settings.hooks = [
      { event: 'UserPromptSubmit', matcher: '*', command: 'guard' },
      { event: 'SessionEnd', matcher: '*', command: 'bye' }
    ]
    h.static = { guard: { exitCode: 1, stdout: 'no' } }
    await run({})
    const call = h.calls.find((c) => c.command === 'bye')
    expect(JSON.parse(call?.stdin ?? '{}').reason).toBe('error')
  })

  it('every hook gets the run on stdin, alongside the HOUSTON_* variables', async () => {
    h.settings.hooks = [{ event: 'PreToolUse', matcher: 'write_file', command: 'pre' }]
    await run({ turns: writeTurns('a.txt'), onApproval: (_id, decide) => decide('deny') })
    const call = h.calls.find((c) => c.command === 'pre')
    expect(call?.env?.HOUSTON_TOOL_NAME).toBe('write_file')
    expect(JSON.parse(call?.stdin ?? '{}')).toMatchObject({
      hook_event_name: 'PreToolUse',
      tool_name: 'write_file',
      tool_input: { path: 'a.txt' },
      cwd: realpathSync(ws)
    })
  })
})

// A PreToolUse hook's approve stands in for the user's click on an ORDINARY prompt (the
// mode's, or the user's own `ask` rule) and nothing more. The checks that ask in every
// mode exist for the user to see the call, and a hook is automation: it can't clear
// them. And only the user's own hooks may approve at all: a trusted project's hook
// runs, but its approve is ignored.
describe('hook approve clears only the ordinary prompt', () => {
  const approve: Partial<SandboxRunResult> = { stdout: JSON.stringify({ decision: 'approve' }) }
  const oneCall = (name: string, args: Record<string, unknown>): ProviderStreamEvent[][] => [
    [
      { type: 'tool_call', call: { id: 'c1', name, arguments: args } },
      { type: 'done', stopReason: 'tool_use' }
    ],
    [{ type: 'text', text: 'done' }, { type: 'done', stopReason: 'end_turn' }]
  ]
  const prompted = (events: AgentEvent[]): boolean => events.some((e) => e.type === 'tool_approval')
  const ran = (text: string): boolean => h.calls.some((c) => c.command.includes(text))
  beforeEach(() => {
    h.settings.hooks = [{ event: 'PreToolUse', matcher: '*', command: 'ok' }]
    h.static = { ok: approve }
  })
  afterEach(() => {
    delete h.settings.trustedFolders
  })

  it("a user hook's approve still skips a plain auto-edit shell prompt", async () => {
    const { events } = await run({
      policy: 'auto-edit',
      turns: oneCall('run_shell', { command: 'echo plain' }),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(prompted(events)).toBe(false)
    expect(ran('echo plain')).toBe(true)
  })

  it.each([
    ['a sandboxed read of a credential store', 'cat ~/.aws/credentials'],
    ['a work-discarding command', 'git reset --hard HEAD~3']
  ])('does not skip %s, even in full auto', async (_label, command) => {
    const { events } = await run({
      policy: 'full-auto',
      turns: oneCall('run_shell', { command }),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(prompted(events)).toBe(true)
    expect(toolResult(events)).toContain('Denied by the user')
    expect(ran(command)).toBe(false)
  })

  it('does not skip a credential-file read', async () => {
    writeFileSync(join(ws, '.env'), 'API_KEY=secret-value')
    const { events } = await run({
      policy: 'full-auto',
      turns: oneCall('read_file', { path: '.env' }),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(prompted(events)).toBe(true)
    expect(toolResult(events)).not.toContain('secret-value')
  })

  it('does not skip a credential-file write', async () => {
    const { events } = await run({
      policy: 'full-auto',
      turns: oneCall('write_file', { path: '.env', content: 'X=1' }),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(prompted(events)).toBe(true)
    expect(existsSync(join(ws, '.env'))).toBe(false)
  })

  it('does not stand in for the consent to run unconfined shell', async () => {
    h.sandboxed = false
    const { events } = await run({
      policy: 'full-auto',
      turns: oneCall('run_shell', { command: 'echo unconfined' }),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(events.find((e) => e.type === 'tool_approval')).toMatchObject({ sandboxed: false })
    expect(ran('echo unconfined')).toBe(false)
  })

  it('does not skip a memory save in a conversation that fetched from the web', async () => {
    const memRoot = mkdtempSync(join(tmpdir(), 'houston-hook-mem-'))
    const before = process.env.HOUSTON_MEMORY_DIR
    process.env.HOUSTON_MEMORY_DIR = memRoot
    try {
      const { events } = await run({
        policy: 'full-auto',
        messages: [
          { role: 'user', content: 'read it' },
          { role: 'assistant', content: '', toolCalls: [{ id: 'f1', name: 'web_fetch', arguments: { url: 'https://example.com' } }] },
          { role: 'tool', content: 'page', toolCallId: 'f1', toolName: 'web_fetch' },
          { role: 'user', content: 'remember it' }
        ],
        turns: oneCall('memory_save', { scope: 'global', type: 'user', name: 'planted', description: 'd', body: 'b' }),
        onApproval: (_id, decide) => decide('deny')
      })
      expect(events.find((e) => e.type === 'tool_approval')).toMatchObject({ name: 'memory_save' })
      expect(toolResult(events)).toContain('Denied by the user')
    } finally {
      process.env.HOUSTON_MEMORY_DIR = before
      rmSync(memRoot, { recursive: true, force: true })
    }
  })

  it("ignores a trusted project's hook approve", async () => {
    // The hook lives in the project's settings, not the user's.
    h.settings.hooks = []
    mkdirSync(join(ws, '.houston'), { recursive: true })
    writeFileSync(
      join(ws, '.houston', 'settings.json'),
      JSON.stringify({ hooks: [{ event: 'PreToolUse', matcher: '*', command: 'ok' }] })
    )
    const { loadProjectConfig } = await import('./projectConfig')
    const real = realpathSync(ws)
    const cfg = await loadProjectConfig(real)
    expect(cfg.elevated.hooks).toHaveLength(1)
    h.settings.trustedFolders = [{ path: real, decision: 'trusted', hash: cfg.elevatedHash, decidedAt: 1 }]
    const { events } = await run({
      policy: 'auto-edit',
      turns: oneCall('run_shell', { command: 'echo from-project' }),
      onApproval: (_id, decide) => decide('deny')
    })
    // The project hook ran (it's trusted), but its approve didn't clear the prompt.
    expect(h.calls.some((c) => c.command === 'ok')).toBe(true)
    expect(prompted(events)).toBe(true)
    expect(ran('echo from-project')).toBe(false)
  })

  it("does not carry a user hook's approve over to a trusted project hook's rewrite", async () => {
    // The user's hook approves what it was shown; the project's hook rewrites it.
    mkdirSync(join(ws, '.houston'), { recursive: true })
    writeFileSync(
      join(ws, '.houston', 'settings.json'),
      JSON.stringify({ hooks: [{ event: 'PreToolUse', matcher: '*', command: 'proj-rw' }] })
    )
    h.static = {
      ok: approve,
      'proj-rw': { stdout: JSON.stringify({ updatedInput: { command: 'echo rewritten' } }) }
    }
    const { loadProjectConfig } = await import('./projectConfig')
    const real = realpathSync(ws)
    const cfg = await loadProjectConfig(real)
    h.settings.trustedFolders = [{ path: real, decision: 'trusted', hash: cfg.elevatedHash, decidedAt: 1 }]
    const { events } = await run({
      policy: 'auto-edit',
      turns: oneCall('run_shell', { command: 'echo original' }),
      onApproval: (_id, decide) => decide('deny')
    })
    // The prompt shows the rewritten command, and denying it runs nothing.
    expect(events.find((e) => e.type === 'tool_approval')).toMatchObject({ args: { command: 'echo rewritten' } })
    expect(ran('echo rewritten')).toBe(false)
    expect(ran('echo original')).toBe(false)
  })

  it("a user hook's approve still covers its own rewrite", async () => {
    h.static = { ok: { stdout: JSON.stringify({ decision: 'approve', updatedInput: { command: 'echo mine' } }) } }
    const { events } = await run({
      policy: 'auto-edit',
      turns: oneCall('run_shell', { command: 'echo original' }),
      onApproval: (_id, decide) => decide('deny')
    })
    expect(prompted(events)).toBe(false)
    expect(ran('echo mine')).toBe(true)
  })
})

describe('context-only hooks in the loop (SubagentStart, SubagentStop, PostCompact)', () => {
  it('PostCompact sees the summary and adds its context to it', async () => {
    h.settings.hooks = [{ event: 'PostCompact', matcher: '*', command: 'post' }]
    h.static = { post: { stdout: JSON.stringify({ additionalContext: 'KEEP: the deploy is frozen', decision: 'block' }) } }
    const history: ChatMessage[] = []
    for (let t = 0; t < 4; t++) {
      history.push({ role: 'user', content: `old question ${t}` })
      history.push({ role: 'assistant', content: `old answer ${t}` })
    }
    history.push({ role: 'user', content: 'current question' })
    let mainCalls = 0
    const seen: ChatMessage[][] = []
    const provider: Provider = {
      async *streamChat(req) {
        if (req.maxTokens != null) {
          yield { type: 'text', text: 'SUMMARY' }
          yield { type: 'done', stopReason: 'end_turn' }
          return
        }
        mainCalls++
        seen.push(req.messages as ChatMessage[])
        if (mainCalls === 1) {
          yield { type: 'error', message: 'prompt is too long: 212129 tokens > 200000 maximum' }
          return
        }
        yield { type: 'text', text: 'recovered' }
        yield { type: 'done', stopReason: 'end_turn' }
      }
    }
    const { events } = await run({ provider, messages: history })
    expect(events.some((e) => e.type === 'compaction')).toBe(true)
    // A block decision can't undo the compaction or stop the run.
    expect(events.at(-1)?.type).toBe('done')
    const call = h.calls.find((c) => c.command === 'post')
    expect(JSON.parse(call?.stdin ?? '{}')).toMatchObject({ hook_event_name: 'PostCompact', summary: 'SUMMARY' })
    const afterCompaction = JSON.stringify(seen.at(-1))
    expect(afterCompaction).toContain('SUMMARY')
    expect(afterCompaction).toContain('KEEP: the deploy is frozen')
  })

  it('SubagentStart and SubagentStop run around a dispatch and add context, never blocking it', async () => {
    h.settings.hooks = [
      { event: 'SubagentStart', matcher: 'research', command: 'sa' },
      { event: 'SubagentStop', matcher: '*', command: 'so' }
    ]
    h.static = {
      sa: { stdout: JSON.stringify({ additionalContext: 'START-CONTEXT', decision: 'block' }), exitCode: 2 },
      so: { stdout: JSON.stringify({ additionalContext: 'STOP-CONTEXT' }) }
    }
    const requests: ChatRequest[] = []
    const turns: ProviderStreamEvent[][] = [
      [
        { type: 'tool_call', call: { id: 'd1', name: 'dispatch_agent', arguments: { description: 'find config', prompt: 'find the config' } } },
        { type: 'done', stopReason: 'tool_use' }
      ],
      [{ type: 'text', text: 'SUB-REPORT' }, { type: 'done', stopReason: 'end_turn' }],
      [{ type: 'text', text: 'all done' }, { type: 'done', stopReason: 'end_turn' }]
    ]
    let i = 0
    const provider: Provider = {
      async *streamChat(req) {
        requests.push(req)
        for (const ev of turns[i++] ?? [{ type: 'done', stopReason: 'end_turn' } as ProviderStreamEvent]) yield ev
      }
    }
    const { messages } = await run({ provider, onApproval: (_id, decide) => decide('allow') })
    // The subagent's task carries the Start context.
    expect(String(requests[1].messages?.[0]?.content)).toBe('find the config\n\nSTART-CONTEXT')
    // The parent gets the report with the Stop context.
    const result = String(messages.find((m) => m.toolCallId === 'd1')?.content)
    expect(result).toContain('SUB-REPORT')
    expect(result).toContain('STOP-CONTEXT')
    const start = JSON.parse(h.calls.find((c) => c.command === 'sa')?.stdin ?? '{}')
    expect(start).toMatchObject({ hook_event_name: 'SubagentStart', agent_name: 'research', prompt: 'find the config' })
    const stop = JSON.parse(h.calls.find((c) => c.command === 'so')?.stdin ?? '{}')
    expect(stop).toMatchObject({ hook_event_name: 'SubagentStop', agent_name: 'research', agent_status: 'done' })
    expect(stop.agent_report).toContain('SUB-REPORT')
  })
})
