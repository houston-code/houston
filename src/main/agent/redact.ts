/**
 * Secret redaction for content that leaves the agent's control boundary — tool
 * results (which flow to the model, the renderer, and the on-disk transcript) and
 * log lines. Two layers are applied, in order:
 *
 *   1. Pattern redaction. Well-known token FORMATS (Anthropic/OpenAI/GitHub/AWS/…)
 *      are matched by shape, so a third-party secret the agent surfaces from the
 *      user's own files — one we hold no stored copy of — is still caught. Kept to
 *      high-precision prefixes only; no entropy guessing, which is noisy on the
 *      code-heavy output agents routinely produce. Shapeless secrets (a hex session
 *      key, a password, an AWS secret access key) are caught by CONTEXT instead: an
 *      assignment whose key NAME says it is a secret has its value masked, in dotenv /
 *      shell (`SESSION_SECRET=…`, `export TOKEN="…"`), INI / TOML (`password = …`,
 *      as in ~/.aws/credentials), YAML (`api_key: …`) and JSON (`"client_secret": "…"`)
 *      form (see {@link maskAssignmentAt} and {@link redactQuotedPairs}).
 *
 *   2. Known-value redaction. The exact secret strings THIS install holds — provider
 *      API keys, OAuth access/refresh tokens, and custom auth-header values (see
 *      `collectSecretValues` in ../secrets.ts) — are replaced wherever they appear,
 *      whatever their shape. This is the load-bearing layer: it stops an agent that
 *      reads an env var or a config file from exfiltrating *this app's own*
 *      credentials by echoing them into a tool result. Zero false positives — only
 *      values we already know to be secret are matched.
 *
 * Running patterns first means a stored key that also matches a known format gets the
 * more informative label (`[redacted:anthropic-key]` over a bare `[redacted:secret]`),
 * while the known-value pass still covers everything the patterns miss.
 *
 * Redaction is one-way and lossy by design: model, UI, and transcript all see a
 * `[redacted:*]` marker in place of the secret. Because the model never receives the
 * plaintext, it can't re-emit it in its own prose, so scrubbing tool results also
 * transitively protects streamed assistant text — no separate streaming pass needed.
 *
 * Pure and Electron-free, so the engine's host boundary (see ../agentHost.ts) stays
 * intact and this is trivially unit-testable.
 */

const marker = (label: string): string => `[redacted:${label}]`

/**
 * Shortest known secret worth matching. Below this an exact-string replace risks
 * clobbering incidental collisions in prose for no real protection. Callers that know
 * a value's provenance (../secrets.ts) apply their own, stricter filter before handing
 * values here; this is only a defensive floor.
 */
const MIN_KNOWN_SECRET_LEN = 5

interface SecretPattern {
  label: string
  re: RegExp
}

/**
 * Ordered most-specific-prefix first, so `sk-ant-…` is labeled `anthropic-key` before
 * the looser `sk-…` OpenAI rule can claim it. Every RegExp MUST carry the `g` flag —
 * `String.replace` only replaces all matches with a global regex (and resets the
 * regex's `lastIndex` around each call, so reusing these module-level values is safe).
 */
