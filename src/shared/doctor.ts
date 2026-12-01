/**
 * `/doctor`: the "why isn't this working" report — the graded facts, shared by the
 * terminal (which paints them, see `tui-doctor.ts`) and the desktop app (which
 * renders them in a panel). Pure: the host gathers the facts (probing binaries,
 * reading settings) and this grades them, so the report is unit-testable without a
 * machine to probe and identical across clients.
 */

import type { SandboxStatus } from './types'

/** One checked thing. `warn` is "works, but you should know"; `fail` is broken. */
export interface DoctorCheck {
  label: string
  status: 'ok' | 'warn' | 'fail'
  detail: string
  /** What to do about it — shown only for warn/fail. */
  fix?: string
}

export interface DoctorReport {
  groups: { title: string; checks: DoctorCheck[] }[]
}

/** The facts the host probes for; kept as data so `buildDoctorReport` stays pure. */
export interface DoctorFacts {
  version: string
  nodeVersion: string
  platform: string
  cwd: string
  settingsPath: string
  /** OS sandbox backend id, and whether it actually confines. */
  sandbox: SandboxStatus
  /** Configured providers: does each have a usable key, and is an env var overriding it? */
  providers: { id: string; requiresKey: boolean; hasKey: boolean; shadowedByEnv?: string }[]
  /** The provider/model this session is running. */
  active: { providerId: string; model: string } | null
  mcp: { id: string; state: 'connected' | 'needs-auth' | 'error' | 'idle'; detail?: string }[]
  /** External binaries the agent shells out to. */
  binaries: { name: string; path: string | null; purpose: string }[]
  /**
   * Terminal capabilities — only meaningful for the interactive terminal client.
   * Absent for the desktop app, whose report simply omits the Terminal group.
   */
  terminal?: { tty: boolean; color: boolean; columns: number; term: string }
  /**
   * Newer release, when the update check found one. `hint` is the upgrade command for
   * how this copy was installed (terminal clients); without it the fix is the download link.
   */
  update: { latest: string; url: string; hint?: string } | null
  /**
   * How this copy was installed (npm, homebrew, install-script, ...) and the command
   * that upgrades it. Terminal clients only; the desktop app updates itself.
   */
  install?: { method: string; upgrade: string }
  /**
   * Language servers Houston can drive: whether each is installed and whether the
   * workspace looks like it uses that language. Absent on hosts that don't probe them.
   */
  languageServers?: {
    id: string
    name: string
    path: string | null
    source?: string
    usedByProject: boolean
    installHint: string
    /**
     * The dependency cache an installed server reads (Go module cache, Cargo registry),
     * for servers that have one: how many of the project's dependencies it lacks.
     */
    depCache?: { name: string; path: string; missing: number; total: number; fix: string }
  }[]
  /** Why installed servers won't start here, if they won't (see IntegrationsInfo). */
  languageServersBlocked?: 'disabled' | 'unsandboxed' | 'needs-git-bash'
}

/** The "Language servers" group: installed servers, missing ones this project needs, and a blocked host. */
function languageServerChecks(f: DoctorFacts): DoctorCheck[] {
  const servers = f.languageServers ?? []
  const checks: DoctorCheck[] = []
  if (f.languageServersBlocked) {
    const why = {
      disabled: { detail: 'turned off (in settings, or by HOUSTON_LSP=off)', fix: 'turn language servers on in Settings > Tools' },
      unsandboxed: {
        detail: 'off: no OS sandbox on this host to confine them',
        fix: 'turn them on explicitly in Settings > Tools if you accept running them unconfined'
      },
      'needs-git-bash': { detail: 'off: they need Git for Windows (Git Bash)', fix: 'install Git for Windows, then restart Houston' }
    }[f.languageServersBlocked]
    checks.push({ label: 'language servers', status: 'warn', ...why })
  }
  const missing: string[] = []
  for (const s of servers) {
    if (s.path && s.usedByProject && s.depCache && s.depCache.missing > 0) {
      const { name, path, missing, total, fix } = s.depCache
      checks.push({
        label: s.id,
        status: 'warn',
        detail: `installed, but ${missing} of this project's ${total} dependencies aren't in the ${name} at ${path}, so it can't see them`,
        fix
      })
    } else if (s.path) {
      checks.push({ label: s.id, status: 'ok', detail: s.source === 'workspace' ? `${s.path} (project)` : s.path })
    } else if (s.usedByProject) {
      checks.push({
        label: s.id,
        status: 'warn',
        detail: `not installed; this project uses ${s.name}`,
        fix: s.installHint
      })
    } else {
      missing.push(s.id)
    }
  }
  if (missing.length) checks.push({ label: 'not installed', status: 'ok', detail: `${missing.join(', ')} (optional)` })
  return checks
}

