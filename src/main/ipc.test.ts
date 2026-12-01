import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SandboxStatus } from '@shared/types'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC } from '@shared/constants'
import { MAX_APPROVAL_NOTE } from '@shared/agent'
import type { Scorecard } from '@shared/scorecard'

// Hoisted holders the mocks close over, so each test can steer run ownership and
// observe the loop resolvers the handlers call.
const h = vi.hoisted(() => ({
  // The native delete-confirmation dialog and the worktree probe/teardown it drives.
  showMessageBox: vi.fn(),
  isWorktreeDisposable: vi.fn(),
  removeWorktree: vi.fn(),
  // channel -> the handler registered via ipcMain.handle, captured at registerIpc(),
  // called as the app's own window calls it (see fromApp). `rawHandlers` and
  // `rawOn` hold the same registrations unwrapped, for the sender-check tests.
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  rawHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  rawOn: new Map<string, (...args: unknown[]) => unknown>(),
  // The renderer document the IPC sender check trusts, and the webContents it treats
  // as registered chat windows (configureIpcSenderPolicy below).
  appUrl: 'file:///app/out/renderer/index.html',
  appSenders: new WeakSet<object>(),
  /**
   * Make a test's fake event look like what a chat window's page sends: its sender
   * is a registered chat window, and it comes from that window's main frame showing
   * the app. The tests below model calls from the app's renderer, so they go through
   * the real sender check this way rather than around it.
   */
  fromApp(event: unknown): unknown {
    if (!event || typeof event !== 'object') return event
    const e = event as { sender?: Record<string, unknown> }
    if (!e.sender || typeof e.sender !== 'object') return event
    h.appSenders.add(e.sender)
    if (!e.sender.mainFrame) e.sender.mainFrame = { url: `${h.appUrl}#/chat`, parent: null }
    return Object.assign(e, { senderFrame: e.sender.mainFrame })
  },
  // The app-icon badge, set at registration from the restored unread marks.
  setBadgeCount: vi.fn(),
  cancelRun: vi.fn(),
  resolveApproval: vi.fn(),
  resolveQuestion: vi.fn(),
  setRunPolicy: vi.fn(),
  setRunEffort: vi.fn(),
  steerRun: vi.fn<(runId: string, text: string, id?: string) => boolean>(() => true),
  unsteerRun: vi.fn<(runId: string, id: string) => boolean>(() => true),
  saveMemory: vi.fn<(ws: string, scope: string, text: string) => Promise<string>>(
    async (_ws, scope) => `/AGENTS.md#${scope}`
  ),
  // Spied so the agentStart/agentRetry tests can inspect the request the handler
  // hands the drain loop (in particular the validated approvalPolicy).
  runAndDrain: vi.fn(),
  // The /compact entry points, so the IPC wiring is tested without a provider.
  compactConversationNow: vi.fn(),
  cancelCompaction: vi.fn<(id: string) => boolean>(() => false),
  // Configured per test to return the WebContents id that "owns" a run.
  runOwner: vi.fn<(runId: string) => number | undefined>(),
  // Steerable "is a run live on this conversation" — the checkpoint gate reads it.
  activeRun: vi.fn<(conversationId: string) => string | null>(() => null),
  // The window a WebContents belongs to (none by default), for the hidden-window tests.
  windowFor: vi.fn<(wc: unknown) => unknown>(() => null),
  // Electron 44's clipboard: both reads resolve, and an image comes back as a Blob
  // under an image/* MIME type rather than from the removed readImage().
  clipboard: {
    readText: vi.fn<() => Promise<string>>(async () => ''),
    read: vi.fn<() => Promise<unknown[]>>(async () => [])
  },
  // Stands in for Chromium's image decoder: any non-empty payload decodes, and toPNG
  // re-encodes it to PNG bytes whatever the source format was. Empty bytes are what the
  // real nativeImage reports for something that doesn't decode as an image at all.
  nativeImage: {
    createFromBuffer: vi.fn((buf: Buffer) => ({
      isEmpty: () => buf.length === 0,
      toPNG: () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), buf])
    }))
  }
}))

// Mock electron so registerIpc can register (and we can capture) its handlers
// without a real Electron runtime. Nothing in the import graph touches an electron
// API at module load, so a sparse surface is enough.
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      h.rawHandlers.set(channel, fn)
      h.handlers.set(channel, (event: unknown, ...args: unknown[]) => fn(h.fromApp(event), ...args))
    },
    on: (channel: string, fn: (...args: unknown[]) => unknown) => h.rawOn.set(channel, fn)
  },
  app: {
    getVersion: () => '0.0.0-test',
    getPath: () => '/tmp',
    getName: () => 'Houston',
    on: () => {},
    setBadgeCount: h.setBadgeCount
  },
  dialog: { showMessageBox: h.showMessageBox },
  clipboard: h.clipboard,
  nativeImage: h.nativeImage,
  shell: {},
  // The HTML-visual scheme handler is installed on the default session at registration.
  session: { defaultSession: { protocol: { handle: () => {} } } },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: (wc: unknown) => h.windowFor(wc) }
}))

// Mock the agent loop: the four run-control resolvers become spies, and runOwner is
// steerable so we can assert the handlers gate on the run's recorded owner.
vi.mock('./agent/loop', () => ({
  cancelRun: h.cancelRun,
  resolveApproval: h.resolveApproval,
  resolveQuestion: h.resolveQuestion,
  setRunPolicy: h.setRunPolicy,
  setRunEffort: h.setRunEffort,
  steerRun: h.steerRun,
  unsteerRun: h.unsteerRun,
  runOwner: h.runOwner,
  activeRunForConversation: h.activeRun,
  pendingPromptsForConversation: vi.fn(() => []),
  chatStatusSnapshot: vi.fn(() => ({})),
  onChatStatusChanged: vi.fn(() => () => {})
}))

// Mock the drain module so agentStart/agentRetry's runAndDrain is a spy — the tests
// assert on the request it receives without spinning up a real agent run.
vi.mock('./agent/drain', () => ({
  runAndDrain: h.runAndDrain,
  drainQueue: vi.fn()
}))
// Keep the real worktree module, but stub the probe and teardown the delete
// handler calls so its dialog choice can be tested without real git.
vi.mock('./agent/worktree', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./agent/worktree')>()),
  isWorktreeDisposable: h.isWorktreeDisposable,
  removeWorktree: h.removeWorktree
}))
vi.mock('./agent/compact', () => ({
  compactConversationNow: h.compactConversationNow,
  cancelCompaction: h.cancelCompaction
}))
// Don't touch the real filesystem for the `#`-capture handler.
vi.mock('./memory', () => ({ saveMemory: h.saveMemory }))

import { MAX_QUESTION_ANSWER_LEN, eventForView, noteRetryThrottle, registerIpc, resolveDeleteAction } from './ipc'
import { _resetRateLimits } from './rateLimitStore'
import { UNTRUSTED_SENDER_ERROR, configureIpcSenderPolicy } from './ipcSender'
import { log } from './logger'
// The real checkpoints module (not mocked): the gating tests drive actual snapshots.
import {
  recordOriginal,
  recordResult,
  noteConversationRun,
  clearCheckpoints,
  flushCheckpoints,
  turnFingerprint
} from './agent/checkpoints'
import { setUserDataDir } from './userData'
import { registerAppWindow, setWindowOpener, setWindowShowing } from './windows'
import {
  createConversation,
  deleteConversation,
  forkConversation,
  getConversation,
  setMessages
} from './conversations'
import { configureHasKey, configureHeaderSecrets, updateSettings } from './store'
import { takeQueue } from './agent/queue'

// registerIpc wires the scheduler, whose store lives under the profile directory.
// Production sets the userData seam before app.whenReady() (index.ts); mirror that
// invariant here so registering handlers doesn't trip the unconfigured-seam guard.
const MODULE_USER_DIR = mkdtempSync(join(tmpdir(), 'houston-ipc-userdata-'))
setUserDataDir(MODULE_USER_DIR)
// The packaged app's policy, with the tests' fake chat windows as the registry.
configureIpcSenderPolicy({ startUrl: h.appUrl, isAppContents: (wc) => typeof wc === 'object' && wc !== null && h.appSenders.has(wc) })

/**
 * The delete-confirmation dialog used to be a two-button `window.confirm` whose
 * "Cancel" still deleted the chat (it only governed the worktree). These guard
 * the replacement: button 0 is always Cancel, so a cancel never deletes; only the
 * worktree dialog's button 2 tears a worktree with work in it down; and a clean,
 * merged worktree goes with the chat.
 */
describe('resolveDeleteAction', () => {
  it('treats button 0 as Cancel — never deletes — in every dialog', () => {
    for (const kind of ['plain', 'worktree', 'disposableWorktree'] as const) {
      expect(resolveDeleteAction(kind, 0)).toEqual({ delete: false, removeWorktree: false })
    }
  })

  it('deletes a plain chat on button 1, leaving no worktree to remove', () => {
    expect(resolveDeleteAction('plain', 1)).toEqual({ delete: true, removeWorktree: false })
  })

  it('deletes a worktree chat but keeps the worktree on button 1', () => {
    expect(resolveDeleteAction('worktree', 1)).toEqual({ delete: true, removeWorktree: false })
  })

  it('deletes and removes the worktree on button 2', () => {
    expect(resolveDeleteAction('worktree', 2)).toEqual({ delete: true, removeWorktree: true })
  })

  it('never removes a worktree that does not exist, even on button 2', () => {
    expect(resolveDeleteAction('plain', 2)).toEqual({ delete: true, removeWorktree: false })
  })

  it('removes a disposable worktree along with the chat on Delete', () => {
    expect(resolveDeleteAction('disposableWorktree', 1)).toEqual({
      delete: true,
      removeWorktree: true
    })
  })
})

describe('sandboxStatus', () => {
  registerIpc()

  it('reports the sandbox backend and whether it confines, as the badge shows it', () => {
    const status = h.handlers.get(IPC.sandboxStatus)!({ sender: {} }) as SandboxStatus
    // A host whose sandbox doesn't confine adds why (on Linux, where the cause is known).
    const { reason, ...rest } = status
    expect(rest).toEqual({ backend: expect.any(String), enforced: expect.any(Boolean) })
    expect(status.backend.length).toBeGreaterThan(0)
    if (status.enforced) expect(reason).toBeUndefined()
    if (reason) expect(reason).toEqual({ cause: expect.any(String), summary: expect.any(String), fix: expect.any(String) })
  })
})

/**
 * The delete handler probes the worktree before asking: an untouched worktree gets
 * the plain two-button confirmation and is removed with the chat, while one with
 * work in it still gets the keep/remove choice.
 */
