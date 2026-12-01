import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, readlink, rmdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { runGitCapture } from './gitRead'

/**
 * Catches a sandboxed command planting a project control file: a file inside the
 * workspace that something else runs, unconfined, later (see PROTECTED_DIRS in
 * sensitive-paths.ts). A dependency's `postinstall` that writes `.vscode/tasks.json`
 * with `runOn: folderOpen` runs as the user the next time they open the folder; an
 * `.envrc` runs on their next `cd`; a `.husky/` script on their next commit.
 *
 * The file tools, and a shell command that names one of these paths, already ask
 * before writing (isProtectedControlPath / shellWritesProtectedPath). A command that
 * writes one without naming it (an install script, a generator, a path built at run
 * time) is caught here instead: the git guard (gitGuard.ts) snapshots these paths
 * alongside each root's git data and reports a new, changed, or removed file right
 * after the command, with Undo and Keep.
 *
 * Only these paths are read, and only at each root's top level, where the programs
 * that act on them look (an editor opens the folder, direnv walks up to the nearest
 * `.envrc`, git runs `.husky` through `core.hooksPath`, CI reads `.github/workflows`).
 * Cheap by construction: a snapshot is one `readdir` of each root, a `readdir` and
 * `lstat` per entry under the control folders, and a read only of a file whose
 * metadata changed since the last snapshot (see {@link ControlSnapshotter}).
 */

/** Folders at a root's top level whose whole contents are watched (lowercase). */
const TOP_DIRS = new Set(['.houston', '.vscode', '.idea', '.husky', '.devcontainer'])
/** Files at a root's top level that are watched (lowercase). */
const TOP_FILES = new Set(['.envrc', '.mcp.json'])
/** Folders under `.github` that are watched (lowercase). */
const GITHUB_DIRS = new Set(['workflows', 'actions'])

/**
 * Paths under the control folders left out (lowercase, `/`-separated, relative to the
 * root): Houston's own worktrees (whole checkouts it creates there), the memory folder
 * when the workspace is the home folder, and the files a JetBrains IDE rewrites on its
 * own while the project is open (window layout, shelved changes, usage counters), which
 * would otherwise be reported after every command.
 */
const EXCLUDED = new Set([
  '.houston/worktrees',
  '.houston/memory',
  '.idea/workspace.xml',
  '.idea/shelf',
  '.idea/usage.statistics.xml',
  '.idea/datasources',
  '.idea/datasources.local.xml',
  '.idea/httprequests'
])

/** Entries recorded one by one per root; past this they are fingerprinted together. */
export const MAX_CONTROL_ENTRIES = 2000
/** Entries looked at per root at all; past this, changes go unseen (see {@link OVERFLOW}). */
const MAX_CONTROL_WALK = 20_000
/** Folder depth walked under a control folder. */
const MAX_DEPTH = 16
/** Files larger than this are fingerprinted by metadata, never read. */
const MAX_READ_BYTES = 256 * 1024
/**
 * A file whose times are this recent is read again even when its metadata matches the
 * cache: a same-size rewrite within the file system's timestamp precision (coarse on
 * some, Windows' among them) leaves every field as it was. Git's "racily clean" rule.
 */
const RACY_MS = 2000
/** File bytes one snapshotter keeps for undo, across all its files. */
const MAX_KEPT_BYTES = 8 * 1024 * 1024

/**
 * Stands for the entries past {@link MAX_CONTROL_ENTRIES}: their paths and metadata
 * fingerprinted together, so a file added or changed among them is still reported.
 */
export const OVERFLOW = '(more control files than Houston reads)'

/** One file or symbolic link under a control path, as found. */
export interface ControlEntry {
  type: 'file' | 'symlink'
  /**
   * The git blob id (SHA-1) of the bytes, or of the link's target; for a file too large
   * to read, a fingerprint of its metadata (`stat:…`).
   */
  hash: string
  mode: number
  /** The bytes, kept for undo when small enough. */
  content?: Buffer
  /** A link's target. */
  target?: string
}

