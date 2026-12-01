import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  APPARMOR_USERNS_SYSCTL,
  buildBwrapArgs,
  bwrapUnavailableReason,
  diagnoseBwrapFailure,
  type BwrapDiagnosisInput,
  bwrapShell,
  BubblewrapBackend,
  dedupeExisting,
  linuxTmpDirs,
  probeBwrapUsable,
  resolveBwrapPath,
  probeBwrapUsableAsync,
  resetBwrapProbeCache,
  runProbeCommand,
  type BwrapArgsInput
} from './linux'

const base = (over: Partial<BwrapArgsInput> = {}): BwrapArgsInput => ({
  roots: ['/home/u/proj'],
  tmpDirs: ['/tmp'],
  allowNetwork: false,
  command: 'npm test',
  cwd: '/home/u/proj',
  ...over
})

/** Index of the start of the [a, b, c] subsequence in argv, or -1. */
function seqIndex(argv: string[], seq: string[]): number {
  for (let i = 0; i + seq.length <= argv.length; i++) {
    if (seq.every((s, j) => argv[i + j] === s)) return i
  }
  return -1
}

describe('buildBwrapArgs', () => {
  it('mounts the host read-only as the base layer, first', () => {
    const a = buildBwrapArgs(base())
    expect(seqIndex(a, ['--ro-bind', '/', '/'])).toBe(0)
    // exactly one read-only root mount
    expect(a.filter((x) => x === '--ro-bind')).toHaveLength(1)
  })

  it('binds each writable root read-write AFTER the read-only base', () => {
    const a = buildBwrapArgs(base({ roots: ['/a', '/b'] }))
    const ro = seqIndex(a, ['--ro-bind', '/', '/'])
    expect(seqIndex(a, ['--bind', '/a', '/a'])).toBeGreaterThan(ro)
    expect(seqIndex(a, ['--bind', '/b', '/b'])).toBeGreaterThan(ro)
  })

  it('binds temp dirs with --bind-try (tolerating a missing source)', () => {
    const a = buildBwrapArgs(base({ tmpDirs: ['/tmp', '/var/tmp'] }))
    expect(seqIndex(a, ['--bind-try', '/tmp', '/tmp'])).toBeGreaterThan(-1)
    expect(seqIndex(a, ['--bind-try', '/var/tmp', '/var/tmp'])).toBeGreaterThan(-1)
  })

  it('gates the network namespace on allowNetwork', () => {
    expect(buildBwrapArgs(base({ allowNetwork: false }))).toContain('--unshare-net')
    expect(buildBwrapArgs(base({ allowNetwork: true }))).not.toContain('--unshare-net')
    // never spuriously add a share-net flag
    expect(buildBwrapArgs(base({ allowNetwork: true }))).not.toContain('--share-net')
  })

  it('always isolates pid/ipc/uts namespaces and dies with the parent', () => {
    const a = buildBwrapArgs(base())
    for (const flag of ['--unshare-pid', '--unshare-ipc', '--unshare-uts', '--die-with-parent']) {
      expect(a).toContain(flag)
    }
  })

  it('provides a fresh /dev and /proc, never --dev-bind (host device exposure)', () => {
    const a = buildBwrapArgs(base())
    expect(seqIndex(a, ['--dev', '/dev'])).toBeGreaterThan(-1)
    expect(seqIndex(a, ['--proc', '/proc'])).toBeGreaterThan(-1)
    expect(a).not.toContain('--dev-bind')
  })

  it('never uses --new-session or --as-pid-1 (kill-tree + exit-status reporting rely on this)', () => {
    const a = buildBwrapArgs(base())
    expect(a).not.toContain('--new-session')
    expect(a).not.toContain('--as-pid-1')
  })

  it('does not touch the environment (--clearenv / --setenv) — env is inherited from spawn', () => {
    const a = buildBwrapArgs(base())
    expect(a).not.toContain('--clearenv')
    expect(a).not.toContain('--setenv')
  })

  it('changes to the cwd inside the namespace', () => {
    expect(seqIndex(buildBwrapArgs(base({ cwd: '/work/here' })), ['--chdir', '/work/here'])).toBeGreaterThan(-1)
  })

  it('ends with [shell, -c, command] and keeps the command a single argv element', () => {
    const command = 'echo "a; b" && rm -rf /tmp/x'
    const a = buildBwrapArgs(base({ command }))
    expect(a.slice(-3)).toEqual(['/bin/bash', '-c', command])
  })

  it('propagates the chosen shell', () => {
    expect(buildBwrapArgs(base({ shell: '/bin/sh' })).slice(-3)).toEqual(['/bin/sh', '-c', 'npm test'])
  })

  const proxy = { tcpPort: 9137, unixSocketPath: '/tmp/he/proxy.sock', forwarderPath: '/tmp/he/forwarder.cjs' }

  it('proxied mode KEEPS the empty network namespace — the forwarder is the only road out', () => {
    const a = buildBwrapArgs(base({ allowNetwork: true, egressProxy: proxy, nodeBin: '/usr/bin/node' }))
    expect(a).toContain('--unshare-net')
  })

  it('proxied mode makes the forwarder the entrypoint, command as verbatim child argv', () => {
    const command = 'curl https://registry.npmjs.org/ && echo "done; ok"'
    const a = buildBwrapArgs(
      base({ allowNetwork: true, egressProxy: proxy, nodeBin: '/usr/bin/node', command })
    )
    const tail = a.slice(a.indexOf('/usr/bin/node'))
    expect(tail).toEqual([
      '/usr/bin/node',
      '/tmp/he/forwarder.cjs',
      '/tmp/he/proxy.sock',
      '24127',
      '--',
      '/bin/bash',
      '-c',
      command
    ])
  })

  it('egress endpoints without a network grant stay fully denied (no forwarder)', () => {
    const a = buildBwrapArgs(base({ allowNetwork: false, egressProxy: proxy, nodeBin: '/usr/bin/node' }))
    expect(a).toContain('--unshare-net')
    expect(a).not.toContain('/tmp/he/forwarder.cjs')
    expect(a.slice(-3)).toEqual(['/bin/bash', '-c', 'npm test'])
  })

  it('a TCP-only endpoint set (no unix socket) cannot be proxied — falls back to full share, not a broken launch', () => {
    // Defensive: the loop always passes unix endpoints on Linux; if it ever
    // didn't, silently launching a forwarder pointing nowhere would break every
    // command. Full share matches the legacy allowNetwork:true meaning.
    const a = buildBwrapArgs(base({ allowNetwork: true, egressProxy: { tcpPort: 9137 } }))
    expect(a).not.toContain('--unshare-net')
    expect(a.slice(-3)).toEqual(['/bin/bash', '-c', 'npm test'])
  })
})