describe('conversationDelete dialog', () => {
  const wt = { path: '/repo/.houston/worktrees/x', branch: 'brave-falcon', repoRoot: '/repo' }
  const del = (id: string): Promise<{ deleted: boolean; worktree: unknown }> =>
    h.handlers.get(IPC.conversationDelete)!({ sender: {} }, id) as Promise<{
      deleted: boolean
      worktree: unknown
    }>

  registerIpc()
  beforeEach(() => {
    h.showMessageBox.mockReset()
    h.isWorktreeDisposable.mockReset()
    h.removeWorktree.mockReset()
    h.removeWorktree.mockResolvedValue({ removed: true, branchDeleted: true })
  })

  it('skips the keep/remove choice and removes a clean, merged worktree', async () => {
    const conv = createConversation({ workspace: wt.path, providerId: 'p', model: 'm', worktree: wt })
    h.isWorktreeDisposable.mockResolvedValue(true)
    h.showMessageBox.mockResolvedValue({ response: 1 })
    const res = await del(conv.id)
    const opts = h.showMessageBox.mock.calls[0][1] as { buttons: string[]; detail: string }
    expect(opts.buttons).toEqual(['Cancel', 'Delete'])
    expect(opts.detail).toMatch(/will be removed too/)
    expect(opts.detail).not.toMatch(/—/)
    expect(h.removeWorktree).toHaveBeenCalledWith(wt)
    expect(res.deleted).toBe(true)
    expect(getConversation(conv.id)).toBeNull()
  })

  it("stops the chat's live run and its background shells before deleting it", async () => {
    const conv = createConversation({ workspace: '/repo', providerId: 'p', model: 'm' })
    const { registerShell, peekShell } = await import('./agent/shells')
    const { spawn } = await import('node:child_process')
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    const shell = registerShell('npm run dev', child, conv.id)
    const closed = new Promise<void>((resolve) => child.on('close', () => resolve()))
    h.activeRun.mockImplementation((id) => (id === conv.id ? 'run-live' : null))
    h.cancelRun.mockClear()
    h.showMessageBox.mockResolvedValue({ response: 1 })
    try {
      expect((await del(conv.id)).deleted).toBe(true)
    } finally {
      h.activeRun.mockImplementation(() => null)
    }
    expect(h.cancelRun).toHaveBeenCalledWith('run-live')
    await closed
    expect(peekShell(shell)).toBeUndefined()
  })

  it('leaves the run and shells alone when the delete is cancelled', async () => {
    const conv = createConversation({ workspace: '/repo', providerId: 'p', model: 'm' })
    h.activeRun.mockImplementation((id) => (id === conv.id ? 'run-live' : null))
    h.cancelRun.mockClear()
    h.showMessageBox.mockResolvedValue({ response: 0 })
    try {
      expect((await del(conv.id)).deleted).toBe(false)
    } finally {
      h.activeRun.mockImplementation(() => null)
    }
    expect(h.cancelRun).not.toHaveBeenCalled()
    deleteConversation(conv.id)
  })

  it('touches nothing when a clean worktree delete is cancelled', async () => {
    const conv = createConversation({ workspace: wt.path, providerId: 'p', model: 'm', worktree: wt })
    h.isWorktreeDisposable.mockResolvedValue(true)
    h.showMessageBox.mockResolvedValue({ response: 0 })
    expect((await del(conv.id)).deleted).toBe(false)
    expect(h.removeWorktree).not.toHaveBeenCalled()
    expect(getConversation(conv.id)).not.toBeNull()
    // Leave no chat behind on this worktree: a later test would see it as shared.
    deleteConversation(conv.id)
  })

  it('still offers keep/remove for a worktree with work in it', async () => {
    const conv = createConversation({ workspace: wt.path, providerId: 'p', model: 'm', worktree: wt })
    h.isWorktreeDisposable.mockResolvedValue(false)
    h.showMessageBox.mockResolvedValue({ response: 1 })
    const res = await del(conv.id)
    const opts = h.showMessageBox.mock.calls[0][1] as { buttons: string[]; detail: string }
    expect(opts.buttons).toEqual(['Cancel', 'Delete, keep worktree', 'Delete & remove worktree'])
    expect(opts.detail).not.toMatch(/—/)
    expect(h.removeWorktree).not.toHaveBeenCalled()
    expect(res.deleted).toBe(true)
  })

  it('never removes a worktree a fork still uses, even a clean one', async () => {
    const shared = { ...wt, path: '/repo/.houston/worktrees/shared', branch: 'shared' }
    const source = createConversation({ workspace: shared.path, providerId: 'p', model: 'm', worktree: shared })
    const fork = forkConversation(source.id)!
    h.isWorktreeDisposable.mockResolvedValue(true)
    h.showMessageBox.mockResolvedValue({ response: 1 })
    const res = await del(fork.id)
    const opts = h.showMessageBox.mock.calls[0][1] as { buttons: string[]; detail: string }
    expect(opts.buttons).toEqual(['Cancel', 'Delete'])
    expect(opts.detail).toMatch(/stays, because another chat still uses it/)
    expect(opts.detail).not.toMatch(/—/)
    expect(h.removeWorktree).not.toHaveBeenCalled()
    expect(res).toEqual({ deleted: true, worktree: null })
    expect(getConversation(source.id)?.worktree).toEqual(shared)

    // With the fork gone, the source is the worktree's last chat again.
    h.showMessageBox.mockClear()
    await del(source.id)
    expect(h.removeWorktree).toHaveBeenCalledWith(shared)
  })

  it('does not probe git for a chat without a worktree', async () => {
    const conv = createConversation({ workspace: '/repo', providerId: 'p', model: 'm' })
    h.showMessageBox.mockResolvedValue({ response: 1 })
    await del(conv.id)
    expect(h.isWorktreeDisposable).not.toHaveBeenCalled()
    expect((h.showMessageBox.mock.calls[0][1] as { buttons: string[] }).buttons).toEqual([
      'Cancel',
      'Delete'
    ])
  })
})

/**
 * Run-control IPC (approve / answer / set-policy / cancel) is authorized against the
 * run's OWNER — the WebContents that started it — not the runId alone. Every
 * AgentEvent broadcasts its runId to every window, so without this gate any window
 * that merely observed a runId could approve/deny another window's dangerous tool
 * call, inject an answer into its ask_user prompt, escalate it to full-auto, or
 * cancel it. Here the handlers are captured from a mocked ipcMain and driven with a
 * fake IpcMainInvokeEvent whose sender.id is (or isn't) the recorded owner.
 */