/** The control files of one root. */
export interface ControlSnap {
  /** Absolute path → entry. */
  entries: Map<string, ControlEntry>
  /** Folders seen under the control paths (absolute), so an undo can tidy up new ones. */
  dirs: Set<string>
}

/** A git blob id for `bytes` (SHA-1, as `git hash-object` gives in an ordinary repository). Pure. */
export function gitBlobId(bytes: Buffer | string): string {
  const buf = typeof bytes === 'string' ? Buffer.from(bytes) : bytes
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
}

/** `p` relative to `root`, lowercase with `/` separators. */
function relKey(root: string, p: string): string {
  return relative(root, p).replace(/\\/g, '/').toLowerCase()
}

/**
 * Builds control snapshots, reading a file again only when its metadata changed or it
 * changed too recently to tell (see {@link RACY_MS}). The key includes `ctime`, which
 * nothing but the kernel sets, so a rewrite that restores the old size and mtime is
 * still read again.
 */
export class ControlSnapshotter {
  private cache = new Map<string, { key: string; entry: ControlEntry }>()
  private keptBytes = 0

  async snapshot(root: string): Promise<ControlSnap> {
    const snap: ControlSnap = { entries: new Map(), dirs: new Set() }
    let top: string[]
    try {
      top = (await readdir(root)).sort()
    } catch {
      return snap
    }
    const state = { seen: 0, overflow: null as ReturnType<typeof createHash> | null, capped: false }
    const visit = async (p: string, depth: number, watched: boolean): Promise<void> => {
      if (EXCLUDED.has(relKey(root, p))) return
      if (state.seen >= MAX_CONTROL_WALK) {
        state.capped = true
        return
      }
      state.seen++
      let st
      try {
        st = await lstat(p)
      } catch {
        return // Vanished mid-walk: the next snapshot sees it.
      }
      if (st.isDirectory()) {
        if (!watched) return
        snap.dirs.add(p)
        if (depth >= MAX_DEPTH) return
        let names: string[]
        try {
          names = (await readdir(p)).sort()
        } catch {
          return
        }
        for (const n of names) await visit(join(p, n), depth + 1, true)
        return
      }
      if (!st.isFile() && !st.isSymbolicLink()) return
      const key = `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}:${st.mode}`
      if (snap.entries.size >= MAX_CONTROL_ENTRIES) {
        // Fingerprinted by path and metadata only, never read.
        state.overflow ??= createHash('sha256')
        state.overflow.update(`${relKey(root, p)}\0${key}\0`)
        return
      }
      const recent = Date.now() - Math.max(st.mtimeMs, st.ctimeMs) < RACY_MS
      const entry = await this.entry(p, key, st.isSymbolicLink(), st.size, st.mode & 0o7777, recent)
      if (entry) snap.entries.set(p, entry)
    }
    for (const name of top) {
      const lower = name.toLowerCase()
      const p = join(root, name)
      if (TOP_FILES.has(lower)) await visit(p, 0, false)
      else if (TOP_DIRS.has(lower)) await visit(p, 0, true)
      else if (lower === '.github') {
        // `.github` itself is a link: record it (a link to a folder of workflows).
        const st = await lstat(p).catch(() => null)
        if (!st) continue
        if (!st.isDirectory()) {
          await visit(p, 0, false)
          continue
        }
        const names = (await readdir(p).catch(() => [] as string[])).sort()
        for (const n of names) if (GITHUB_DIRS.has(n.toLowerCase())) await visit(join(p, n), 1, true)
      }
    }
    if (state.overflow || state.capped) {
      const h = state.overflow ?? createHash('sha256')
      if (state.capped) h.update('(walk capped)')
      snap.entries.set(join(root, OVERFLOW), { type: 'file', hash: h.digest('hex'), mode: 0 })
    }
    return snap
  }