describe('dedupeExisting', () => {
  it('drops non-existent paths', () => {
    const out = dedupeExisting(['/a', '/missing'], {
      exists: (p) => p === '/a',
      realpath: (p) => p
    })
    expect(out).toEqual(['/a'])
  })

  it('de-duplicates by canonical (realpath) path, preserving order', () => {
    const out = dedupeExisting(['/link', '/real', '/real'], {
      exists: () => true,
      realpath: (p) => (p === '/link' ? '/real' : p)
    })
    expect(out).toEqual(['/real'])
  })

  it('drops empty entries', () => {
    expect(dedupeExisting(['', '/a'], { exists: () => true, realpath: (p) => p })).toEqual(['/a'])
  })
})

describe('linuxTmpDirs', () => {
  it('includes tmpdir and /tmp, plus $TMPDIR when set', () => {
    const dirs = linuxTmpDirs({ TMPDIR: '/scratch' })
    expect(dirs).toContain('/tmp')
    expect(dirs).toContain('/scratch')
  })
})

describe('bwrapShell', () => {
  it('prefers /bin/bash when present, else /bin/sh', () => {
    expect(bwrapShell((p) => p === '/bin/bash')).toBe('/bin/bash')
    expect(bwrapShell(() => false)).toBe('/bin/sh')
  })

  it('finds bash outside /bin (e.g. /usr/bin/bash) before dropping to /bin/sh', () => {
    expect(bwrapShell((p) => p === '/usr/bin/bash')).toBe('/usr/bin/bash')
  })
})