describe('run-control IPC ownership', () => {
  const OWNER = 7
  const OTHER = 99
  const RUN = 'run-1'
  const CALL = 'call-1'

  // A fake IpcMainInvokeEvent — only event.sender.id is read by the handlers.
  const from = (senderId: number) => ({ sender: { id: senderId } })
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }

  // Register the handlers once, then reset spies + point every run at OWNER.
  registerIpc()
  beforeEach(() => {
    vi.clearAllMocks()
    h.runOwner.mockReturnValue(OWNER)
  })

  describe('agentApprove', () => {
    it('resolves the approval when the owning window calls', () => {
      handler(IPC.agentApprove)(from(OWNER), RUN, CALL, 'allow')
      expect(h.resolveApproval).toHaveBeenCalledWith(RUN, CALL, 'allow', undefined)
    })

    it('passes the denial guidance through to the loop', () => {
      handler(IPC.agentApprove)(from(OWNER), RUN, CALL, 'deny', '  use staging  ')
      expect(h.resolveApproval).toHaveBeenCalledWith(RUN, CALL, 'deny', 'use staging')
    })

    it('caps a huge note at the boundary rather than trusting the renderer', () => {
      handler(IPC.agentApprove)(from(OWNER), RUN, CALL, 'deny', 'x'.repeat(9000))
      const note = h.resolveApproval.mock.calls.at(-1)?.[3] as string
      expect(note.length).toBe(MAX_APPROVAL_NOTE)
    })

    it('ignores a non-string note', () => {
      handler(IPC.agentApprove)(from(OWNER), RUN, CALL, 'deny', { evil: true })
      expect(h.resolveApproval).toHaveBeenCalledWith(RUN, CALL, 'deny', undefined)
    })

    it('rejects a mismatched-sender approve — the run is untouched', () => {
      handler(IPC.agentApprove)(from(OTHER), RUN, CALL, 'allow')
      expect(h.resolveApproval).not.toHaveBeenCalled()
    })

    it('keeps the isToolApprovalDecision guard: an off-list decision never reaches the loop', () => {
      handler(IPC.agentApprove)(from(OWNER), RUN, CALL, 'nonsense')
      expect(h.resolveApproval).not.toHaveBeenCalled()
    })
  })

  describe('memorySave', () => {
    it('saves a #-capture at the requested scope and returns the path', async () => {
      const path = await handler(IPC.memorySave)(from(OWNER), '/ws', 'project', '  always lint  ')
      expect(h.saveMemory).toHaveBeenCalledWith('/ws', 'project', 'always lint') // trimmed
      expect(path).toBe('/AGENTS.md#project')
    })

    it('rejects a bad scope, a non-string, or an empty note without touching disk', async () => {
      expect(await handler(IPC.memorySave)(from(OWNER), '/ws', 'nonsense', 'x')).toBeNull()
      expect(await handler(IPC.memorySave)(from(OWNER), '/ws', 'project', { evil: true })).toBeNull()
      expect(await handler(IPC.memorySave)(from(OWNER), '/ws', 'project', '   ')).toBeNull()
      expect(h.saveMemory).not.toHaveBeenCalled()
    })

    it('caps an oversized note at the boundary', async () => {
      await handler(IPC.memorySave)(from(OWNER), '/ws', 'global', 'x'.repeat(9000))
      const text = h.saveMemory.mock.calls.at(-1)?.[2] as string
      expect(text.length).toBe(2000) // MAX_MEMORY_NOTE
    })

    // A project save with no workspace would let the write land in the process cwd
    // and throw in mkdir(''); the renderer has no .catch, so it must not reach saveMemory.
    it('returns null for a project save with an empty workspace', async () => {
      expect(await handler(IPC.memorySave)(from(OWNER), '', 'project', 'note')).toBeNull()
      expect(await handler(IPC.memorySave)(from(OWNER), '   ', 'project', 'note')).toBeNull()
      expect(h.saveMemory).not.toHaveBeenCalled()
      // Global scope has no workspace to speak of, so an empty one is fine there.
      await handler(IPC.memorySave)(from(OWNER), '', 'global', 'note')
      expect(h.saveMemory).toHaveBeenCalledWith('', 'global', 'note')
    })
  })

  describe('agentSteer', () => {
    const steer = (sender: number, conversationId: string, userText: unknown, extra: object = {}): unknown =>
      handler(IPC.agentSteer)(from(sender), {
        conversationId,
        userText,
        providerId: 'p',
        model: 'm',
        approvalPolicy: 'ask',
        ...extra
      })
    beforeEach(() => {
      h.activeRun.mockImplementation((cid) => (cid.startsWith('live') ? RUN : null))
    })
    afterEach(() => {
      h.activeRun.mockReset()
      h.activeRun.mockReturnValue(null)
    })

    it('steers the live run when the owning window calls, keeping the queue entry as its copy', () => {
      const r = steer(OWNER, 'live-1', 'use YAML instead') as { status: string; items: { id: string; steer?: boolean }[] }
      expect(h.steerRun).toHaveBeenCalledWith(RUN, 'use YAML instead', expect.any(String))
      expect(r.status).toBe('steered')
      // The id the run holds is the queue entry's, so the landing can drop it.
      expect(r.items).toEqual([expect.objectContaining({ id: h.steerRun.mock.calls[0][2], steer: true })])
    })

    it("queues a mismatched-sender's message instead of pushing it into another window's run", () => {
      const r = steer(OTHER, 'live-2', 'inject into another window’s run') as { status: string; items: unknown[] }
      expect(h.steerRun).not.toHaveBeenCalled()
      expect(r.status).toBe('queued')
      expect(r.items).toEqual([expect.not.objectContaining({ steer: true })])
    })

    it('rejects a malformed request outright', () => {
      expect(() => steer(OWNER, 'live-3', { evil: true })).toThrow('Invalid steer request.')
      expect(h.steerRun).not.toHaveBeenCalled()
    })

    // The run is live but declined it (too long, too many waiting, stopping): it is
    // queued here, in the same step, so it can't be stranded or dropped.
    it('queues what the live run declines', () => {
      h.steerRun.mockReturnValueOnce(false)
      const r = steer(OWNER, 'live-4', 'x'.repeat(5000)) as { status: string; items: { text: string }[] }
      expect(r.status).toBe('queued')
      expect(r.items[0].text).toHaveLength(5000)
    })

    it('queues a message with images rather than steering it (a steer is text only)', () => {
      const image = { mediaType: 'image/png', data: 'aGk=' }
      const r = steer(OWNER, 'live-5', 'see this', { images: [image] }) as { status: string }
      expect(h.steerRun).not.toHaveBeenCalled()
      expect(r.status).toBe('queued')
    })

    it('reports idle, storing nothing, when no run is live (the caller sends a turn)', () => {
      expect(steer(OWNER, 'idle-1', 'run already ended')).toEqual({ status: 'idle' })
      expect(h.steerRun).not.toHaveBeenCalled()
      expect(handler(IPC.agentQueueList)(from(OWNER), 'idle-1')).toEqual([])
    })

    it('takes an unread steer back from the run when its chip is removed', () => {
      const r = steer(OWNER, 'live-6', 'never mind') as { items: { id: string }[] }
      const id = r.items[0].id
      expect(handler(IPC.agentQueueRemove)(from(OWNER), 'live-6', id)).toEqual([])
      expect(h.unsteerRun).toHaveBeenCalledWith(RUN, id)
    })

    it('takes every unread steer back when the queue is cleared', () => {
      const a = (steer(OWNER, 'live-7', 'one') as { items: { id: string }[] }).items[0].id
      h.steerRun.mockReturnValueOnce(false)
      steer(OWNER, 'live-7', 'two (queued, not a steer)')
      handler(IPC.agentQueueClear)(from(OWNER), 'live-7')
      expect(h.unsteerRun.mock.calls).toEqual([[RUN, a]])
      expect(handler(IPC.agentQueueList)(from(OWNER), 'live-7')).toEqual([])
    })
  })

  describe('agentRespondQuestion', () => {
    it('delivers the answer when the owning window calls', () => {
      handler(IPC.agentRespondQuestion)(from(OWNER), RUN, CALL, 'Postgres')
      expect(h.resolveQuestion).toHaveBeenCalledWith(RUN, CALL, 'Postgres')
    })

    it('rejects a mismatched-sender answer — no answer is injected', () => {
      handler(IPC.agentRespondQuestion)(from(OTHER), RUN, CALL, 'evil')
      expect(h.resolveQuestion).not.toHaveBeenCalled()
    })

    it('rejects a non-string answer', () => {
      handler(IPC.agentRespondQuestion)(from(OWNER), RUN, CALL, { not: 'a string' })
      expect(h.resolveQuestion).not.toHaveBeenCalled()
    })

    it('caps an over-long answer at MAX_QUESTION_ANSWER_LEN before it reaches the loop', () => {
      const huge = 'x'.repeat(MAX_QUESTION_ANSWER_LEN + 5_000)
      handler(IPC.agentRespondQuestion)(from(OWNER), RUN, CALL, huge)
      expect(h.resolveQuestion).toHaveBeenCalledTimes(1)
      const delivered = h.resolveQuestion.mock.calls[0][2] as string
      expect(delivered).toHaveLength(MAX_QUESTION_ANSWER_LEN)
      expect(delivered).toBe(huge.slice(0, MAX_QUESTION_ANSWER_LEN))
    })
  })

  describe('agentSetPolicy', () => {
    it('sets the policy when the owning window calls', () => {
      handler(IPC.agentSetPolicy)(from(OWNER), RUN, 'full-auto')
      expect(h.setRunPolicy).toHaveBeenCalledWith(RUN, 'full-auto')
    })

    it('rejects a mismatched-sender policy change — no silent escalation to full-auto', () => {
      handler(IPC.agentSetPolicy)(from(OTHER), RUN, 'full-auto')
      expect(h.setRunPolicy).not.toHaveBeenCalled()
    })
  })

  describe('agentSetEffort', () => {
    it('sets the effort when the owning window calls', () => {
      handler(IPC.agentSetEffort)(from(OWNER), RUN, 'low')
      expect(h.setRunEffort).toHaveBeenCalledWith(RUN, 'low')
    })

    it("rejects a change from a window that doesn't own the run", () => {
      handler(IPC.agentSetEffort)(from(OTHER), RUN, 'low')
      expect(h.setRunEffort).not.toHaveBeenCalled()
    })
  })

  describe('agentCancel', () => {
    it('cancels the run when the owning window calls', () => {
      handler(IPC.agentCancel)(from(OWNER), RUN)
      expect(h.cancelRun).toHaveBeenCalledWith(RUN)
    })

    it('rejects a mismatched-sender cancel — the run keeps going', () => {
      handler(IPC.agentCancel)(from(OTHER), RUN)
      expect(h.cancelRun).not.toHaveBeenCalled()
    })
  })

  // A finished/unknown run has no recorded owner; runOwner returns undefined and the
  // loop resolvers already no-op on unknown runIds, so the gate lets the call through
  // rather than depending on which window happens to still be open.
  it('allows a call for a run with no recorded owner (finished/unknown)', () => {
    h.runOwner.mockReturnValue(undefined)
    handler(IPC.agentCancel)(from(OTHER), RUN)
    expect(h.cancelRun).toHaveBeenCalledWith(RUN)
  })

  // A chat open in a second window (or reopened after the starting window closed):
  // that window may answer the run while it shows the run's chat, and only then.
  describe('another chat window', () => {
    const SECOND = 55
    const second = {
      id: 5,
      isDestroyed: () => false,
      isFocused: () => false,
      on: () => {},
      webContents: { id: SECOND, send: () => {}, isDestroyed: () => false }
    }
    registerAppWindow(second as never)
    afterEach(() => {
      setWindowShowing(SECOND, null)
      h.activeRun.mockReturnValue(null)
    })

    it("may approve and cancel a run while it shows that run's chat", () => {
      setWindowShowing(SECOND, 'conv-live')
      h.activeRun.mockImplementation((cid) => (cid === 'conv-live' ? RUN : null))
      handler(IPC.agentApprove)(from(SECOND), RUN, CALL, 'allow')
      expect(h.resolveApproval).toHaveBeenCalledWith(RUN, CALL, 'allow', undefined)
      handler(IPC.agentCancel)(from(SECOND), RUN)
      expect(h.cancelRun).toHaveBeenCalledWith(RUN)
    })

    it('may not control a run of a chat it does not show', () => {
      setWindowShowing(SECOND, 'conv-other')
      h.activeRun.mockImplementation((cid) => (cid === 'conv-live' ? RUN : null))
      handler(IPC.agentApprove)(from(SECOND), RUN, CALL, 'allow')
      handler(IPC.agentCancel)(from(SECOND), RUN)
      expect(h.resolveApproval).not.toHaveBeenCalled()
      expect(h.cancelRun).not.toHaveBeenCalled()
    })

    it('gives a renderer that is not a chat window nothing, whatever it claims to show', () => {
      setWindowShowing(OTHER, 'conv-live')
      h.activeRun.mockImplementation((cid) => (cid === 'conv-live' ? RUN : null))
      handler(IPC.agentCancel)(from(OTHER), RUN)
      expect(h.cancelRun).not.toHaveBeenCalled()
    })
  })
})

describe('window IPC', () => {
  registerIpc()
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }

  it('opens a new window only for a new chat or an existing chat id', () => {
    const opened: number[] = []
    let next = 300
    setWindowOpener(() => {
      const id = next++
      opened.push(id)
      return {
        id,
        isDestroyed: () => false,
        webContents: { id, once: () => {} }
      } as never
    })
    const ev = { sender: { id: 1 } }
    handler(IPC.windowOpenChat)(ev, '../../etc/passwd')
    handler(IPC.windowOpenChat)(ev, 42)
    handler(IPC.windowOpenChat)(ev, '0f8fad5b-d9cb-469f-a165-70867728950e')
    expect(opened).toEqual([])
    handler(IPC.windowOpenChat)(ev, null)
    expect(opened).toEqual([300])
    // The new window's renderer starts on a new chat, not the remembered last chat.
    expect(handler(IPC.chatLaunch)({ sender: { id: 300, once: () => {} } })).toBeNull()
  })

  it("reopens a reloaded window on its own chat, and remembers only the focused window's", () => {
    const win = (id: number) => ({
      id,
      isDestroyed: () => false,
      isFocused: () => false,
      on: () => {},
      webContents: { id, send: () => {}, isDestroyed: () => false }
    })
    registerAppWindow(win(401) as never)
    registerAppWindow(win(402) as never)
    const a = { id: 401, once: () => {} }
    const b = { id: 402, once: () => {} }
    const viewing = (sender: object, id: string, focused: boolean): unknown =>
      h.rawOn.get(IPC.chatViewing)!(h.fromApp({ sender }), id, focused)
    const x = createConversation({ workspace: tmpdir(), providerId: 'p', model: 'm' }).id
    const y = createConversation({ workspace: tmpdir(), providerId: 'p', model: 'm' }).id
    handler(IPC.chatLaunch)({ sender: a })
    handler(IPC.chatLaunch)({ sender: b })
    // B shows Y in the background; A, focused, shows X and reports last.
    viewing(b, y, false)
    viewing(a, x, true)
    // B's page reloads (crash recovery): it comes back on Y, not on A's X.
    expect(handler(IPC.chatLaunch)({ sender: b })).toBe(y)
    // A late blur report from B doesn't replace the chat the focused window shows.
    viewing(b, y, false)
    expect(handler(IPC.chatLaunch)({ sender: { id: 403, once: () => {} } })).toBe(x)
  })
})

/**
 * Checkpoint restore/reapply cannot be gated on a run owner — a checkpoint
 * deliberately outlives its run (persisted across restarts), so by the time the
 * revert button is clicked there is no owner left to compare. The gate instead
 * requires the runId to be some conversation's LATEST turn (what the UI offers)
 * on a conversation with no live run. These drive the real checkpoints module
 * through the registered handlers.
 */