  private async entry(
    p: string,
    key: string,
    link: boolean,
    size: number,
    mode: number,
    recent: boolean
  ): Promise<ControlEntry | null> {
    const hit = this.cache.get(p)
    if (hit && hit.key === key && !recent) return hit.entry
    let entry: ControlEntry
    try {
      if (link) {
        const target = await readlink(p)
        entry = { type: 'symlink', hash: gitBlobId(target), mode, target }
      } else if (size > MAX_READ_BYTES) {
        entry = { type: 'file', hash: `stat:${key}`, mode }
      } else {
        const buf = await readFile(p)
        entry = { type: 'file', hash: gitBlobId(buf), mode }
        if (this.keptBytes + buf.length <= MAX_KEPT_BYTES) {
          entry.content = buf
          this.keptBytes += buf.length
        }
      }
    } catch {
      return null
    }
    if (hit?.entry.content) this.keptBytes -= hit.entry.content.length
    this.cache.set(p, { key, entry })
    // Entries for files no longer seen stay until this snapshotter goes (one run): a
    // run sees a bounded set of paths, at most {@link MAX_CONTROL_ENTRIES} per root.
    return entry
  }
}

/** A control file that is new, changed, or gone since the baseline. */
export interface ControlChange {
  kind: 'control'
  /** The root it lies in. */
  repo: string
  file: string
  before?: ControlEntry
  after?: ControlEntry
  /** Husky's own generated hook shims (see {@link isHuskyGenerated}): noted, not paused on. */
  known: boolean
}

/** The differences between two snapshots of one root's control files. Pure. */
export function diffControl(root: string, before: ControlSnap | undefined, after: ControlSnap): ControlChange[] {
  const out: ControlChange[] = []
  const prev = before?.entries ?? new Map<string, ControlEntry>()
  for (const [file, entry] of after.entries) {
    const b = prev.get(file)
    // A mode change alone runs nothing new: every program here reads these files (or
    // runs them through `sh`); none needs the executable bit.
    if (b && b.type === entry.type && b.hash === entry.hash) continue
    out.push({ kind: 'control', repo: root, file, ...(b ? { before: b } : {}), after: entry, known: false })
  }
  for (const [file, entry] of prev) {
    if (!after.entries.has(file)) out.push({ kind: 'control', repo: root, file, before: entry, known: false })
  }
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
}

/** The hook shim husky 9 writes for every hook into `.husky/_/`. */
const HUSKY_SHIM = '#!/usr/bin/env sh\n. "$(dirname "$0")/h"'
/** The `.husky/_/husky.sh` husky 9 writes (a deprecation notice for husky 8 hooks). */
const HUSKY_SH =
  'echo "husky - DEPRECATED\n\nPlease remove the following two lines from $0:\n\n#!/usr/bin/env sh\n. \\"\\$(dirname -- \\"\\$0\\")/_/husky.sh\\"\n\nThey WILL FAIL in v10.0.0\n"'

/**
 * Whether `c` is one of the files husky's `prepare` step writes into `.husky/_/`
 * exactly as husky writes them: its `.gitignore`, a hook shim, its `husky.sh` notice,
 * or its runner `h`, which must match the `husky` script of the root's installed husky
 * byte for byte (the runner adds `node_modules/.bin` to PATH, so it already runs what
 * is installed there). A removal there runs nothing. Anything else in `.husky/_/` is
 * asked about like any other control file.
 */
export async function isHuskyGenerated(c: ControlChange): Promise<boolean> {
  const rel = relKey(c.repo, c.file)
  if (!rel.startsWith('.husky/_/') || rel.split('/').length !== 3) return false
  if (!c.after) return true
  if (c.after.type !== 'file' || !c.after.content) return false
  const text = c.after.content.toString('utf8')
  const name = basename(c.file)
  if (name === '.gitignore') return text === '*'
  if (name === 'husky.sh') return text === HUSKY_SH
  if (name === 'h') {
    const installed = await readFile(join(c.repo, 'node_modules', 'husky', 'husky')).catch(() => null)
    return installed !== null && installed.equals(c.after.content)
  }
  return text === HUSKY_SHIM
}