describe('probeBwrapUsable', () => {
  it('is true when the probe command exits cleanly', () => {
    expect(probeBwrapUsable({ exec: () => {}, shell: '/bin/sh', bwrapPath: () => '/usr/bin/bwrap' })).toBe(true)
  })

  it('is false when bwrap is missing or unprivileged userns is blocked', () => {
    expect(
      probeBwrapUsable({
        exec: () => {
          throw new Error('bwrap: Creating new namespace failed: Operation not permitted')
        },
        shell: '/bin/sh',
        bwrapPath: () => '/usr/bin/bwrap'
      })
    ).toBe(false)
  })

  it('exercises the network namespace in the probe (catches the userns/loopback failure)', () => {
    let seen: string[] = []
    probeBwrapUsable({
      exec: (_file, args) => {
        seen = args
      },
      shell: '/bin/sh',
      bwrapPath: () => '/usr/bin/bwrap'
    })
    expect(seen).toContain('--unshare-net')
    expect(seen).toContain('--unshare-pid')
  })
})

describe('resolveBwrapPath', () => {
  const at = (...present: string[]) => (p: string) => present.includes(p)

  it('takes the first absolute PATH entry holding bwrap', () => {
    expect(resolveBwrapPath('/opt/x/bin:/usr/local/bin:/usr/bin', at('/usr/local/bin/bwrap', '/usr/bin/bwrap'))).toBe(
      '/usr/local/bin/bwrap'
    )
  })

  it('skips relative and empty entries, so a workspace-planted bwrap is never chosen', () => {
    // `.`, `bin`, and the empty entries (leading, doubled, trailing `:`) all mean a
    // directory relative to the spawn cwd, which is the workspace.
    const seen: string[] = []
    const exists = (p: string): boolean => {
      seen.push(p)
      return true
    }
    expect(resolveBwrapPath(':.:bin:node_modules/.bin::/usr/bin:', exists)).toBe('/usr/bin/bwrap')
    expect(seen).toEqual(['/usr/bin/bwrap'])
  })

  it('is undefined when only relative entries hold one, or none does', () => {
    expect(resolveBwrapPath('.:bin', () => true)).toBeUndefined()
    expect(resolveBwrapPath('/usr/bin:/bin', () => false)).toBeUndefined()
    expect(resolveBwrapPath('', () => true)).toBeUndefined()
  })
})

describe('probeBwrapUsable bwrap path', () => {
  it('probes the resolved absolute path, never the bare name', () => {
    let file = ''
    probeBwrapUsable({ exec: (f) => void (file = f), shell: '/bin/sh', bwrapPath: () => '/usr/local/bin/bwrap' })
    expect(file).toBe('/usr/local/bin/bwrap')
  })

  it('is false without running anything when no absolute PATH entry holds bwrap', () => {
    let ran = false
    expect(
      probeBwrapUsable({ exec: () => void (ran = true), shell: '/bin/sh', bwrapPath: () => undefined })
    ).toBe(false)
    expect(ran).toBe(false)
  })
})