describe('checkpoint restore/reapply gating', () => {
  registerIpc()
  const from = (senderId: number) => ({ sender: { id: senderId } })
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }

  let ws: string
  let cpUserDir: string

  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), 'houston-ipc-cp-'))
    // A fresh persistence dir per test: recordOriginal now re-hydrates a run's snapshot
    // from disk on an in-memory miss, so a shared checkpoints dir + reused runId would
    // let one test's on-disk snapshot leak into the next (clearCheckpoints is memory-only).
    cpUserDir = mkdtempSync(join(tmpdir(), 'houston-ipc-cp-ud-'))
    setUserDataDir(cpUserDir)
    h.activeRun.mockReturnValue(null)
  })

  afterEach(async () => {
    h.activeRun.mockReturnValue(null)
    await flushCheckpoints() // let any queued disk write settle before clearing
    clearCheckpoints()
    rmSync(ws, { recursive: true, force: true })
    rmSync(cpUserDir, { recursive: true, force: true })
    setUserDataDir(MODULE_USER_DIR) // restore for later describes (createConversation)
  })

  /** Record one modified file as `runId`, the latest turn of `conversationId`. */
  async function recordTurn(conversationId: string, runId: string): Promise<string> {
    const f = join(ws, 'a.txt')
    writeFileSync(f, 'original')
    noteConversationRun(conversationId, runId)
    await recordOriginal(runId, [ws], 'a.txt')
    writeFileSync(f, 'modified')
    await recordResult(runId, [ws], 'a.txt')
    return f
  }

  it('restores the latest turn of an idle conversation', async () => {
    const f = await recordTurn('conv-cp', 'run-cp')
    expect(await handler(IPC.checkpointRestore)(from(1), 'run-cp')).toBe(1)
    expect(readFileSync(f, 'utf8')).toBe('original')
  })

  it('refuses a runId that is no longer the conversation latest turn', async () => {
    const f = await recordTurn('conv-cp', 'run-old')
    noteConversationRun('conv-cp', 'run-new') // a newer turn replaced it
    expect(await handler(IPC.checkpointRestore)(from(1), 'run-old')).toBe(0)
    expect(readFileSync(f, 'utf8')).toBe('modified') // files untouched
  })

  it('refuses a restore while the conversation is mid-run', async () => {
    const f = await recordTurn('conv-cp', 'run-cp')
    h.activeRun.mockReturnValue('run-live')
    expect(await handler(IPC.checkpointRestore)(from(1), 'run-cp')).toBe(0)
    expect(readFileSync(f, 'utf8')).toBe('modified')
  })

  it('refuses an unknown runId', async () => {
    expect(await handler(IPC.checkpointRestore)(from(1), 'run-unknown')).toBe(0)
  })

  it('gates reapply the same way', async () => {
    const f = await recordTurn('conv-cp', 'run-cp')
    expect(await handler(IPC.checkpointRestore)(from(1), 'run-cp')).toBe(1) // allowed
    noteConversationRun('conv-cp', 'run-new') // then a newer turn supersedes it
    expect(await handler(IPC.checkpointReapply)(from(1), 'run-cp')).toBe(0)
    expect(readFileSync(f, 'utf8')).toBe('original') // still reverted
  })
})

/**
 * Rewind over IPC: the handlers validate every argument before it reaches the store
 * or the filesystem, and refuse while the conversation has a live run (whoever owns
 * it). These drive the real rewind, checkpoints, and conversation store.
 */
describe('rewind IPC', () => {
  registerIpc()
  const from = (senderId: number) => ({ sender: { id: senderId } })
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }

  let ws: string
  let userDir: string
  let convId: string

  beforeEach(async () => {
    ws = mkdtempSync(join(tmpdir(), 'houston-ipc-rw-'))
    userDir = mkdtempSync(join(tmpdir(), 'houston-ipc-rw-ud-'))
    setUserDataDir(userDir)
    h.activeRun.mockReturnValue(null)
    convId = createConversation({ workspace: ws, providerId: 'p', model: 'm' }).id
    // One turn that changed a.txt.
    const user = { role: 'user' as const, content: 'make it so' }
    setMessages(convId, [user, { role: 'assistant', content: 'done' }])
    writeFileSync(join(ws, 'a.txt'), 'original')
    noteConversationRun(convId, 'run-rw', { index: 0, fp: turnFingerprint(user) })
    await recordOriginal('run-rw', [ws], 'a.txt')
    writeFileSync(join(ws, 'a.txt'), 'modified')
    await recordResult('run-rw', [ws], 'a.txt')
  })

  afterEach(async () => {
    h.activeRun.mockReturnValue(null)
    await flushCheckpoints()
    clearCheckpoints()
    rmSync(ws, { recursive: true, force: true })
    rmSync(userDir, { recursive: true, force: true })
    setUserDataDir(MODULE_USER_DIR)
  })

  it('previews, applies, and undoes a rewind', async () => {
    expect(await handler(IPC.rewindPreview)(from(1), convId, 0, 'both', 'make it so')).toEqual({
      ok: true,
      turns: 1,
      files: 1,
      conflicts: [],
      unavailable: 0
    })
    const r = (await handler(IPC.rewindApply)(from(1), convId, 0, 'both', 'make it so')) as { ok: boolean }
    expect(r).toMatchObject({ ok: true, restored: 1, text: 'make it so', messages: [] })
    expect(readFileSync(join(ws, 'a.txt'), 'utf8')).toBe('original')
    expect(handler(IPC.rewindCanUndo)(from(1), convId)).toBe(true)

    expect(await handler(IPC.rewindUndo)(from(2), convId)).toMatchObject({ ok: true, reapplied: 1 })
    expect(readFileSync(join(ws, 'a.txt'), 'utf8')).toBe('modified')
    expect(getConversation(convId)?.messages).toHaveLength(2)
  })

  it('refuses while the conversation has a live run', async () => {
    h.activeRun.mockReturnValue('run-live')
    expect(await handler(IPC.rewindApply)(from(1), convId, 0, 'both', 'make it so')).toMatchObject({
      ok: false
    })
    expect(readFileSync(join(ws, 'a.txt'), 'utf8')).toBe('modified')
    expect(getConversation(convId)?.messages).toHaveLength(2)
  })

  it.each([
    ['a non-string conversation id', [42, 0, 'both', 'make it so']],
    ['a traversal conversation id', ['../../etc', 0, 'both', 'make it so']],
    ['a negative turn', [null, -1, 'both', 'make it so']],
    ['a fractional turn', [null, 0.5, 'both', 'make it so']],
    ['a string turn', [null, '0', 'both', 'make it so']],
    ['an unknown mode', [null, 0, 'everything', 'make it so']],
    ['a missing text', [null, 0, 'both', undefined]],
    ['an oversized text', [null, 0, 'both', 'x'.repeat(1_000_001)]],
    ['a text that no longer matches', [null, 0, 'both', 'something else']]
  ])('refuses %s, changing nothing', async (_label, args) => {
    const [id, ...rest] = args as unknown[]
    const call = [id ?? convId, ...rest]
    expect(await handler(IPC.rewindPreview)(from(1), ...call)).toMatchObject({ ok: false })
    expect(await handler(IPC.rewindApply)(from(1), ...call)).toMatchObject({ ok: false })
    expect(readFileSync(join(ws, 'a.txt'), 'utf8')).toBe('modified')
    expect(getConversation(convId)?.messages).toHaveLength(2)
  })

  it('refuses to start a run while a rewind is in flight, before appending the message', async () => {
    // The refusal is an agent event, and emitting one checks the notification setting.
    configureHasKey(() => false)
    updateSettings({ desktopNotifications: false })
    const send = vi.fn()
    const sender = { id: 1, send, isDestroyed: () => false }
    const pending = handler(IPC.rewindApply)(from(1), convId, 0, 'both', 'make it so')
    await handler(IPC.agentStart)({ sender }, {
      runId: 'r-mid', conversationId: convId, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: 'next'
    })
    await pending
    expect(h.runAndDrain).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith(
      IPC.agentEvent,
      expect.objectContaining({ type: 'error', message: expect.stringContaining('being rewound') })
    )
    // The rewind's log stands; the refused message was never appended.
    expect(getConversation(convId)?.messages).toEqual([])
  })

  it('refuses to start or retry a run another Houston process is running, before saving anything', async () => {
    configureHasKey(() => false)
    updateSettings({ desktopNotifications: false })
    // The schedule daemon (any live process but this one) is running this chat.
    mkdirSync(join(userDir, 'runs'), { recursive: true })
    writeFileSync(join(userDir, 'runs', `${process.ppid}.json`), JSON.stringify({ pid: process.ppid, conversations: [convId] }))
    const send = vi.fn()
    const sender = { id: 1, send, isDestroyed: () => false }
    const before = getConversation(convId)?.messages
    await handler(IPC.agentStart)({ sender }, {
      runId: 'r-elsewhere', conversationId: convId, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: 'continue'
    })
    await handler(IPC.agentRetry)({ sender }, {
      runId: 'r-elsewhere-2', conversationId: convId, providerId: 'p', model: 'm', approvalPolicy: 'ask'
    })
    expect(h.runAndDrain).not.toHaveBeenCalled()
    for (const runId of ['r-elsewhere', 'r-elsewhere-2']) {
      expect(send).toHaveBeenCalledWith(
        IPC.agentEvent,
        expect.objectContaining({ type: 'error', runId, message: expect.stringContaining('another Houston session') })
      )
    }
    expect(getConversation(convId)?.messages).toEqual(before)
  })

  it("sends a run's events to every chat window as well as the one that started it", async () => {
    configureHasKey(() => false)
    updateSettings({ desktopNotifications: false })
    const send = vi.fn()
    const sender = { id: 1, send, isDestroyed: () => false }
    const otherSend = vi.fn()
    const other = {
      id: 7,
      isDestroyed: () => false,
      isFocused: () => false,
      on: () => {},
      webContents: { id: 77, send: otherSend, isDestroyed: () => false }
    }
    registerAppWindow(other as never)
    const pending = handler(IPC.rewindApply)(from(1), convId, 0, 'both', 'make it so')
    await handler(IPC.agentStart)({ sender }, {
      runId: 'r-multi', conversationId: convId, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: 'next'
    })
    await pending
    const refused = expect.objectContaining({ type: 'error', runId: 'r-multi' })
    expect(send).toHaveBeenCalledWith(IPC.agentEvent, refused)
    expect(otherSend).toHaveBeenCalledWith(IPC.agentEvent, refused)
    // Once each: the starting window is not sent a second copy as a chat window.
    expect(send.mock.calls.filter((c) => c[0] === IPC.agentEvent)).toHaveLength(1)
  })

  it('refuses a malformed undo and reports nothing to undo', async () => {
    expect(await handler(IPC.rewindUndo)(from(1), { id: convId })).toMatchObject({ ok: false })
    expect(handler(IPC.rewindCanUndo)(from(1), 7)).toBe(false)
    expect(await handler(IPC.rewindUndo)(from(1), convId)).toMatchObject({ ok: false })
  })
})

/**
 * /skills and /agents list the workspace's capabilities. The IPC must project to
 * {name, description} only — an agent's full system prompt (its file body) must
 * never cross into the renderer just to render a name list.
 */
describe('capability listing IPC (skills / agents)', () => {
  registerIpc()
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }
  // These handlers read nothing from the event; it only has to come from the app window.
  const event = { sender: {} }

  let ws: string
  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), 'houston-ipc-cap-'))
  })
  afterEach(() => rmSync(ws, { recursive: true, force: true }))

  it('lists skills as {name, description}', async () => {
    mkdirSync(join(ws, '.houston/skills/foo'), { recursive: true })
    writeFileSync(join(ws, '.houston/skills/foo/SKILL.md'), '---\nname: foo\ndescription: Does foo\n---\nbody')
    expect(await handler(IPC.skillsList)(event, ws)).toEqual([{ name: 'foo', description: 'Does foo' }])
  })

  it('lists agents without leaking the system prompt', async () => {
    mkdirSync(join(ws, '.houston/agents'), { recursive: true })
    writeFileSync(
      join(ws, '.houston/agents/security.md'),
      '---\ndescription: Reviews for vulns\n---\nYou are a SECRET reviewer prompt.'
    )
    const res = await handler(IPC.agentsList)(event, ws)
    expect(res).toEqual([{ name: 'security', description: 'Reviews for vulns' }])
    // The body (system prompt) must not cross the IPC boundary.
    expect(JSON.stringify(res)).not.toContain('SECRET')
  })

  it('returns [] for a blank workspace', async () => {
    expect(await handler(IPC.skillsList)(event, '')).toEqual([])
    expect(await handler(IPC.agentsList)(event, '')).toEqual([])
  })
})