/**
 * Which app shows the report: its fix hints name that app's own way of doing it.
 * `shell` is `houston doctor`, run from a shell with no session to type a slash
 * command into, so its fixes are `houston` commands.
 */
export type DoctorClient = 'terminal' | 'desktop' | 'shell'

/**
 * The fix hints that differ by client. The terminal has slash commands (`/login`,
 * `/model`); the desktop has Settings pages and the model picker, and typing a
 * terminal command there would do nothing.
 */
const FIXES: Record<
  DoctorClient,
  { noKey: (id: string) => string; noProviders: string; noModel: string; mcpAuth: (id: string) => string }
> = {
  terminal: {
    noKey: (id) => `run /login and pick ${id}`,
    noProviders: 'run /login to add one',
    noModel: 'run /login, or /model <id>',
    // `/mcp login` takes the server's number in the `/mcp` list, not its id.
    mcpAuth: () => 'run /mcp to find its number, then /mcp login <n>'
  },
  desktop: {
    noKey: (id) => `add a key for ${id} in Settings > Providers & Models`,
    noProviders: 'connect one in Settings > Providers & Models',
    noModel: 'pick one in the model menu above the message box',
    mcpAuth: () => 'sign in from Settings > MCP Servers'
  },
  shell: {
    noKey: (id) => `houston providers set-key ${id}`,
    noProviders: 'houston providers add <id>, or run houston and /login',
    noModel: 'run houston and pick one with /login, or pass --model <id>',
    mcpAuth: (id) => `houston mcp login ${id}`
  }
}

/**
 * Turn probed facts into the graded report. Pure. `client` picks the fix hints: the
 * desktop's point at its own Settings and menus, and it skips the environment-key
 * warning, since the desktop app never reads API keys from the environment.
 */