function clip(s: string, max: number): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** One line describing a control change, with paths as `show` displays them. Pure. */
export function describeControlChange(c: ControlChange, show: (p: string) => string): string {
  if (basename(c.file) === OVERFLOW) {
    return `${show(c.repo) || '.'}: control files changed beyond the ${MAX_CONTROL_ENTRIES} Houston reads one by one`
  }
  // A planted file's name is the planter's choice: a newline in it must not start a
  // line of its own in the question.
  // eslint-disable-next-line no-control-regex -- replacing control characters is the point
  const shown = show(c.file).replace(/[\u0000-\u001f\u007f]/g, '?')
  if (!c.after) return `removed ${shown}`
  const verb = c.before ? 'changed' : 'new'
  if (c.after.type === 'symlink') return `${verb} link ${shown} -> ${clip(c.after.target ?? '', 100)}`
  const first = c.after.content ? clip(c.after.content.toString('utf8').split('\n').slice(0, 3).join(' | '), 100) : ''
  return `${verb} ${shown}${first ? `: ${first}` : ''}`
}

/** A shell command (or instruction) that removes a control change by hand. Pure. */
export function manualControlUndo(c: ControlChange): string {
  const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
  if (basename(c.file) === OVERFLOW) return `inspect ${q(dirname(c.file))} by hand`
  if (!c.before) return `rm ${q(c.file)}`
  return `restore ${q(c.file)} from version control or a backup`
}

/**
 * Whether every folder from `root` down to `dir` is a real folder, not a link: an undo
 * writes or removes only along such a path, so a folder swapped for a link to somewhere
 * else (the user's home, another project) can't steer it there. Missing folders are
 * created when `create` is set (a removed file's folder, to put it back).
 */
async function plainPath(root: string, dir: string, create: boolean): Promise<boolean> {
  const rel = relative(root, dir)
  if (rel.startsWith('..') || isAbsolute(rel)) return false
  let at = root
  for (const part of rel ? rel.split(sep) : []) {
    at = join(at, part)
    const st = await lstat(at).catch(() => null)
    if (!st) {
      if (!create) return false
      try {
        await mkdir(at)
      } catch {
        return false
      }
      continue
    }
    if (!st.isDirectory()) return false
  }
  return true
}

/** The entry at `p` now, matched against `e` by type and content. */
async function stillIs(p: string, e: ControlEntry): Promise<boolean> {
  const st = await lstat(p).catch(() => null)
  if (!st) return false
  if (e.type === 'symlink') return st.isSymbolicLink() && gitBlobId(await readlink(p).catch(() => '')) === e.hash
  if (!st.isFile()) return false
  if (e.hash.startsWith('stat:')) return true
  if (st.size > MAX_READ_BYTES) return false
  return gitBlobId(await readFile(p).catch(() => Buffer.alloc(0))) === e.hash
}

/**
 * Put one control change back: remove what is new, restore the bytes (and mode) or link
 * a changed or removed entry had. Only along plain folders inside the root (see
 * {@link plainPath}), and only while the entry is still what the change reported, so a
 * later edit (the user's own, say) isn't clobbered. A file that is not there any more
 * counts as undone. `baselineDirs` are the folders the baseline had: new ones left empty
 * by removing a new file are removed too. Resolves false when it could not be undone.
 */
export async function undoControlChange(c: ControlChange, baselineDirs?: Set<string>): Promise<boolean> {
  if (basename(c.file) === OVERFLOW) return false
  const parent = dirname(c.file)
  try {
    if (!(await plainPath(c.repo, parent, c.before !== undefined))) return false
    if (c.after) {
      if (!(await stillIs(c.file, c.after))) {
        // Already gone counts as undone for a new file; anything else changed it again.
        if (!c.before && !(await lstat(c.file).catch(() => null))) return true
        return false
      }
    } else if (await lstat(c.file).catch(() => null)) {
      // Removed, and something is there again: leave it to the user.
      return false
    }
    if (!c.before) {
      await unlink(c.file)
      // New folders this left empty, innermost first, up to the root.
      for (let d = parent; baselineDirs && d !== c.repo && !baselineDirs.has(d); d = dirname(d)) {
        if (relative(c.repo, d).startsWith('..')) break
        try {
          await rmdir(d)
        } catch {
          break // Not empty (or gone): stop.
        }
      }
      return true
    }
    if (c.before.type === 'symlink') {
      if (c.before.target === undefined) return false
      await unlink(c.file).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e
      })
      await symlink(c.before.target, c.file)
      return true
    }
    if (!c.before.content) return false
    // Unlinked first, so a link planted in its place is removed, not written through.
    await unlink(c.file).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e
    })
    await writeFile(c.file, c.before.content, { flag: 'wx' })
    if (c.before.mode) await chmod(c.file, c.before.mode)
    return true
  } catch {
    return false
  }
}