/**
 * A custom command's per-turn options reach the run only through main's own record:
 * the renderer gets a token, never the rules, and a token works once.
 */
describe('custom command preparation IPC', () => {
  registerIpc()
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }
  const from = { sender: { id: 5 } }
  type Prepared = { ok: true; turn: { text: string; invokedAs: unknown; grant?: string }; notes: string[] } | { ok: false; error: string }
  const prepare = (ws: string, name: string, args = ''): Promise<Prepared> =>
    handler(IPC.commandPrepare)(from, ws, name, args, `/${name}${args ? ` ${args}` : ''}`) as Promise<Prepared>
  const runReq = (): Record<string, unknown> => h.runAndDrain.mock.calls.at(-1)![2] as Record<string, unknown>

  let ws: string
  beforeEach(() => {
    vi.clearAllMocks()
    h.activeRun.mockReturnValue(null)
    // A refused send emits an error event; keep it off the native notifier.
    updateSettings({ desktopNotifications: false })
    configureHasKey(() => false)
    ws = realpathSync(mkdtempSync(join(tmpdir(), 'houston-ipc-cmd-')))
    mkdirSync(join(ws, '.houston/commands'), { recursive: true })
    writeFileSync(join(ws, '.houston/commands/quick.md'), '---\ndescription: Quick\neffort: low\nallowed-tools: glob\n---\nLook at $ARGUMENTS')
  })
  afterEach(() => {
    updateSettings({ trustedFolders: [] })
    rmSync(ws, { recursive: true, force: true })
  })

  it("runs the turn on the command's effort, ignoring an untrusted folder's tools, and keeps the chat's settings", async () => {
    const res = await prepare(ws, 'quick', 'the logs')
    if (!res.ok) throw new Error(res.error)
    expect(res.turn.text).toBe('Look at the logs')
    expect(res.notes.join('\n')).toMatch(/ignoring allowed-tools in \/quick/)
    expect(JSON.stringify(res)).not.toContain('"glob"')
    const conv = createConversation({ workspace: ws, providerId: 'p', model: 'm' })
    await handler(IPC.agentStart)(from, {
      runId: 'r1', conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', reasoningEffort: 'high',
      userText: res.turn.text, invokedAs: res.turn.invokedAs, commandGrant: res.turn.grant
    })
    expect(runReq()).toMatchObject({ reasoningEffort: 'low' })
    expect(runReq().turnAllowRules).toBeUndefined()
    expect(getConversation(conv.id)?.reasoningEffort).toBe('high')
    // Spent: sending the same token again is refused, never run without its options.
    h.runAndDrain.mockClear()
    const send = vi.fn()
    await handler(IPC.agentStart)({ sender: { id: 5, send, isDestroyed: () => false } }, {
      runId: 'r2', conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', reasoningEffort: 'high',
      userText: 'again', commandGrant: res.turn.grant
    })
    expect(h.runAndDrain).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith(IPC.agentEvent, expect.objectContaining({ type: 'error', message: expect.stringContaining('Send it again') }))
    expect(getConversation(conv.id)?.messages.map((m) => m.content)).toEqual(['Look at the logs'])
    deleteConversation(conv.id)
  })

  it('runs a custom command whose name starts with mcp__ as that command, not as an MCP prompt', async () => {
    writeFileSync(join(ws, '.houston/commands/mcp__notes.md'), '---\ndescription: Notes\neffort: low\n---\nTake notes on $ARGUMENTS')
    const res = await prepare(ws, 'mcp__notes', 'the call')
    if (!res.ok) throw new Error(res.error)
    expect(res.turn.text).toBe('Take notes on the call')
    // A prompt name no custom command takes still reads as a missing MCP prompt.
    expect(await prepare(ws, 'mcp__gone__x')).toEqual({ ok: false, error: "/mcp__gone__x isn't offered by a connected MCP server any more." })
  })

  it("runs a worktree chat's first command on the options prepared for its repository", async () => {
    const res = await prepare(ws, 'quick')
    if (!res.ok) throw new Error(res.error)
    const wt = realpathSync(mkdtempSync(join(tmpdir(), 'houston-ipc-wt-')))
    const conv = createConversation({ workspace: wt, providerId: 'p', model: 'm', worktree: { path: wt, branch: 'b', repoRoot: ws } })
    try {
      await handler(IPC.agentStart)(from, {
        runId: 'rw', conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', reasoningEffort: 'high',
        userText: res.turn.text, commandGrant: res.turn.grant
      })
      expect(runReq()).toMatchObject({ reasoningEffort: 'low', workspace: wt })
    } finally {
      deleteConversation(conv.id)
      rmSync(wt, { recursive: true, force: true })
    }
  })

  it("retries a command turn on the command's options, and a later plain turn on the chat's", async () => {
    const res = await prepare(ws, 'quick')
    if (!res.ok) throw new Error(res.error)
    const conv = createConversation({ workspace: ws, providerId: 'p', model: 'm' })
    const retry = (runId: string): unknown =>
      handler(IPC.agentRetry)(from, { runId, conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', reasoningEffort: 'high' })
    await handler(IPC.agentStart)(from, {
      runId: 'r6', conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', reasoningEffort: 'high',
      userText: res.turn.text, commandGrant: res.turn.grant
    })
    await retry('r7')
    expect(runReq()).toMatchObject({ runId: 'r7', reasoningEffort: 'low' })
    await handler(IPC.agentStart)(from, {
      runId: 'r8', conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', reasoningEffort: 'high', userText: 'plain'
    })
    await retry('r9')
    expect(runReq()).toMatchObject({ runId: 'r9', reasoningEffort: 'high' })
    deleteConversation(conv.id)
  })

  it("pre-approves a trusted folder's command tools, for a chat in that folder only", async () => {
    const { loadProjectConfig } = await import('./agent/projectConfig')
    const { elevatedHash } = await loadProjectConfig(ws)
    updateSettings({ trustedFolders: [{ path: ws, decision: 'trusted', hash: elevatedHash, decidedAt: 1 }] })
    const res = await prepare(ws, 'quick')
    if (!res.ok) throw new Error(res.error)
    expect(res.turn.grant).toMatch(/^[0-9a-f]{32}$/)
    const other = createConversation({ workspace: tmpdir(), providerId: 'p', model: 'm' })
    h.runAndDrain.mockClear()
    await handler(IPC.agentStart)({ sender: { id: 5, send: vi.fn(), isDestroyed: () => false } }, {
      runId: 'r3', conversationId: other.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: 'x', commandGrant: res.turn.grant
    })
    expect(h.runAndDrain).not.toHaveBeenCalled()
    const again = await prepare(ws, 'quick')
    if (!again.ok) throw new Error(again.error)
    const conv = createConversation({ workspace: ws, providerId: 'p', model: 'm' })
    await handler(IPC.agentStart)(from, {
      runId: 'r4', conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: again.turn.text, commandGrant: again.turn.grant
    })
    expect(runReq().turnAllowRules).toEqual([{ action: 'allow', tool: 'glob', match: '*' }])
    deleteConversation(conv.id)
    deleteConversation(other.id)
  })

  it('refuses a command send that races a live run rather than queue it without its options', async () => {
    const res = await prepare(ws, 'quick')
    if (!res.ok) throw new Error(res.error)
    const conv = createConversation({ workspace: ws, providerId: 'p', model: 'm' })
    h.activeRun.mockReturnValue('live')
    const send = vi.fn()
    updateSettings({ desktopNotifications: false })
    configureHasKey(() => false)
    await handler(IPC.agentStart)({ sender: { id: 5, send, isDestroyed: () => false } }, {
      runId: 'r5', conversationId: conv.id, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: res.turn.text, commandGrant: res.turn.grant
    })
    expect(h.runAndDrain).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith(IPC.agentEvent, expect.objectContaining({ type: 'error', message: expect.stringContaining('once the current turn ends') }))
    expect(getConversation(conv.id)?.queuedInput).toBeUndefined()
    deleteConversation(conv.id)
  })

  it("asks in a native dialog before a project command's shell context runs, Cancel first", async () => {
    writeFileSync(join(ws, '.houston/commands/tag.md'), 'Tag: !`echo v1.2`')
    h.showMessageBox.mockReset()
    h.showMessageBox.mockResolvedValue({ response: 0 })
    expect(await prepare(ws, 'tag')).toEqual({ ok: false, error: "/tag wasn't sent: not run: you declined its context" })
    const asked = h.showMessageBox.mock.calls[0].at(-1) as { buttons: string[]; cancelId: number; defaultId: number; message: string; detail: string }
    expect(asked).toMatchObject({ buttons: ['Cancel', 'Allow'], cancelId: 0, defaultId: 0 })
    expect(asked.message).toBe('/tag wants to run this command in your shell to fill in its prompt:')
    expect(asked.detail).toContain('$ echo v1.2')
    h.showMessageBox.mockResolvedValue({ response: 1 })
    const res = await prepare(ws, 'tag')
    expect(res.ok && res.turn.text).toBe('Tag: v1.2')
  })

  it('says so for a command that is gone, and lists skills with the custom commands', async () => {
    expect(await prepare(ws, 'nope')).toEqual({ ok: false, error: 'No command /nope in this folder any more.' })
    mkdirSync(join(ws, '.houston/skills/pdf'), { recursive: true })
    writeFileSync(join(ws, '.houston/skills/pdf/SKILL.md'), '---\nname: pdf\ndescription: PDFs\n---\nbody')
    const listed = (await handler(IPC.commandsList)(from, ws)) as Array<{ name: string; skill?: boolean }>
    expect(listed.find((c) => c.name === 'pdf')).toMatchObject({ skill: true })
  })
})

/**
 * agentStart/agentRetry accept the approval policy from the renderer. An unknown value
 * would fail OPEN downstream (needsApproval auto-approves any non-'ask' policy;
 * isBlockedByPlan stops guarding), so the handlers must validate it at the boundary —
 * mirroring the mid-run setRunPolicy path — and coerce anything off the list to 'plan'.
 */
describe('agentStart / agentRetry approval-policy validation', () => {
  const SENDER = 5
  const from = (senderId: number) => ({ sender: { id: senderId } })
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }
  const policyOf = (): string =>
    (h.runAndDrain.mock.calls[0][2] as { approvalPolicy: string }).approvalPolicy
  const freshConv = (): string =>
    createConversation({ workspace: '/tmp/ws', providerId: 'p', model: 'm' }).id

  registerIpc()
  beforeEach(() => {
    vi.clearAllMocks()
    h.activeRun.mockReturnValue(null)
  })

  it('coerces an unknown policy to the most restrictive (agentStart)', async () => {
    await handler(IPC.agentStart)(from(SENDER), {
      runId: 'r1', conversationId: freshConv(), providerId: 'p', model: 'm',
      approvalPolicy: 'yolo', userText: 'hi'
    })
    expect(h.runAndDrain).toHaveBeenCalledTimes(1)
    expect(policyOf()).toBe('plan')
  })

  it('passes a valid policy through unchanged (agentStart)', async () => {
    await handler(IPC.agentStart)(from(SENDER), {
      runId: 'r1', conversationId: freshConv(), providerId: 'p', model: 'm',
      approvalPolicy: 'full-auto', userText: 'hi'
    })
    expect(policyOf()).toBe('full-auto')
  })

  it('coerces an unknown policy to the most restrictive (agentRetry)', async () => {
    await handler(IPC.agentRetry)(from(SENDER), {
      runId: 'r2', conversationId: freshConv(), providerId: 'p', model: 'm',
      approvalPolicy: 'nonsense'
    })
    expect(h.runAndDrain).toHaveBeenCalledTimes(1)
    expect(policyOf()).toBe('plan')
  })

  it('a resend of a message whose turn failed replaces it rather than stacking a copy (agentStart)', async () => {
    const id = freshConv()
    const send = (runId: string, userText: string): unknown =>
      handler(IPC.agentStart)(from(SENDER), {
        runId, conversationId: id, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText
      })
    await send('r1', 'start the dev server') // the run fails before answering (drain is a spy)
    await send('r2', 'start the dev server')
    expect(getConversation(id)?.messages).toEqual([{ role: 'user', content: 'start the dev server', at: expect.any(String) }])
    const sent = h.runAndDrain.mock.calls[1][2] as { messages: unknown[] }
    expect(sent.messages).toEqual([{ role: 'user', content: 'start the dev server', at: expect.any(String) }])
    // A different message is still appended.
    await send('r3', 'use port 4000')
    expect(getConversation(id)?.messages).toHaveLength(2)
  })

  // A send that races a live run it didn't know about used to be refused with an
  // error, and the message, never saved, was gone on the next reload.
  it('queues a send behind a live run instead of refusing it (agentStart)', async () => {
    const id = freshConv()
    h.activeRun.mockReturnValue('live-run')
    const sent = vi.fn()
    const sender = { id: SENDER, isDestroyed: () => false, send: sent }
    const r = await handler(IPC.agentStart)({ sender }, {
      runId: 'r9', conversationId: id, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: 'and add tests'
    })
    expect(r).toEqual({ queuedBehind: 'live-run' })
    expect(h.runAndDrain).not.toHaveBeenCalled()
    expect(getConversation(id)?.messages).toEqual([])
    const items = handler(IPC.agentQueueList)(from(SENDER), id)
    expect(items).toEqual([expect.objectContaining({ text: 'and add tests' })])
    expect(sent).toHaveBeenCalledWith(IPC.agentQueueChanged, { conversationId: id, items })
    // On disk, not just in memory: it is on the conversation itself.
    expect(getConversation(id)?.queuedInput?.items).toEqual([expect.objectContaining({ text: 'and add tests' })])
    handler(IPC.agentQueueClear)(from(SENDER), id)
  })

  it('persists a switched provider/model on retry (updateConversationMeta)', async () => {
    const id = createConversation({ workspace: '/tmp/ws', providerId: 'p', model: 'm' }).id
    await handler(IPC.agentRetry)(from(SENDER), {
      runId: 'r3', conversationId: id, providerId: 'q', model: 'm2', approvalPolicy: 'ask'
    })
    // Without this, the retry runs under q/m2 while the stored meta still says p/m,
    // mis-attributing the turn in the scorecard.
    const updated = getConversation(id)
    expect(updated?.providerId).toBe('q')
    expect(updated?.model).toBe('m2')
  })

  it("records the turn's effort and validated policy as the chat's own, and runs under them", async () => {
    const id = freshConv()
    await handler(IPC.agentStart)(from(SENDER), {
      runId: 'r1', conversationId: id, providerId: 'q', model: 'n',
      approvalPolicy: 'auto-edit', reasoningEffort: 'low', userText: 'hi'
    })
    expect(getConversation(id)).toMatchObject({
      providerId: 'q', model: 'n', approvalPolicy: 'auto-edit', reasoningEffort: 'low'
    })
    expect(h.runAndDrain.mock.calls[0][2]).toMatchObject({ approvalPolicy: 'auto-edit', reasoningEffort: 'low' })
  })

  it('stores the coerced policy, never the unknown one, and drops an unknown effort', async () => {
    const id = freshConv()
    await handler(IPC.agentRetry)(from(SENDER), {
      runId: 'r2', conversationId: id, providerId: 'p', model: 'm',
      approvalPolicy: 'yolo', reasoningEffort: 'max'
    })
    expect(getConversation(id)?.approvalPolicy).toBe('plan')
    expect(getConversation(id)?.reasoningEffort).toBeUndefined()
    expect(h.runAndDrain.mock.calls[0][2]).not.toHaveProperty('reasoningEffort')
  })

  it("conversationSetSettings saves one chat's change and returns its meta", async () => {
    const id = freshConv()
    const meta = await handler(IPC.conversationSetSettings)(from(SENDER), id, {
      approvalPolicy: 'plan',
      reasoningEffort: 'xhigh'
    })
    expect(meta).toMatchObject({ id, approvalPolicy: 'plan', reasoningEffort: 'xhigh' })
  })

  it('conversationSetSettings carries the change to a message queued behind the live run', async () => {
    const id = freshConv()
    await handler(IPC.agentQueueAdd)(from(SENDER), {
      conversationId: id, userText: 'then this', providerId: 'p', model: 'm', approvalPolicy: 'full-auto'
    })
    await handler(IPC.conversationSetSettings)(from(SENDER), id, { approvalPolicy: 'plan', reasoningEffort: 'high' })
    // The follow-up runs (and is recorded) under the chat's new settings, not the old ones.
    expect(takeQueue(id)).toMatchObject({ approvalPolicy: 'plan', reasoningEffort: 'high', model: 'm' })
  })

  it('conversationCreate stores the new chat\'s settings, dropping unknown ones', async () => {
    const conv = (await handler(IPC.conversationCreate)(from(SENDER), {
      workspace: '/tmp/ws', providerId: 'p', model: 'm', reasoningEffort: 'medium', approvalPolicy: 'bogus'
    })) as { id: string }
    expect(getConversation(conv.id)?.reasoningEffort).toBe('medium')
    expect(getConversation(conv.id)?.approvalPolicy).toBeUndefined()
  })
})