const PATTERNS: SecretPattern[] = [
  // Anthropic API keys: `sk-ant-…`.
  { label: 'anthropic-key', re: /sk-ant-[A-Za-z0-9_-]{16,}/g },
  // OpenAI project keys: the `sk-proj-` prefix is distinctive enough to allow `-`/`_`
  // in the body. Must precede the classic rule (which would stop at the first `-`).
  { label: 'openai-key', re: /sk-proj-[A-Za-z0-9_-]{20,}/g },
  // OpenAI classic keys: `sk-` + a long UNBROKEN alphanumeric run. Requiring ≥40 with
  // no separators keeps hyphenated code (e.g. a `sk-loading-spinner…` CSS class) from
  // matching, while real ~48-char keys still do.
  { label: 'openai-key', re: /sk-[A-Za-z0-9]{40,}/g },
  // GitHub tokens: OAuth/app/user/server/refresh family (`gho_`/`ghp_`/`ghu_`/…).
  { label: 'github-token', re: /gh[oprsu]_[A-Za-z0-9]{20,}/g },
  // GitHub fine-grained personal access tokens.
  { label: 'github-token', re: /github_pat_[A-Za-z0-9_]{20,}/g },
  // AWS access key ids: `AKIA` long-lived, `ASIA` temporary — the shape SSO, IAM roles,
  // and STS mint, so it is what an assumed-role session leaves in the environment. The
  // AWS *secret* access key is 40 unprefixed base64 chars with no distinguishing shape;
  // patterning it would match ordinary code and prose, so it is deliberately left out.
  { label: 'aws-access-key-id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  // Google API key.
  { label: 'google-api-key', re: /AIza[0-9A-Za-z_-]{35}/g },
  // Google OAuth tokens: the `ya29.` access token and the `1//` refresh token, both of
  // which `gcloud auth application-default login` writes to
  // ~/.config/gcloud/application_default_credentials.json. The `\b` on the refresh rule
  // is load-bearing: without it a doubled slash in a URL path (`…/v1//some-long-segment`)
  // would match.
  { label: 'google-oauth-token', re: /\bya29\.[A-Za-z0-9_-]{20,}/g },
  { label: 'google-oauth-token', re: /\b1\/\/[A-Za-z0-9_-]{20,}/g },
  // Slack tokens (`xoxb-`/`xoxp-`/`xoxa-`/…).
  { label: 'slack-token', re: /xox[aboprs]-[A-Za-z0-9-]{10,}/g },
  // PEM private-key blocks of any type (RSA/EC/OPENSSH/…), including the payload.
  {
    label: 'private-key',
    re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g
  }
]

/**
 * A key name that says its value is a credential. Tested on the normalized name (see
 * {@link normalizeKeyName}), so `client_secret`, `clientSecret`, `client-secret` and
 * `CLIENT_SECRET` all read the same. `PWD` and `AUTH` only count as whole words: as
 * substrings they hit `AUTHOR`, `PWDIR` and the like.
 */
const SECRET_NAME =
  /(SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|SIGNING_?KEY|ENCRYPTION_?KEY|CREDENTIALS?|(?:^|_)(?:PWD|AUTH)(?:_|$))/

/**
 * Names that mention a secret but hold something else about it: where it lives, how
 * long it lasts, what it is called (`TOKEN_URL`, `JWT_SECRET_FILE`, `TOKEN_TTL`), or a
 * form field / message / setting about it (`passwordField`, `passwordHint`, `authMethods`).
 */
const NOT_A_SECRET_VALUE =
  /_(URL|URI|ENDPOINT|HOST|PORT|PATH|FILE|DIR|TTL|EXPIRY|EXPIRES|EXPIRES_IN|HEADER|NAME|TYPE|LENGTH|ALGORITHM|ALG|MODE|ENABLED|REGION|ID|REF|FIELD|LABEL|PLACEHOLDER|HINT|PROMPT|MESSAGE|ERROR|INPUT|METHOD|METHODS|PROVIDER|SCHEME|STRATEGY|STATUS|SOURCE|PROCESS)$/

/** Words that make a TOKEN/PASSWORD name about counting or policy (`max_tokens`, `tokenizer`). */
const NOT_A_SECRET_WORD = /(?:^|_)(?:TOKENS|TOKENIZER|TOKENIZERS|COUNT|LIMIT|USAGE|MAX|MIN|BUDGET|POLICY)(?:_|$)/

/** Shell variables whose names collide with the secret words: `env` prints the working directory as `PWD=`. */
const SHELL_VARIABLES = new Set(['PWD', 'OLDPWD'])

/** `clientSecret` / `client-secret` / `client.secret` → `CLIENT_SECRET`. */
const normalizeKeyName = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[.-]/g, '_')
    .toUpperCase()

function isSecretName(name: string): boolean {
  if (SHELL_VARIABLES.has(name)) return false
  const key = normalizeKeyName(name)
  return SECRET_NAME.test(key) && !NOT_A_SECRET_VALUE.test(key) && !NOT_A_SECRET_WORD.test(key)
}