describe('probeBwrapUsableAsync', () => {
  afterEach(() => {
    resetBwrapProbeCache()
  })

  const bwrapPath = (): string => '/usr/bin/bwrap'

  it('is true when the probe command succeeds, false when it fails', async () => {
    expect(await probeBwrapUsableAsync({ run: async () => true, shell: '/bin/sh', bwrapPath })).toBe(true)
    expect(await probeBwrapUsableAsync({ run: async () => false, shell: '/bin/sh', bwrapPath })).toBe(false)
  })

  it('counts a probe that fails in any other way as unusable', async () => {
    const run = async (): Promise<boolean> => {
      throw new Error('spawn EACCES')
    }
    expect(await probeBwrapUsableAsync({ run, shell: '/bin/sh', bwrapPath })).toBe(false)
  })

  it('runs exactly the synchronous probe command', async () => {
    let syncCall: [string, string[]] | undefined
    let asyncCall: [string, string[]] | undefined
    const bwrapPath = (): string => '/usr/local/bin/bwrap'
    probeBwrapUsable({ exec: (file, args) => void (syncCall = [file, args]), shell: '/bin/sh', bwrapPath })
    await probeBwrapUsableAsync({
      run: async (file, args) => ((asyncCall = [file, args]), true),
      shell: '/bin/sh',
      bwrapPath
    })
    expect(asyncCall).toEqual(syncCall)
    expect(asyncCall?.[0]).toBe('/usr/local/bin/bwrap')
  })

  it('is false without running anything when no absolute PATH entry holds bwrap', async () => {
    let ran = false
    const run = async (): Promise<boolean> => ((ran = true), true)
    expect(await probeBwrapUsableAsync({ run, shell: '/bin/sh', bwrapPath: () => undefined })).toBe(false)
    expect(ran).toBe(false)
  })

  it("gives this host's synchronous answer, and shares it with the synchronous probe", async () => {
    resetBwrapProbeCache()
    const sync = probeBwrapUsable()
    resetBwrapProbeCache()
    const first = probeBwrapUsableAsync()
    // Callers that ask while it runs share the one probe.
    expect(probeBwrapUsableAsync()).toBe(first)
    expect(await first).toBe(sync)
    // Memoized both ways: the synchronous form now answers from it without a spawn.
    expect(probeBwrapUsable()).toBe(sync)
    expect(await probeBwrapUsableAsync()).toBe(sync)
  })
})

describe('runProbeCommand', () => {
  it('is true for a clean exit', async () => {
    expect(await runProbeCommand(process.execPath, ['-e', ''])).toBe(true)
  })

  it('is false for a non-zero exit or a missing binary', async () => {
    expect(await runProbeCommand(process.execPath, ['-e', 'process.exit(3)'])).toBe(false)
    expect(await runProbeCommand(join(tmpdir(), 'houston-no-such-binary'), [])).toBe(false)
  })

  it('is false for a command killed at the timeout', { timeout: 10_000 }, async () => {
    expect(await runProbeCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 300, 5000)).toBe(false)
  })

  it('gives up on a command that ignores the kill, as unusable', { timeout: 10_000 }, async () => {
    const stubborn = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"
    expect(await runProbeCommand(process.execPath, ['-e', stubborn], 800, 1600)).toBe(false)
  })

  it('hands what the command wrote to stderr to onStderr', async () => {
    let seen = ''
    const ok = await runProbeCommand(
      process.execPath,
      ['-e', "process.stderr.write('bwrap: loopback: Failed RTM_NEWADDR'); process.exit(1)"],
      3000,
      4000,
      (t) => (seen += t)
    )
    expect(ok).toBe(false)
    expect(seen).toBe('bwrap: loopback: Failed RTM_NEWADDR')
  })
})