/**
 * Electron 44 replaced the synchronous clipboard with Chromium's asynchronous,
 * W3C-shaped API: `readText()` resolves, `readImage()` is gone, and an image arrives as
 * a Blob under whichever `image/*` MIME type the source app offered. The handler has to
 * flatten all of that into the one shape the composer consumes — `{ text, image }` with
 * the image always PNG — and a clipboard that rejects (locked by another process) has to
 * read as an empty clipboard, not as a failed paste.
 */
describe('clipboardRead', () => {
  registerIpc()
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }
  // The handler reads nothing from the event; it only has to come from the app window.
  const event = { sender: {} }
  const read = (): Promise<{ text: string; image: { mediaType: string; data: string } | null }> =>
    handler(IPC.clipboardRead)(event) as Promise<{
      text: string
      image: { mediaType: string; data: string } | null
    }>

  /** A ClipboardItem as clipboard.read() hands it back: a type list + a lazy getType(). */
  const item = (payloads: Record<string, Buffer | object>) => ({
    types: Object.keys(payloads),
    getType: vi.fn(async (t: string) => {
      const payload = payloads[t]
      return Buffer.isBuffer(payload) ? new Blob([new Uint8Array(payload)]) : payload
    })
  })

  beforeEach(() => {
    vi.clearAllMocks()
    h.clipboard.readText.mockResolvedValue('')
    h.clipboard.read.mockResolvedValue([])
  })

  it('returns the clipboard text when there is no image', async () => {
    h.clipboard.readText.mockResolvedValue('hello')
    expect(await read()).toEqual({ text: 'hello', image: null })
  })

  it('re-encodes an image payload to PNG and reads only the image representation', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
    const entry = item({ 'text/html': Buffer.from('<b>hi</b>'), 'image/jpeg': jpeg })
    h.clipboard.readText.mockResolvedValue('hi')
    h.clipboard.read.mockResolvedValue([entry])

    const res = await read()
    expect(res.text).toBe('hi')
    // Always PNG, whatever the source app put on the clipboard.
    expect(res.image).toEqual({
      mediaType: 'image/png',
      data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), jpeg]).toString('base64')
    })
    // getType() is lazy, so the non-image representation is never materialized.
    expect(entry.getType).toHaveBeenCalledTimes(1)
    expect(entry.getType).toHaveBeenCalledWith('image/jpeg')
  })

  it('drops an image over the per-image cap but still pastes the text', async () => {
    h.clipboard.readText.mockResolvedValue('caption')
    h.clipboard.read.mockResolvedValue([item({ 'image/png': Buffer.alloc(6 * 1024 * 1024, 1) })])
    expect(await read()).toEqual({ text: 'caption', image: null })
  })

  it('ignores an entry with no image representation', async () => {
    h.clipboard.read.mockResolvedValue([item({ 'text/html': Buffer.from('<b>hi</b>') })])
    expect((await read()).image).toBeNull()
  })

  it('ignores bytes that do not decode as an image', async () => {
    h.clipboard.read.mockResolvedValue([item({ 'image/png': Buffer.alloc(0) })])
    expect((await read()).image).toBeNull()
  })

  it('ignores an image type whose payload is not a Blob', async () => {
    // getType() resolves to a plain object for the bookmark format; a source app can
    // offer any type, so the handler must not assume every payload is a Blob.
    h.clipboard.read.mockResolvedValue([item({ 'image/png': { title: 'x', url: 'y' } })])
    expect((await read()).image).toBeNull()
  })

  it('reads as an empty clipboard when the OS clipboard is unavailable', async () => {
    h.clipboard.readText.mockRejectedValue(new Error('clipboard locked'))
    h.clipboard.read.mockRejectedValue(new Error('clipboard locked'))
    // A rejection here would surface in the renderer as a failed paste instead.
    await expect(read()).resolves.toEqual({ text: '', image: null })
  })
})

/**
 * The Tasks panel's Stop and output-tail calls reach the shell registry by id. Only
 * the registry's own 8-hex ids are accepted; anything else is refused before the
 * registry is consulted, so the renderer can't steer a kill or read at a guessed key.
 */
describe('background shell IPC (Tasks panel)', () => {
  beforeEach(() => {
    h.handlers.clear()
    registerIpc()
  })

  const call = (channel: string, id: unknown): unknown => h.handlers.get(channel)!({ sender: {} }, id)

  it('refuses ids that are not registry ids', async () => {
    for (const bad of [undefined, 42, '', '../x', 'ABCDEF12', 'abcdef123', { id: 'abcdef12' }]) {
      expect(await call(IPC.shellStop, bad)).toBe('not-found')
      expect(await call(IPC.shellTail, bad)).toBeNull()
    }
  })

  it('tails and stops a real background shell', async () => {
    const { registerShell } = await import('./agent/shells')
    const { spawn } = await import('node:child_process')
    const child = spawn(process.execPath, ['-e', 'console.log("hello from the server"); setInterval(() => {}, 1000)'])
    const id = registerShell('node server.js', child)
    await vi.waitFor(async () => expect(await call(IPC.shellTail, id)).toEqual(['hello from the server']))
    const closed = new Promise<void>((resolve) => child.on('close', () => resolve()))
    expect(await call(IPC.shellStop, id)).toBe('killed')
    await closed
    expect(await call(IPC.shellStop, id)).toBe('already-exited')
  })
})