/** Values that stand in for a secret rather than being one: `changeme`, `xxx`, `<token>`, booleans. */
const PLACEHOLDER_VALUE =
  /^(?:change[_-]?(?:me|it|this)|replace[_-]?me|todo|tbd|fixme|placeholder|example|dummy|redacted|secret|password|token|none|null|nil|undefined|true|false|yes|no|on|off|x+|\*+|\.+|-+|_+|#+|<[^<>]*>)$/i

/**
 * True when an assigned value is clearly not a literal secret, whatever the syntax:
 * empty, a reference to something else (`$VAR`, `${VAR}`, `{{ .Values.x }}`, `%(x)s`),
 * already masked by a format rule, a placeholder, a version number, or a URL that
 * carries no credentials.
 */
function isNotASecret(value: string): boolean {
  if (!value || value.includes('[redacted:')) return true
  if (/^(?:\$|\{\{|%\(|<%)/.test(value)) return true
  if (PLACEHOLDER_VALUE.test(value) || /^(.)\1+$/.test(value)) return true
  // Stand-ins written into docs, fixtures and already-scrubbed logs.
  if (/redacted|placeholder|change[_-]?me|goes[_-]?here|^your[_-]/i.test(value)) return true
  // A version or version range, as package.json pins a dependency (`"next-auth": "^4.24.0"`).
  if (/^(?:[~^]|[<>]=?|=)?v?\d+(?:\.\d+){1,2}(?:[-+][\w.]+)?(?:\s|$)/.test(value)) return true
  // A path to a file (`GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json`): the file holds
  // the secret, the path does not. Base64 has no `.`, so a secret can't end in an extension.
  if (/^(?:~|\.{1,2})?\/\S*\.[A-Za-z0-9]{1,5}$/.test(value)) return true
  const url = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(value)
  return url !== null && !url[1].includes('@')
}

/**
 * Shortest value masked in a config-file or JSON assignment. Those syntaxes collide
 * with code (`token: string`, `password: z.string()`), so short values are left alone;
 * the plain dotenv `NAME=value` form keeps masking every non-empty value.
 */
const MIN_ASSIGNED_SECRET_LEN = 8

/**
 * A config value, quoted or not, that names something rather than being a secret: an
 * identifier with no digit (`string`, `hashedPassword`, an enum mirror like
 * `TOKEN_EXPIRED: "TOKEN_EXPIRED"`), or a property chain (`process.env.API_KEY`,
 * `caps.auth?.terminal`, `"options.credentials"`). A JWT is three dotted segments too,
 * so `eyJ…` is exempt. Generated secrets almost always carry a digit or a symbol.
 */
const isIdentifierLike = (value: string): boolean =>
  /^[A-Za-z_$][A-Za-z_$]*$/.test(value) ||
  (/^[A-Za-z_$][\w$]*(?:[?!]?\.[A-Za-z_$][\w$]*)+$/.test(value) && !value.startsWith('eyJ'))

/** A bare (unquoted) config value that reads as code or data rather than a secret. */
function isBareNotASecret(value: string): boolean {
  if (value.length < MIN_ASSIGNED_SECRET_LEN || isIdentifierLike(value)) return true
  // Several tokens, calls, indexing, object/array literals and generics: `await getToken()`,
  // `z.string()`, `os.environ["X"]`, `[a, b]`, `Promise<string>`.
  if (/[\s()[\]{}<>]/.test(value) || /[,;]$/.test(value)) return true
  // Numbers, relative and home paths, and YAML aliases/anchors.
  return /^[+-]?\d+(?:\.\d+)?$/.test(value) || /^(?:~|\.\.?)\//.test(value) || /^[*&][\w-]+$/.test(value)
}

/**
 * A quoted config value that is too short, names something (see {@link isIdentifierLike}),
 * or holds whitespace or non-ASCII text: such a string is a message or label
 * (`'Password is required'`, a translated error) far more often than a passphrase.
 */
const isQuotedNotASecret = (value: string): boolean =>
  value.length < MIN_ASSIGNED_SECRET_LEN || /[\s\u0080-￿]/.test(value) || isIdentifierLike(value)

/**
 * What may precede the key on the line: an optional `grep`-style `path:` / `path:12:` /
 * `12:` / `12-` prefix, indentation, and `export ` or a YAML list `- `. Tested only
 * against the short text before the key, anchored at both ends.
 */
const ASSIGNMENT_PREFIX = /^(?:[^\s:=]+:)?(?:\d+[:-])?[ \t]*(?:export[ \t]+|-[ \t]+)?$/

/** Longest key name considered, and the widest gap of alignment spaces before `=` / `:`. */
const MAX_KEY_LEN = 128
const MAX_KEY_GAP = 64

const isIdentChar = (c: number): boolean =>
  (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95
const isKeyChar = (c: number): boolean => isIdentChar(c) || c === 45 || c === 46
const isBlank = (ch: string | undefined): boolean => ch === ' ' || ch === '\t'

/**
 * Try to mask the value of the assignment whose separator (`=` or `:`) sits at `sep`.
 * Returns the rewritten line, or null when this is not a secret-named assignment.
 *
 * Two shapes, with different value rules:
 *  - dotenv / shell: `NAME=value` with no spaces around `=` and an identifier name, as
 *    a dotenv file, `env` / `printenv`, a shell `export`, or `grep -n` prints it. That
 *    shape is unambiguous, so every non-empty literal value is masked
 *    (`[redacted:env-secret]`).
 *  - config files: INI / TOML `key = value`, YAML `key: value`, Java properties
 *    `a.b.password=value`. These collide with code (`authToken = await getToken()`,
 *    `token: string`), so a value must also look like a literal secret: at least
 *    {@link MIN_ASSIGNED_SECRET_LEN} long and not code-, name- or message-shaped (see
 *    {@link isBareNotASecret} and {@link isQuotedNotASecret}). Masked as
 *    `[redacted:config-secret]`.
 * The key stays visible either way, so the agent can still say which setting holds the
 * secret and where.
 */
function maskAssignmentAt(line: string, sep: number): string | null {
  let end = sep
  while (end > 0 && sep - end < MAX_KEY_GAP && isBlank(line[end - 1])) end--
  let start = end
  while (start > 0 && end - start <= MAX_KEY_LEN && isKeyChar(line.charCodeAt(start - 1))) start--
  if (end - start > MAX_KEY_LEN) return null
  const name = line.slice(start, end)
  if (!/^[A-Za-z_]/.test(name) || !isSecretName(name)) return null
  const prefix = line.slice(0, start)
  if (!ASSIGNMENT_PREFIX.test(prefix)) return null

  let rest = line.slice(sep + 1)
  const cr = rest.endsWith('\r') ? '\r' : ''
  if (cr) rest = rest.slice(0, -1)
  // YAML needs a space after `:` (`a:b` is a scalar, `host:port`); `==`, `=>`, `:=` are code.
  if (line[sep] === ':' ? rest !== '' && !isBlank(rest[0]) : rest[0] === '=' || rest[0] === '>') return null
  let lead = 0
  while (lead < rest.length && isBlank(rest[lead])) lead++
  const strict = line[sep] === '=' && end === sep && lead === 0 && !/[.-]/.test(name)
  rest = rest.slice(lead)

  let raw: string
  const q = rest[0]
  const close = q === '"' || q === "'" ? rest.indexOf(q, 1) : -1
  if (close > 0) {
    raw = rest.slice(0, close + 1)
  } else {
    // A ` #` (whitespace, then #) starts a trailing comment, and in a config file so does
    // ` ;` (INI); a bare `#` is part of the value.
    let comment = -1
    for (let k = rest.indexOf('#'); k > 0; k = rest.indexOf('#', k + 1)) {
      if (isBlank(rest[k - 1])) {
        comment = k
        break
      }
    }
    if (!strict) {
      for (let k = rest.indexOf(';'); k > 0 && (comment < 0 || k < comment); k = rest.indexOf(';', k + 1)) {
        if (isBlank(rest[k - 1])) {
          comment = k
          break
        }
      }
    }
    raw = (comment < 0 ? rest : rest.slice(0, comment)).trimEnd()
  }
  const tail = rest.slice(raw.length)
  const value = (close > 0 ? raw.slice(1, -1) : raw).trim()
  if (isNotASecret(value)) return null
  if (strict) {
    if (/^[A-Za-z_][\w.]*\(/.test(value)) return null
  } else if (close > 0 ? isQuotedNotASecret(value) : isBareNotASecret(value)) {
    return null
  }
  const label = strict ? 'env-secret' : 'config-secret'
  return `${prefix}${line.slice(start, sep + 1 + lead)}${marker(label)}${tail}${cr}`
}

/**
 * Mask the value of one secret-named assignment line (see {@link maskAssignmentAt}).
 * Left alone: empty values, references to another variable (`$OTHER`, `${OTHER}`),
 * placeholders, values already masked by a format rule, and code-shaped right-hand
 * sides (`TOKEN=get_token()`, `password: z.string()`).
 *
 * Parsed by hand rather than with one line regex: tool output can carry megabyte-long
 * lines, and a single regex over prefix, name, value and comment backtracks badly on
 * them. Only the first `=` and the first few `:` are tried (a valid prefix holds at most
 * two colons), and every step is linear in the line.
 */
function redactAssignmentLine(line: string): string {
  const eq = line.indexOf('=')
  const limit = eq < 0 ? line.length : eq
  let colons = 0
  for (let k = line.indexOf(':'); k > 0 && k < limit && colons < 4; k = line.indexOf(':', k + 1)) {
    colons++
    const masked = maskAssignmentAt(line, k)
    if (masked !== null) return masked
  }
  if (eq > 0) return maskAssignmentAt(line, eq) ?? line
  return line
}

/**
 * A quoted key and quoted string value, as JSON, a Python dict or a quoted YAML key
 * prints them (`"client_secret": "…"`, `{'password': '…'}`), anywhere on a line, so
 * single-line JSON from an API or `jq -c` is covered too. Bounded so a long line can't
 * make it backtrack: keys up to 128 chars, values up to 4096.
 */
const QUOTED_PAIR = /(["'])([A-Za-z_][\w.-]{0,127})\1([ \t]*:[ \t]*)(["'])((?:\\.|(?!\4)[^\\\n]){1,4096})\4/g

function redactQuotedPairs(text: string): string {
  if (!text.includes('"') && !text.includes("'")) return text
  return text.replace(QUOTED_PAIR, (match, kq: string, name: string, sep: string, vq: string, value: string) =>
    !isSecretName(name) || isNotASecret(value) || isQuotedNotASecret(value)
      ? match
      : `${kq}${name}${kq}${sep}${vq}${marker('config-secret')}${vq}`
  )
}

/** Apply {@link redactQuotedPairs}, then {@link redactAssignmentLine} to every line of `text`. */
function redactAssignments(text: string): string {
  if (!text.includes('=') && !text.includes(':')) return text
  const lines = redactQuotedPairs(text).split('\n')
  for (let i = 0; i < lines.length; i++) lines[i] = redactAssignmentLine(lines[i])
  return lines.join('\n')
}

/** Replace every well-known secret FORMAT, and every secret-named assigned value, in `text`. */
function redactPatterns(text: string): string {
  let out = text
  for (const { label, re } of PATTERNS) out = out.replace(re, marker(label))
  return redactAssignments(out)
}

/**
 * How many redaction markers in `text` sit where a value goes: right after `=` or `:`,
 * optionally quoted (`SECRET=[redacted:…]`, `"token": "[redacted:…]"`). Code that merely
 * mentions a marker (`expect(x).toBe('[redacted:secret]')`) doesn't count.
 */
function countValueMarkers(text: string): number {
  return text.match(/[=:][ \t]*["']?\[redacted:[a-z0-9-]+\]/g)?.length ?? 0
}

/**
 * Refuse a file write that would put a redaction marker where a value goes. The agent
 * only ever sees secrets as `[redacted:…]`, so writing back what it read (a whole
 * `.env` via write_file, or an edit that reuses a masked line) would replace the
 * user's real secret with the marker text. Compares against the file's current
 * content, so a file that already holds such markers (redaction tests, fixtures) can
 * still be edited. Throws with guidance; returns nothing when the write is safe.
 */
export function assertNoRedactedValues(before: string, after: string): void {
  if (countValueMarkers(after) <= countValueMarkers(before)) return
  throw new Error(
    'This write would replace a secret with a [redacted:…] placeholder. Secrets are hidden ' +
      'from you, so the placeholder is not the real value. Leave those lines out of the edit ' +
      '(change only the lines you need with edit_file), or ask the user to set the value.'
  )
}

/** Pre-filter and order known values once: dedupe, drop too-short, longest first. */
function prepareKnownValues(values: readonly string[]): string[] {
  return [...new Set(values)]
    .filter((v) => v.length >= MIN_KNOWN_SECRET_LEN)
    .sort((a, b) => b.length - a.length)
}

/**
 * Build a redactor bound to a fixed set of known secret values. The values are
 * deduped, filtered, and sorted once here so each call is just the scans — use this
 * (over {@link redactSecrets}) on hot paths that reuse the same secret set, e.g. every
 * tool result in a run.
 *
 * Known values are matched longest-first so a secret that contains a shorter secret as
 * a substring is replaced as a whole rather than leaving a dangling fragment.
 */
export function createSecretRedactor(knownValues: readonly string[]): (text: string) => string {
  const values = prepareKnownValues(knownValues)
  return (text: string): string => {
    if (!text) return text
    let out = redactPatterns(text)
    for (const v of values) {
      // split/join avoids regex-escaping arbitrary secret bytes; `includes` guards the
      // allocation so untouched output (the common case) stays cheap.
      if (out.includes(v)) out = out.split(v).join(marker('secret'))
    }
    return out
  }
}

/**
 * One-shot redaction. Convenience wrapper over {@link createSecretRedactor} for
 * callers that don't reuse a secret set (tests, the occasional log line). Prefer the
 * factory when redacting many strings against the same values.
 */
export function redactSecrets(text: string, knownValues: readonly string[] = []): string {
  if (!text) return text
  return createSecretRedactor(knownValues)(text)
}

/**
 * Detect — rather than mask — a secret in `text`, returning the first match's label
 * (e.g. `anthropic-key`, or `secret` for a known stored value) or null when clean.
 * Uses the SAME two layers as {@link createSecretRedactor}: well-known token FORMATS
 * first (so a third-party key we hold no copy of is still caught), then this install's
 * own stored values.
 *
 * This powers egress-side credential masking: before Houston sends an agent-authored
 * string OUT over the network (a `web_fetch` URL, a `web_search` query), the caller
 * refuses the call when a credential is present, so a compromised or prompt-injected
 * agent can't exfiltrate a key by pasting it into a request. Redaction protects the
 * INBOUND direction (tool results → model/UI/disk); this protects the OUTBOUND one.
 *
 * The context-based assignment rules (`password = …`, `"client_secret": "…"`) are
 * deliberately NOT applied here. They judge a value by the key beside it, and a request
 * body or memory note legitimately carries keys like `token` or `password` (an OAuth
 * form, a login API call, a note about a config file); refusing those would break real
 * work, while the formats and stored values above stay high-precision.
 */
export function findSecret(text: string, knownValues: readonly string[] = []): string | null {
  if (!text) return null
  for (const { label, re } of PATTERNS) {
    // These module-level regexes carry the `g` flag, so `test` advances `lastIndex`;
    // reset it first so a prior call's leftover position can't skip an early match.
    re.lastIndex = 0
    if (re.test(text)) return label
  }
  for (const v of prepareKnownValues(knownValues)) {
    if (text.includes(v)) return 'secret'
  }
  return null
}