export function buildDoctorReport(f: DoctorFacts, client: DoctorClient = 'terminal'): DoctorReport {
  const fixes = FIXES[client]
  const providerChecks: DoctorCheck[] = f.providers.map((p) => {
    if (!p.requiresKey) return { label: p.id, status: 'ok', detail: 'no key needed' }
    if (!p.hasKey) {
      return { label: p.id, status: 'warn', detail: 'no API key', fix: fixes.noKey(p.id) }
    }
    if (p.shadowedByEnv && client !== 'desktop') {
      // Not broken, but the cause of "I changed my key and nothing happened".
      return {
        label: p.id,
        status: 'warn',
        detail: `key set, but ${p.shadowedByEnv} in your environment takes precedence`,
        fix: `unset ${p.shadowedByEnv} to use the stored key`
      }
    }
    return { label: p.id, status: 'ok', detail: 'key set' }
  })
  if (!f.providers.length) {
    providerChecks.push({
      label: 'providers',
      status: 'fail',
      detail: 'none configured',
      fix: fixes.noProviders
    })
  } else if (!f.active) {
    providerChecks.push({
      label: 'active model',
      status: 'fail',
      detail: 'none selected',
      fix: fixes.noModel
    })
  }

  const groups: DoctorReport['groups'] = [
    {
      title: 'Houston',
      checks: [
        {
          label: 'version',
          status: f.update ? 'warn' : 'ok',
          detail: f.update ? `${f.version} (${f.update.latest} available)` : f.version,
          ...(f.update ? { fix: f.update.hint ?? `download it at ${f.update.url}` } : {})
        },
        ...(f.install
          ? [{ label: 'install', status: 'ok' as const, detail: `${f.install.method} (upgrade: ${f.install.upgrade})` }]
          : []),
        { label: 'node', status: 'ok', detail: f.nodeVersion },
        { label: 'platform', status: 'ok', detail: f.platform },
        { label: 'settings', status: 'ok', detail: f.settingsPath },
        { label: 'workspace', status: 'ok', detail: f.cwd }
      ]
    },
    {
      title: 'Model',
      checks: [
        ...(f.active
          ? [{ label: 'active', status: 'ok' as const, detail: `${f.active.providerId} / ${f.active.model}` }]
          : []),
        ...providerChecks
      ]
    },
    {
      title: 'Sandbox',
      checks: [
        f.sandbox.enforced
          ? { label: 'shell sandbox', status: 'ok', detail: `enforced (${f.sandbox.backend})` }
          : {
              // Honest, not reassuring: commands really do run unconfined here. When
              // the cause is known, say it and how to fix it rather than only that.
              label: 'shell sandbox',
              status: 'warn',
              detail: f.sandbox.reason
                ? `NOT enforced on this host (${f.sandbox.backend}): ${f.sandbox.reason.summary}`
                : `NOT enforced on this host (${f.sandbox.backend})`,
              fix: f.sandbox.reason
                ? `${f.sandbox.reason.fix}. Until then shell commands run unconfined`
                : 'shell commands run unconfined; approve them with that in mind'
            }
      ]
    },
    {
      title: 'Tools',
      checks: f.binaries.map((b) => ({
        label: b.name,
        status: b.path ? 'ok' : 'warn',
        detail: b.path ?? 'not found on PATH',
        ...(b.path ? {} : { fix: `install it to use ${b.purpose}` })
      }))
    },
    // Only on hosts that probe language servers, so a report without them is unchanged.
    ...(f.languageServers || f.languageServersBlocked
      ? [{ title: 'Language servers', checks: languageServerChecks(f) }]
      : []),
    {
      title: 'MCP',
      checks: f.mcp.map((m) => ({
        label: m.id,
        status: m.state === 'connected' ? 'ok' : m.state === 'error' ? 'fail' : 'warn',
        detail:
          m.state === 'connected'
            ? (m.detail ?? 'connected')
            : m.state === 'needs-auth'
              ? 'needs sign-in'
              : m.state === 'idle'
                ? 'not connected yet'
                : (m.detail ?? 'failed to connect'),
        ...(m.state === 'needs-auth' ? { fix: fixes.mcpAuth(m.id) } : {})
      }))
    }
  ]

  // The Terminal group only applies to the interactive terminal client.
  if (f.terminal) {
    const t = f.terminal
    groups.push({
      title: 'Terminal',
      checks: [
        {
          label: 'tty',
          status: t.tty ? 'ok' : 'warn',
          detail: t.tty ? `${t.columns} columns` : 'not a terminal',
          ...(t.tty ? {} : { fix: 'interactive mode needs a terminal; use -p for pipes' })
        },
        {
          label: 'color',
          status: 'ok',
          detail: `${t.color ? 'on' : 'off'} (TERM=${t.term || 'unset'})`
        },
        {
          // The tools that drive a browser engine exist only in the desktop app, and a
          // terminal session drops them from the agent's tool list without a word.
          label: 'app screenshots',
          status: 'ok',
          detail: 'desktop app only: looking at the running app (view_localhost) and rendering mockups need it'
        }
      ]
    })
  }

  return { groups }
}