describe('/compact IPC', () => {
  beforeEach(() => {
    h.handlers.clear()
    h.compactConversationNow.mockReset()
    h.cancelCompaction.mockReset()
    registerIpc()
  })

  it('cancels by chat id, refusing anything that is not a string', async () => {
    h.cancelCompaction.mockReturnValue(true)
    const cancel = h.handlers.get(IPC.conversationCompactCancel)!
    expect(await cancel({ sender: {} }, 'chat-1')).toBe(true)
    expect(h.cancelCompaction).toHaveBeenCalledWith('chat-1')
    for (const bad of [undefined, 42, { id: 'chat-1' }]) expect(await cancel({ sender: {} }, bad)).toBe(false)
    expect(h.cancelCompaction).toHaveBeenCalledTimes(1)
  })

  it('passes the composer focus through, trimmed, and ignores one that is not text', async () => {
    h.compactConversationNow.mockResolvedValue({ ok: true, summarized: 0, reason: 'empty' })
    const compact = h.handlers.get(IPC.conversationCompact)!
    const sender = { isDestroyed: () => false, send: () => {} }
    await compact({ sender }, 'chat-1', 'anthropic', 'm', '  the auth bug ')
    await compact({ sender }, 'chat-1', 'anthropic', 'm', { evil: true })
    await compact({ sender }, 'chat-1', 'anthropic', 'm')
    const opts = h.compactConversationNow.mock.calls.map((c) => (c as unknown[])[3] as { focus?: string })
    expect(opts.map((o) => o.focus)).toEqual(['the auth bug', undefined, undefined])
  })

  it('pushes retry notices to the window that started the compaction', async () => {
    const sent: unknown[][] = []
    const sender = { isDestroyed: () => false, send: (...a: unknown[]) => sent.push(a) }
    h.compactConversationNow.mockImplementation(
      async (_id: string, _p: string, _m: string, o: { onRetry: (i: unknown) => void }) => {
        o.onRetry({ attempt: 2, max: 6, error: 'overloaded' })
        return { ok: false, summarized: 0, reason: 'cancelled', error: 'Compaction cancelled.' }
      }
    )
    const res = await h.handlers.get(IPC.conversationCompact)!({ sender }, 'chat-1', 'anthropic', 'm')
    expect(res).toMatchObject({ ok: false, reason: 'cancelled' })
    expect(sent).toEqual([
      [IPC.conversationCompactProgress, { id: 'chat-1', attempt: 2, max: 6, error: 'overloaded' }]
    ])
  })
})

describe('app-icon badge on launch', () => {
  it('is applied at registration, from the unread marks restored from disk', () => {
    h.setBadgeCount.mockClear()
    registerIpc()
    // Windows has no badge count (it uses a taskbar overlay on open windows instead).
    if (process.platform !== 'win32') expect(h.setBadgeCount).toHaveBeenCalledTimes(1)
  })
})

describe('requests while startup is still running', () => {
  const version = (): unknown => h.handlers.get(IPC.appGetVersion)!({ sender: {} })

  it('holds a request until the startup work finishes, then answers it', async () => {
    let finish!: () => void
    const startup = new Promise<void>((resolve) => (finish = resolve))
    registerIpc(startup)
    // The handler exists at once: a window that is already loading never finds a
    // channel unregistered.
    let answered: unknown = 'pending'
    const pending = Promise.resolve(version()).then((v) => (answered = v))
    await Promise.resolve()
    await Promise.resolve()
    expect(answered).toBe('pending')
    finish()
    await pending
    expect(typeof answered).toBe('string')
  })

  it('answers with no added wait once startup has finished', async () => {
    const startup = Promise.resolve()
    registerIpc(startup)
    await startup
    await Promise.resolve()
    // A handler that returns a plain value returns it as such again, not a promise.
    expect(version()).toEqual(expect.any(String))
  })

  it('still answers when the startup work failed', async () => {
    const startup = Promise.reject(new Error('credential store unavailable'))
    registerIpc(startup)
    expect(await version()).toEqual(expect.any(String))
  })

  it('waits for nothing when no startup work is given', () => {
    registerIpc()
    expect(version()).toEqual(expect.any(String))
  })

  it('reads no settings before the credential store is ready', async () => {
    // A settings file with a cleartext MCP header, which the first read moves into the
    // credential store: a store that is not ready yet refuses it, as at launch.
    const userDir = mkdtempSync(join(tmpdir(), 'houston-ipc-startup-'))
    setUserDataDir(userDir)
    writeFileSync(
      join(userDir, 'settings.json'),
      JSON.stringify({
        schemaVersion: 1,
        mcpServers: [{ id: 's1', name: 's1', transport: 'http', command: '', url: 'https://mcp.example.test', headers: { Authorization: 'Bearer hand-edited' } }]
      })
    )
    let storeReady = false
    const vault = new Map<string, Record<string, string>>()
    const early: string[] = []
    configureHeaderSecrets({
      get: (scope) => vault.get(scope) ?? {},
      set: (scope, headers) => {
        if (!storeReady) {
          early.push(scope)
          throw new Error('credential store not ready')
        }
        vault.set(scope, headers)
      },
      remove: (scope) => void vault.delete(scope)
    })
    try {
      let finish!: () => void
      const startup = new Promise<void>((resolve) => (finish = resolve))
      registerIpc(startup)
      expect(early).toEqual([])
      storeReady = true
      finish()
      await startup
      await Promise.resolve()
      await Promise.resolve()
      expect(early).toEqual([])
      expect([...vault.values()]).toEqual([{ Authorization: 'Bearer hand-edited' }])
      const onDisk = JSON.parse(readFileSync(join(userDir, 'settings.json'), 'utf8')) as {
        mcpServers: Array<{ headers: Record<string, string> }>
      }
      expect(onDisk.mcpServers[0].headers).toEqual({ Authorization: '' })
    } finally {
      setUserDataDir(MODULE_USER_DIR)
      rmSync(userDir, { recursive: true, force: true })
    }
  })
})

/**
 * Keys found in the app's environment are offered, never used on their own: the
 * offer carries only the last four characters, and storing one refuses anything but
 * an offered provider whose variable still holds a key and that has no key stored.
 */
describe('environment key offers', () => {
  registerIpc()
  const call = (channel: string, ...args: unknown[]): unknown => h.handlers.get(channel)!({ sender: {} }, ...args)
  const KEY = 'sk-ant-test-0123456789abcd'
  const saved = process.env.ANTHROPIC_API_KEY

  beforeEach(() => {
    configureHasKey(() => false)
    process.env.ANTHROPIC_API_KEY = KEY
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = saved
  })

  it('offers the key by its last four characters only', () => {
    const offers = call(IPC.envKeyOffers, 'connect') as { providerId: string; last4: string }[]
    const anthropic = offers.find((o) => o.providerId === 'anthropic')
    expect(anthropic).toMatchObject({ envVar: 'ANTHROPIC_API_KEY', last4: 'abcd' })
    expect(JSON.stringify(offers)).not.toContain(KEY)
  })

  it('offers nothing for a provider that already has a key', () => {
    configureHasKey((id) => id === 'anthropic')
    const offers = call(IPC.envKeyOffers, 'connect') as { providerId: string }[]
    expect(offers.some((o) => o.providerId === 'anthropic')).toBe(false)
  })

  it('refuses to store a malformed request, a missing variable, or over a stored key', async () => {
    await expect(call(IPC.envKeyImport, 42)).rejects.toThrow('Invalid provider')
    await expect(call(IPC.envKeyImport, 'openrouter')).rejects.toThrow('no longer in the environment')
    configureHasKey((id) => id === 'anthropic')
    await expect(call(IPC.envKeyImport, 'anthropic')).rejects.toThrow('already saved')
    delete process.env.ANTHROPIC_API_KEY
    configureHasKey(() => false)
    await expect(call(IPC.envKeyImport, 'anthropic')).rejects.toThrow('no longer in the environment')
  })

  it('stops offering at startup after Not now, but still offers in the Connect panel', () => {
    call(IPC.envKeyDismiss, ['anthropic', 7, 'not-a-provider'])
    const startup = call(IPC.envKeyOffers, 'startup') as { providerId: string }[]
    expect(startup.some((o) => o.providerId === 'anthropic')).toBe(false)
    const connect = call(IPC.envKeyOffers, 'connect') as { providerId: string }[]
    expect(connect.some((o) => o.providerId === 'anthropic')).toBe(true)
  })
})

describe('rate-limit state', () => {
  registerIpc()
  afterEach(() => _resetRateLimits())

  it('files what a throttled retry reported under the chat’s provider, and serves it', () => {
    const conv = createConversation({ workspace: '/repo', providerId: 'anthropic', model: 'm' })
    noteRetryThrottle(conv.id, {
      runId: 'r',
      type: 'retry',
      attempt: 1,
      max: 6,
      message: 'rate limited',
      throttle: { waitMs: 1000, retryAfterMs: 30_000, remainingRequests: 0 }
    })
    // A plain connection retry and other events carry no quota.
    noteRetryThrottle(conv.id, { runId: 'r', type: 'retry', attempt: 2, message: 'reset' })
    noteRetryThrottle('no-such-chat', {
      runId: 'r',
      type: 'retry',
      attempt: 1,
      message: 'x',
      throttle: { waitMs: 1, remainingRequests: 7 }
    })
    const list = h.handlers.get(IPC.rateLimitList)!({ sender: {} }) as Array<Record<string, unknown>>
    expect(list).toEqual([expect.objectContaining({ providerId: 'anthropic', remainingRequests: 0, source: 'retry' })])
    expect(typeof list[0].resetAt).toBe('number')
  })
})

/**
 * The Files panel's list, preview and Open handlers take the workspace from the
 * renderer. Only a project the app already knows (a recent project or a chat's
 * folder) is served, so a renderer bug can't browse, read or open an arbitrary folder.
 */
describe('workspace file handlers', () => {
  registerIpc()
  const call = (ch: string, ...args: unknown[]): unknown => h.handlers.get(ch)!({ sender: {} }, ...args)
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'houston-ipc-files-'))
    writeFileSync(join(dir, 'a.txt'), 'hello')
    updateSettings({ recentWorkspaces: [] })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('refuses a folder the app does not know', async () => {
    expect(await call(IPC.workspaceListDir, dir, '')).toEqual([])
    expect(await call(IPC.workspaceReadFile, dir, 'a.txt')).toEqual({
      kind: 'error',
      message: 'That folder is not an open project.'
    })
    expect(call(IPC.workspaceOpenPath, dir, 'a.txt')).toEqual({ ok: false, error: 'That folder is not an open project.' })
    expect(await call(IPC.workspaceListDir, 42, '')).toEqual([])
  })

  it('serves a recent project', async () => {
    updateSettings({ recentWorkspaces: [dir] })
    expect(await call(IPC.workspaceListDir, dir, '')).toEqual([{ name: 'a.txt', path: 'a.txt', isDirectory: false }])
    expect(await call(IPC.workspaceReadFile, dir, 'a.txt')).toMatchObject({ kind: 'text', text: 'hello' })
  })
})

/**
 * Every handler refuses a request unless it comes from a registered chat window's main
 * frame showing the app's own document. These call the registrations unwrapped, with
 * events as a helper window, a subframe, or a navigated-away page would send them.
 */
