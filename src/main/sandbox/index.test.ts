import { afterEach, describe, expect, it, vi } from 'vitest'

// The barrel resolves the host's backend lazily: selection probes bubblewrap with a
// synchronous spawn on Linux, which a process that never runs a command should not pay.
// Spy on the real selectBackend so the resolved backend is still the host's own.
const selectSpy = vi.hoisted(() => ({ calls: 0, asyncCalls: 0, asyncFails: false }))
vi.mock('./select', async (importOriginal) => {
  const real = await importOriginal<typeof import('./select')>()
  return {
    ...real,
    selectBackend: (...args: Parameters<typeof real.selectBackend>) => {
      selectSpy.calls++
      return real.selectBackend(...args)
    },
    selectBackendAsync: async (...args: Parameters<typeof real.selectBackendAsync>) => {
      selectSpy.asyncCalls++
      if (selectSpy.asyncFails) throw new Error('probe could not start')
      return real.selectBackendAsync(...args)
    }
  }
})

afterEach(() => {
  vi.resetModules()
  selectSpy.calls = 0
  selectSpy.asyncCalls = 0
  selectSpy.asyncFails = false
})

describe('sandbox barrel backend resolution', () => {
  it('does not select a backend when the module is imported', async () => {
    await import('./index')
    expect(selectSpy.calls).toBe(0)
  })

  it('selects once on first use and reports the same backend selectBackend picks', async () => {
    const sandbox = await import('./index')
    const id = sandbox.activeBackendId()
    expect(selectSpy.calls).toBe(1)
    // Every accessor reads the one cached backend; no further probes.
    const sandboxed = sandbox.isSandboxed()
    const session = sandbox.backendSupportsSession()
    const syntax = sandbox.backendShellSyntax()
    expect(sandbox.activeBackendId()).toBe(id)
    expect(selectSpy.calls).toBe(1)
    const { selectBackend } = await import('./select')
    const expected = selectBackend()
    expect(id).toBe(expected.id)
    expect(sandboxed).toBe(expected.sandboxed)
    expect(session).toBe(expected.supportsSession)
    expect(syntax).toBe(expected.shellSyntax)
  })

  it('prepareSandbox chooses the same backend without a synchronous selection', async () => {
    const sandbox = await import('./index')
    const first = sandbox.prepareSandbox()
    // Callers that ask while it runs share the one selection.
    expect(sandbox.prepareSandbox()).toBe(first)
    await first
    expect(selectSpy.asyncCalls).toBe(1)
    const id = sandbox.activeBackendId()
    const sandboxed = sandbox.isSandboxed()
    // The accessors read what the asynchronous selection chose; nothing selected again.
    expect(selectSpy.calls).toBe(0)
    await sandbox.prepareSandbox()
    expect(selectSpy.asyncCalls).toBe(1)
    const { selectBackend } = await import('./select')
    const expected = selectBackend()
    expect(id).toBe(expected.id)
    expect(sandboxed).toBe(expected.sandboxed)
  })

  it('sandboxStatus reports the active backend, with a reason only when it does not confine', async () => {
    const sandbox = await import('./index')
    const status = sandbox.sandboxStatus()
    expect(status.backend).toBe(sandbox.activeBackendId())
    expect(status.enforced).toBe(sandbox.isSandboxed())
    if (status.enforced || process.platform !== 'linux') expect(status.reason).toBeUndefined()
    else expect(status.reason?.summary).toBeTruthy()
  })

  it('prepareSandbox does nothing once a backend is chosen', async () => {
    const sandbox = await import('./index')
    const id = sandbox.activeBackendId()
    await sandbox.prepareSandbox()
    expect(selectSpy.asyncCalls).toBe(0)
    expect(sandbox.activeBackendId()).toBe(id)
  })

  it('leaves the choice to the synchronous selection when the asynchronous one fails', async () => {
    selectSpy.asyncFails = true
    const sandbox = await import('./index')
    // Never rejects: a run awaiting it carries on.
    await expect(sandbox.prepareSandbox()).resolves.toBeUndefined()
    const id = sandbox.activeBackendId()
    expect(selectSpy.calls).toBe(1)
    const { selectBackend } = await import('./select')
    expect(id).toBe(selectBackend().id)
  })
})