describe('diagnoseBwrapFailure', () => {
  const LOOPBACK = 'bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted\n'
  const input = (over: Partial<BwrapDiagnosisInput> = {}): BwrapDiagnosisInput => ({
    bwrapFound: true,
    stderr: LOOPBACK,
    read: () => undefined,
    exists: () => false,
    env: {},
    ...over
  })
  const sysctls =
    (values: Record<string, string>) =>
    (p: string): string | undefined =>
      values[p]

  it('names a missing bwrap first, with the install command', () => {
    const r = diagnoseBwrapFailure(input({ bwrapFound: false, read: sysctls({ [APPARMOR_USERNS_SYSCTL]: '1' }) }))
    expect(r.cause).toBe('bwrap-missing')
    expect(r.fix).toContain('apt install bubblewrap')
  })

  it("blames AppArmor's userns restriction (stock Ubuntu 24.04) and gives both fixes", () => {
    const r = diagnoseBwrapFailure(input({ read: sysctls({ [APPARMOR_USERNS_SYSCTL]: '1' }) }))
    expect(r.cause).toBe('apparmor-userns')
    expect(r.summary).toContain('kernel.apparmor_restrict_unprivileged_userns=1')
    expect(r.fix).toContain('AppArmor profile')
    expect(r.fix).toContain('sysctl -w kernel.apparmor_restrict_unprivileged_userns=0')
  })

  it('blames AppArmor for a uid-map refusal or a silent failure too', () => {
    const read = sysctls({ [APPARMOR_USERNS_SYSCTL]: '1' })
    expect(diagnoseBwrapFailure(input({ read, stderr: 'bwrap: setting up uid map: Permission denied' })).cause).toBe(
      'apparmor-userns'
    )
    expect(diagnoseBwrapFailure(input({ read, stderr: '' })).cause).toBe('apparmor-userns')
  })

  it('does not blame AppArmor for a failure that got past namespace setup', () => {
    const r = diagnoseBwrapFailure(
      input({ read: sysctls({ [APPARMOR_USERNS_SYSCTL]: '1' }), stderr: 'bwrap: execvp /bin/bash: No such file or directory' })
    )
    expect(r.cause).toBe('unknown')
    expect(r.summary).toContain('execvp /bin/bash')
  })

  it('does not blame AppArmor when the restriction is off', () => {
    expect(diagnoseBwrapFailure(input({ read: sysctls({ [APPARMOR_USERNS_SYSCTL]: '0' }) })).cause).toBe('unknown')
  })

  it('names a container before AppArmor, since fixing the host would not help', () => {
    const read = sysctls({ [APPARMOR_USERNS_SYSCTL]: '1' })
    expect(diagnoseBwrapFailure(input({ read, exists: (p) => p === '/.dockerenv' })).cause).toBe('container')
    expect(diagnoseBwrapFailure(input({ read, exists: (p) => p === '/run/.containerenv' })).cause).toBe('container')
    expect(diagnoseBwrapFailure(input({ read, env: { container: 'podman' } })).cause).toBe('container')
  })

  it('names user namespaces switched off outright', () => {
    const clone = diagnoseBwrapFailure(input({ read: sysctls({ '/proc/sys/kernel/unprivileged_userns_clone': '0' }) }))
    expect(clone).toMatchObject({ cause: 'userns-disabled' })
    expect(clone.fix).toContain('unprivileged_userns_clone=1')
    const max = diagnoseBwrapFailure(input({ read: sysctls({ '/proc/sys/user/max_user_namespaces': '0' }) }))
    expect(max).toMatchObject({ cause: 'userns-disabled' })
    expect(max.fix).toContain('max_user_namespaces')
  })

  it("quotes bubblewrap's first line, capped, when the cause is unknown", () => {
    const r = diagnoseBwrapFailure(input({ stderr: `\n  bwrap: ${'x'.repeat(500)}\nsecond line` }))
    expect(r.cause).toBe('unknown')
    expect(r.summary).not.toContain('second line')
    expect(r.summary.length).toBeLessThan(300)
    expect(diagnoseBwrapFailure(input({ stderr: '' })).summary).toBe('bubblewrap could not set up its sandbox')
    expect(diagnoseBwrapFailure(input({ stderr: 'bwrap: \u001b]0;pwned\u0007odd' })).summary).toBe(
      'bubblewrap could not set up its sandbox (bwrap: ]0;pwnedodd)'
    )
  })
})