describe('IPC sender check', () => {
  registerIpc()
  const mainFrame = (url = `${h.appUrl}#/chat`): { url: string; parent: null } => ({ url, parent: null })
  const appSender = (frame = mainFrame()): Record<string, unknown> => {
    const sender = { id: 4242, mainFrame: frame, send: () => {}, isDestroyed: () => false, once: () => {} }
    h.appSenders.add(sender)
    return sender
  }
  const invoke = (channel: string, event: unknown, ...args: unknown[]): Promise<unknown> =>
    Promise.resolve().then(() => h.rawHandlers.get(channel)!(event, ...args))
  const channels = [IPC.appGetVersion, IPC.sandboxStatus, IPC.workspaceOpenPath, IPC.conversationDelete, IPC.agentStart, IPC.customizeList]

  it('answers the app window\'s main frame', async () => {
    const sender = appSender()
    expect(await invoke(IPC.appGetVersion, { sender, senderFrame: sender.mainFrame })).toEqual(expect.any(String))
  })

  it('refuses a webContents that is not a registered chat window', async () => {
    const frame = mainFrame()
    const stranger = { id: 9, mainFrame: frame }
    for (const ch of channels) {
      await expect(invoke(ch, { sender: stranger, senderFrame: frame }), ch).rejects.toThrow(UNTRUSTED_SENDER_ERROR)
    }
  })

  it('refuses a subframe of a chat window', async () => {
    const sender = appSender()
    const sub = { url: h.appUrl, parent: sender.mainFrame }
    for (const ch of channels) {
      await expect(invoke(ch, { sender, senderFrame: sub }), ch).rejects.toThrow(UNTRUSTED_SENDER_ERROR)
    }
  })

  it('refuses a chat window showing another document, or with no frame', async () => {
    const away = appSender(mainFrame('https://attacker.example/'))
    const otherFile = appSender(mainFrame('file:///tmp/evil.html'))
    const gone = appSender()
    for (const ch of channels) {
      await expect(invoke(ch, { sender: away, senderFrame: away.mainFrame }), ch).rejects.toThrow(UNTRUSTED_SENDER_ERROR)
      await expect(invoke(ch, { sender: otherFile, senderFrame: otherFile.mainFrame }), ch).rejects.toThrow(UNTRUSTED_SENDER_ERROR)
      await expect(invoke(ch, { sender: gone, senderFrame: null }), ch).rejects.toThrow(UNTRUSTED_SENDER_ERROR)
    }
  })

  it('logs a renderer error only from a chat window\'s own page', () => {
    const report = h.rawOn.get(IPC.rendererError)!
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    try {
      const stranger = { id: 11, mainFrame: mainFrame() }
      report({ sender: stranger, senderFrame: stranger.mainFrame }, { kind: 'error', message: 'forged' })
      expect(error).not.toHaveBeenCalled()
      const sender = appSender()
      report({ sender, senderFrame: sender.mainFrame }, { kind: 'error', message: 'real' })
      expect(error).toHaveBeenCalledWith(expect.stringContaining('real'))
    } finally {
      error.mockRestore()
    }
  })

  it('drops a fire-and-forget message from an untrusted sender', () => {
    const viewing = h.rawOn.get(IPC.chatViewing)!
    const once = vi.fn()
    const stranger = { id: 10, mainFrame: mainFrame(), once }
    viewing({ sender: stranger, senderFrame: stranger.mainFrame }, 'chat-1', true)
    expect(once).not.toHaveBeenCalled()
    const sender = appSender()
    const sub = { url: h.appUrl, parent: sender.mainFrame }
    const trustedOnce = vi.fn()
    sender.once = trustedOnce
    viewing({ sender, senderFrame: sub }, 'chat-1', true)
    expect(trustedOnce).not.toHaveBeenCalled()
    viewing({ sender, senderFrame: sender.mainFrame }, 'chat-1', true)
    expect(trustedOnce).toHaveBeenCalled()
  })
})

describe('eventForView', () => {
  const PNG = Buffer.from('\x89PNG\r\n\x1a\nlive shot').toString('base64')

  it('sends a tool result\'s images to the window as stored-file URLs', () => {
    const conv = createConversation({ workspace: '/ws', providerId: 'p', model: 'm' })
    const ev = { runId: 'r', type: 'tool_result' as const, callId: 'c', name: 'view_localhost', ok: true, output: 'ok', images: [{ mediaType: 'image/png', data: PNG }] }
    const shown = eventForView(conv.id, ev)
    expect(shown).not.toBe(ev)
    expect(JSON.stringify(shown)).not.toContain(PNG)
    expect(shown.type === 'tool_result' && shown.images?.[0].src).toMatch(/^houston-media:\/\//)
    // The run's own event is left alone.
    expect(ev.images[0].data).toBe(PNG)
  })

  it('does the same for a queued turn\'s images and leaves other events as they are', () => {
    const conv = createConversation({ workspace: '/ws', providerId: 'p', model: 'm' })
    const start = { runId: 'r', type: 'turn_start' as const, conversationId: conv.id, userText: 'hi', images: [{ mediaType: 'image/png', data: PNG }] }
    const shown = eventForView(conv.id, start)
    expect(shown.type === 'turn_start' && shown.images?.[0].data).toBe('')
    const text = { runId: 'r', type: 'tool_result' as const, callId: 'c', name: 'read_file', ok: true, output: 'x' }
    expect(eventForView(conv.id, text)).toBe(text)
  })
})

describe('the loop scorecard handler', () => {
  registerIpc()
  const scorecard = (...args: unknown[]): Scorecard =>
    h.handlers.get(IPC.conversationScorecard)!({ sender: {} }, ...args) as Scorecard

  it('splits rows by prompt version only when asked for that by name', () => {
    const conv = createConversation({ workspace: '/ws', providerId: 'p', model: 'm' })
    setMessages(conv.id, [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello', model: 'm', promptId: 'abcdefabcdef' }
    ])
    const split = scorecard('model-prompt')
    expect(split.groupBy).toBe('model-prompt')
    expect(split.models.some((r) => r.promptId === 'abcdefabcdef')).toBe(true)
    // Anything else the renderer could send gets the per-model rows.
    for (const arg of [undefined, 'model', 'prompts', { groupBy: 'model-prompt' }, 42]) {
      const card = scorecard(arg)
      expect(card.groupBy).toBe('model')
      expect(card.models.every((r) => r.promptId === undefined)).toBe(true)
    }
  })
})

describe('agent events to a window that is hidden', () => {
  const handler = (channel: string): ((...args: unknown[]) => unknown) => {
    const fn = h.handlers.get(channel)
    if (!fn) throw new Error(`no handler registered for ${channel}`)
    return fn
  }
  registerIpc()
  afterEach(() => {
    h.windowFor.mockImplementation(() => null)
    vi.useRealTimers()
  })

  it('holds its events, sends a prompt for the user at once, and the rest when shown', async () => {
    updateSettings({ desktopNotifications: false })
    h.activeRun.mockReturnValue(null)
    h.runAndDrain.mockClear()
    const send = vi.fn()
    const sender = { id: 41, send, isDestroyed: () => false }
    const on = new Map<string, () => void>()
    const win = {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => true,
      isFocused: () => false,
      on: (ev: string, fn: () => void) => on.set(ev, fn)
    }
    h.windowFor.mockImplementation((wc) => (wc === sender ? win : null))
    const conversationId = createConversation({ workspace: '/tmp/ws', providerId: 'p', model: 'm' }).id
    await handler(IPC.agentStart)({ sender }, {
      runId: 'r-hidden', conversationId, providerId: 'p', model: 'm', approvalPolicy: 'ask', userText: 'go'
    })
    const io = h.runAndDrain.mock.calls[0][0] as { emit: (id: string, e: unknown) => void }
    vi.useFakeTimers()
    const agentSends = (): unknown[][] =>
      send.mock.calls.filter((c) => c[0] === IPC.agentEvent || c[0] === IPC.agentEvents)

    io.emit(conversationId, { runId: 'r-hidden', type: 'text', delta: 'Let me ' })
    io.emit(conversationId, { runId: 'r-hidden', type: 'text', delta: 'look.' })
    io.emit(conversationId, { runId: 'r-hidden', type: 'tool_start', callId: 't1', name: 'read_file', args: {} })
    expect(agentSends()).toEqual([])

    const approval = { runId: 'r-hidden', type: 'tool_approval', callId: 'w1', name: 'write_file', summary: 'w', kind: 'write' }
    io.emit(conversationId, approval)
    expect(agentSends()).toEqual([
      [
        IPC.agentEvents,
        [
          { runId: 'r-hidden', type: 'text', delta: 'Let me look.' },
          { runId: 'r-hidden', type: 'tool_start', callId: 't1', name: 'read_file', args: {} },
          approval
        ]
      ]
    ])

    io.emit(conversationId, { runId: 'r-hidden', type: 'tool_result', callId: 't1', name: 'read_file', ok: true, output: 'x' })
    expect(agentSends()).toHaveLength(1)
    // Restored: what it missed arrives, then each event as it comes.
    on.get('restore')?.()
    expect(agentSends()[1]).toEqual([
      IPC.agentEvent,
      { runId: 'r-hidden', type: 'tool_result', callId: 't1', name: 'read_file', ok: true, output: 'x' }
    ])
  })
})

/**
 * Each window keeps its own copy of the settings and of the chat list, so a change
 * one window makes (or a run makes) must reach the others, or a new chat there starts
 * in a stale approval mode and its sidebar misses the change.
 */
describe('changes other windows follow', () => {
  registerIpc()
  const call = (ch: string, sender: object, ...args: unknown[]): unknown => h.handlers.get(ch)!({ sender }, ...args)
  function chatWindow(id: number) {
    const send = vi.fn()
    registerAppWindow({
      id,
      isDestroyed: () => false,
      isFocused: () => false,
      on: () => {},
      webContents: { id, send, isDestroyed: () => false }
    } as never)
    return { sender: { id, send, isDestroyed: () => false, once: () => {} }, send }
  }
  const a = chatWindow(611)
  const b = chatWindow(612)
  const sent = (send: ReturnType<typeof vi.fn>, channel: string): number => send.mock.calls.filter((c) => c[0] === channel).length
  beforeEach(() => {
    configureHasKey(() => false)
    a.send.mockClear()
    b.send.mockClear()
  })

  it('tells every window to re-read the settings after any save', () => {
    const current = updateSettings({})
    b.send.mockClear()
    a.send.mockClear()
    call(IPC.settingsSave, a.sender, { ...current, approvalPolicy: 'ask' })
    expect(sent(b.send, IPC.settingsChanged)).toBe(1)
    // A save main makes on its own (a run marking a model unavailable) too.
    updateSettings({ desktopNotifications: false })
    expect(sent(b.send, IPC.settingsChanged)).toBe(2)
    expect(sent(a.send, IPC.settingsChanged)).toBe(2)
  })

  it('tells the other windows, not the one that asked, when the chat list changes', async () => {
    const conv = (await call(IPC.conversationCreate, a.sender, { workspace: tmpdir(), providerId: 'p', model: 'm' })) as { id: string }
    expect(sent(b.send, IPC.conversationsChanged)).toBe(1)
    await call(IPC.conversationOrganize, a.sender, conv.id, { pinned: true })
    expect(sent(b.send, IPC.conversationsChanged)).toBe(2)
    await call(IPC.conversationReorder, a.sender, [conv.id])
    expect(sent(b.send, IPC.conversationsChanged)).toBe(3)
    expect(await call(IPC.conversationFork, a.sender, conv.id)).not.toBeNull()
    expect(sent(b.send, IPC.conversationsChanged)).toBe(4)
    expect(sent(a.send, IPC.conversationsChanged)).toBe(0)
  })
})