/** Ref tips (commit ids) at the baseline, from which "came from history" is judged. */
export type RefTips = Set<string>

/** Every ref's commit (tags peeled) and HEAD, via the hardened runner; null outside a repository. */
export async function defaultRefTips(root: string): Promise<RefTips | null> {
  const r = await runGitCapture(['show-ref', '--head', '--hash', '-d'], root)
  // Exit 1 with no output: a repository with no refs at all yet.
  if (!r.ok && !(r.code === 1 && !r.stdout.trim())) return null
  return new Set(r.stdout.split('\n').map((s) => s.trim()).filter((s) => /^[0-9a-f]{40,64}$/.test(s)))
}

/** Tips passed to `rev-list --not` at most; past this only a HEAD that is itself a tip counts. */
const MAX_TIPS_ON_COMMAND_LINE = 1000

/**
 * The changes among `changes` (all in `root`) that only bring the files to what the
 * repository's HEAD commit holds, where that commit was already reachable from a ref
 * when the baseline was taken: what a `git checkout`, `git switch`, or `git reset` to
 * existing history leaves. Those are the project's own files as committed before the
 * run began, not something a command planted, so they aren't asked about. A commit
 * made during the run doesn't count (a command could commit a planted file and check
 * it out), nor does content git would write differently (line endings, filters): those
 * are still asked about. A removed file counts only when HEAD no longer holds it and git
 * tracked it (its old bytes are a blob git has). Best effort: any git failure exempts
 * nothing.
 */
export async function fromHistory(root: string, changes: ControlChange[], tips: RefTips | null): Promise<Set<ControlChange>> {
  const out = new Set<ControlChange>()
  if (!tips || tips.size === 0 || changes.length === 0) return out
  const head = await runGitCapture(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], root)
  const oid = head.ok ? head.stdout.trim() : ''
  if (!/^[0-9a-f]{40,64}$/.test(oid)) return out
  if (!tips.has(oid)) {
    if (tips.size > MAX_TIPS_ON_COMMAND_LINE) return out
    const r = await runGitCapture(['rev-list', '-n', '1', oid, '--not', ...tips], root)
    if (!r.ok || r.stdout.trim()) return out
  }
  // Blob ids here are SHA-1; a SHA-256 repository's never match, so nothing is exempt.
  if (oid.length !== 40) return out
  const rels = changes.map((c) => relative(root, c.file).replace(/\\/g, '/'))
  const r = await runGitCapture(['--literal-pathspecs', 'ls-tree', '-r', '-z', oid, '--', ...rels], root)
  if (!r.ok) return out
  const committed = new Map<string, { mode: string; oid: string }>()
  for (const rec of r.stdout.split('\0')) {
    // `<mode> <type> <oid>\t<path>`
    const m = /^(\d+) blob ([0-9a-f]+)\t(.+)$/s.exec(rec)
    if (m) committed.set(m[3]!, { mode: m[1]!, oid: m[2]! })
  }
  for (const [i, c] of changes.entries()) {
    const at = committed.get(rels[i]!)
    if (!c.after) {
      // A checkout removes only what git tracked, so the old bytes must be a blob git
      // has; an untracked file someone deleted is still asked about.
      if (at || !c.before || c.before.hash.startsWith('stat:')) continue
      const known = await runGitCapture(['cat-file', '-e', `${c.before.hash}^{blob}`], root)
      if (known.ok) out.add(c)
      continue
    }
    if (!at || at.oid !== c.after.hash) continue
    if ((c.after.type === 'symlink') === (at.mode === '120000')) out.add(c)
  }
  return out
}