// A stand-in bwrap that fails the way AppArmor makes the real one fail. POSIX only:
// the probe execs it directly.
describe.skipIf(process.platform === 'win32')('bwrapUnavailableReason', () => {
  let dir: string | undefined
  afterEach(() => {
    resetBwrapProbeCache()
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })
  const fakeBwrap = (ok = false): string => {
    dir = mkdtempSync(join(tmpdir(), 'houston-fake-bwrap-'))
    const file = join(dir, 'bwrap')
    writeFileSync(
      file,
      ok ? '#!/bin/sh\nexit 0\n' : '#!/bin/sh\necho "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" >&2\nexit 1\n'
    )
    chmodSync(file, 0o755)
    return file
  }
  const host = { bwrapFound: true, exists: () => false, env: {} }

  it('is undefined when the probe succeeded', () => {
    resetBwrapProbeCache()
    const file = fakeBwrap(true)
    expect(probeBwrapUsable({ bwrapPath: () => file, shell: '/bin/sh' })).toBe(true)
    expect(bwrapUnavailableReason(host)).toBeUndefined()
  })

  it("explains the synchronous probe's failure from what bwrap printed", () => {
    resetBwrapProbeCache()
    const file = fakeBwrap()
    expect(probeBwrapUsable({ bwrapPath: () => file, shell: '/bin/sh' })).toBe(false)
    expect(bwrapUnavailableReason({ ...host, read: (p) => (p === APPARMOR_USERNS_SYSCTL ? '1' : undefined) })?.cause).toBe(
      'apparmor-userns'
    )
    expect(bwrapUnavailableReason({ ...host, read: () => undefined })?.summary).toContain('RTM_NEWADDR')
  })

  it("explains the asynchronous probe's failure the same way", async () => {
    resetBwrapProbeCache()
    const file = fakeBwrap()
    expect(await probeBwrapUsableAsync({ bwrapPath: () => file, shell: '/bin/sh' })).toBe(false)
    expect(bwrapUnavailableReason({ ...host, read: () => undefined })?.summary).toContain('RTM_NEWADDR')
  })
})

describe('BubblewrapBackend', () => {
  it('launches via bwrap, detached, and reports confinement honestly', () => {
    const launch = BubblewrapBackend.buildLaunch({
      command: 'echo hi',
      roots: ['/'],
      allowNetwork: false,
      cwd: '/'
    })
    // Always an absolute path (see resolveBwrapPath), never the bare name a spawn would
    // look up on the child's PATH from the workspace.
    expect(launch.file.startsWith('/')).toBe(true)
    expect(launch.file.endsWith('/bwrap')).toBe(true)
    expect(launch.detached).toBe(true)
    expect(launch.windowsHide).toBe(false)
    expect(seqIndex(launch.args, ['--ro-bind', '/', '/'])).toBe(0)
    expect(launch.args.slice(-2)).toEqual(['-c', 'echo hi'])
    expect(BubblewrapBackend.sandboxed).toBe(true)
    expect(BubblewrapBackend.confinesNetwork).toBe(true)
  })

  it('proxied launch carries the forwarder env (RUN_AS_NODE + inner-port proxy vars)', () => {
    const launch = BubblewrapBackend.buildLaunch({
      command: 'curl https://registry.npmjs.org/',
      roots: ['/'],
      allowNetwork: true,
      egressProxy: {
        tcpPort: 9137,
        unixSocketPath: '/tmp/he/proxy.sock',
        forwarderPath: '/tmp/he/forwarder.cjs'
      },
      cwd: '/'
    })
    expect(launch.args).toContain('--unshare-net')
    expect(launch.args).toContain('/tmp/he/forwarder.cjs')
    expect(launch.env?.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(launch.env?.HTTPS_PROXY).toBe('http://127.0.0.1:24127')
    expect(launch.env?.NO_PROXY).toContain('localhost')
  })

  it("puts the run's egress token in the forwarder's proxy URL", () => {
    const launch = BubblewrapBackend.buildLaunch({
      command: 'npm ci',
      roots: ['/'],
      allowNetwork: true,
      egressProxy: {
        tcpPort: 9137,
        unixSocketPath: '/tmp/he/proxy.sock',
        forwarderPath: '/tmp/he/forwarder.cjs',
        token: 'abc123'
      },
      cwd: '/'
    })
    expect(launch.env?.HTTPS_PROXY).toBe('http://houston:abc123@127.0.0.1:24127')
  })

  it('unproxied launches carry no env overrides', () => {
    const launch = BubblewrapBackend.buildLaunch({
      command: 'echo hi',
      roots: ['/'],
      allowNetwork: true,
      cwd: '/'
    })
    expect(launch.env).toBeUndefined()
  })
})
