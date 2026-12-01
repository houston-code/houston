# Sandboxing

Houston runs agent shell commands (`run_shell`) under the host OS's sandbox where a
suitable one exists, confined to the project directory: writes outside the project and
(by default) network access are blocked. The backend is chosen once at startup and
reports an **honest** `sandboxed` flag: the approval flow and the UI never claim
confinement that isn't there.

| Platform | Backend | Confined? | Mechanism |
|----------|---------|-----------|-----------|
| macOS | Seatbelt | Yes | `sandbox-exec` with a generated profile |
| Linux | bubblewrap | Yes (when `bwrap` is usable; **not** on a stock Ubuntu 24.04+ host, see [below](#linux-bubblewrap-and-apparmors-user-namespace-restriction)) | unprivileged user namespace |
| Windows | none | **No** | runs unconfined; consent-gated (see below) |

Code: [`src/main/sandbox/`](../src/main/sandbox/): `select.ts` (backend choice + honest
probe), `darwin.ts` (Seatbelt), `linux.ts` (bubblewrap), `windows.ts`, `unsandboxed.ts`.

For how the sandbox fits with the approval layer, folder trust, and the rest of
Houston's defenses, and what none of them cover, see the
[threat model](threat-model.md).

## What we actually need

The macOS and Linux backends give us one specific primitive:

> Run an **arbitrary** child process; let it **read** essentially everything (so the
> toolchain, meaning compilers, `git`, package managers, and interpreters, works), but **deny
> writes** outside the project directory and **deny network** by default.

It is path-scoped, write-oriented, per-process, needs no admin, and is cheap to set up
per command. Seatbelt and bubblewrap both provide exactly that.

What it does not protect is the project itself: a confined command can still reset,
clean, or delete files inside it, and shell side effects aren't checkpointed. That gap
is closed at the approval layer instead. A command that can throw away work there
(`git reset --hard`, a forced `git clean`, `rm -r` of source, a forced or deleting
push; `shellDiscardsWork` in
[`src/main/agent/permissions.ts`](../src/main/agent/permissions.ts)) asks in every
mode, full auto included, and an allow rule skips that only when it is exact for the
command or names the destructive part (see `shellAllowCoversTripwires`). That is what
lets a new install start in full auto where
one of these backends is active. A command that destroys data outside the project
through a server the sandbox doesn't confine (a database reset or drop over a local
socket, a Docker volume, `terraform destroy`) asks the same way.

A command may also signal the processes it started (children and grandchildren), because
build tools stop their own workers: Next.js, webpack, and jest-worker fail with
`kill EPERM` otherwise. It may not signal anything outside its own sandbox: not the
host's processes and not another `run_shell` command's. Seatbelt scopes this with
`(allow signal (target same-sandbox))`, where each `sandbox-exec` launch is its own
sandbox; bubblewrap gets it from `--unshare-pid`, which hides every other process.
Conformance tests C5b and C2b pin both halves.

The command's PATH is the inherited one plus, when they exist on disk, the bin dirs of
per-user runtime managers (nvm's default Node, fnm, Volta, mise, asdf, pyenv, rbenv,
rustup/cargo, Go, Bun, Deno) and Homebrew (`augmentPath` in `shared.ts`). A
GUI-launched app never sources shell startup files, so without them an installed
runtime looks missing. Windows has no
broadly-available primitive with the same shape, which is why its backend runs
unconfined. The rest of this document records *why* the obvious Windows candidates were
rejected, so the decision isn't re-litigated from scratch.

## macOS: `sandbox-exec` is deprecated, and Houston still uses it

Apple marks `sandbox-exec` as deprecated: its man page says so and points app
developers to the App Sandbox instead. Houston uses it anyway, deliberately:

- **It ships on every supported macOS**, at `/usr/bin/sandbox-exec`, with no install,
  admin rights, or entitlement needed.
- **It still works.** It remains functional on current macOS (the CI checks below
  exercise it on every macOS leg), and the Seatbelt engine it drives is the one macOS
  itself enforces.
- **The system and widely used tools depend on the same mechanism.** macOS ships
  Seatbelt profiles for many of its own services (under
  `/System/Library/Sandbox/Profiles`), and developer tools such as Swift Package
  Manager and Bazel sandbox build steps with `sandbox-exec`.
- **Nothing else fits.** The App Sandbox confines a whole signed app through
  entitlements fixed at signing time. It can't give each shell command its own
  profile with the project as the only writable folder, which is the primitive
  Houston needs (see above).

What Houston does about the risk:

- The backend calls `/usr/bin/sandbox-exec` by absolute path, and `sandboxAvailable`
  in [`select.ts`](../src/main/sandbox/select.ts) checks that same path. If it were
  missing, Houston would select the unconfined backend, report `sandboxed: false`,
  start a fresh install in ask, and ask before shell commands until you consent to
  unconfined shell for the chat, as on Windows. It would not claim confinement it
  doesn't have.
- [`darwin.test.ts`](../src/main/sandbox/darwin.test.ts) pins the generated profile
  on every CI host.
- The behavioral conformance suite
  ([`conformance.test.ts`](../src/main/sandbox/conformance.test.ts)) runs against the
  real Seatbelt backend on the macOS legs of CI (the merge queue's macOS arm64 leg,
  both macOS legs nightly, and any pull request labeled `full-ci`): writes outside the
  project denied, network denied and proxied, signals scoped to the command's own
  processes.
  The same legs run the packaged-app e2e
  ([`e2e/agent-turn.spec.ts`](../e2e/agent-turn.spec.ts)), which runs an approved
  shell command through the OS sandbox inside the built app, and the macOS release
  build runs that e2e again on the signed app. Unlike the Linux `linux-sandbox` job,
  the macOS legs don't set `HOUSTON_REQUIRE_SANDBOX`, so if `sandbox-exec` were ever
  missing from a runner the suite would skip its confinement checks rather than fail.

If Apple removed `sandbox-exec`, macOS would fall back to the unconfined,
consent-gated behavior described for Windows below until a replacement existed. There
is no drop-in replacement with the same shape today. The candidates are calling the
Seatbelt API that `sandbox-exec` wraps (`sandbox_init`, also deprecated) from a small
helper, or running commands in a lightweight Linux VM through Apple's Virtualization
framework and confining them there with bubblewrap, at the cost of a VM per workspace
and a Linux toolchain instead of the host's.

## Linux: bubblewrap and AppArmor's user-namespace restriction

bubblewrap builds its sandbox from an unprivileged user namespace. Ubuntu 23.10 added an
AppArmor switch that restricts those, and it is **on by default from Ubuntu 24.04**
(`kernel.apparmor_restrict_unprivileged_userns=1`). With it on, `bwrap` starts but can't
finish setting up its network namespace:

```text
bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted
```

So on a stock Ubuntu 24.04 or later host **Houston's shell sandbox confines nothing**
until you change one of the two settings below. Houston probes for this at startup and
never claims confinement it doesn't have:

- `houston doctor` (and `/doctor`, `/status`) reports the shell sandbox as
  `NOT enforced`, names the cause (AppArmor's restriction, bubblewrap not installed,
  user namespaces switched off, or running in a container), and gives the fix.
- The app shows **No sandbox** beside the approval mode, with the cause and fix on
  hover, and asks before every shell command, full auto included.
- A headless run (`houston -p`) refuses unconfined shell commands, `--full-auto`
  included, and says so on stderr with the cause and fix. Only
  `--allow-unconfined-shell` (with `--full-auto` or `--on-approval allow`) lets them
  run, after a loud warning. Its `--json` init line carries a `sandbox` object
  (`enforced: false`, plus `reason`).

Check your host with:

```bash
cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns   # 1 = restricted
bwrap --ro-bind / / --dev /dev --proc /proc --unshare-pid --unshare-net --die-with-parent /bin/sh -c 'echo ok'
```

Pick one fix, then restart Houston (the probe runs once per process).

**Option 1 (recommended): an AppArmor profile that lets `bwrap` create user namespaces.**
This is how Ubuntu itself handles programs that need them (browsers, Flatpak), and newer
Ubuntu releases ship such profiles. Create `/etc/apparmor.d/bwrap`:

```text
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,

  include if exists <local/bwrap>
}
```

and load it with `sudo apparmor_parser -r /etc/apparmor.d/bwrap`. It persists across
reboots. *Cost:* the restriction stays on for every other program, but any local
process can now run `/usr/bin/bwrap` to get a user namespace, so it reopens part of the
kernel attack surface the restriction exists to shrink, through that one binary. The
profile matches only `/usr/bin/bwrap`; Houston runs the first `bwrap` on an absolute
`PATH` entry, so keep that the distribution's package.

**Option 2: turn the restriction off.**

```bash
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
# keep it after a reboot:
echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-apparmor-userns.conf
```

*Cost:* every unprivileged program can create user namespaces again, as on Ubuntu 22.04
and most other distributions. Several Linux local privilege-escalation bugs have needed
one, which is why Ubuntu added the switch. Simpler than option 1, broader in effect.
Houston's own CI does this on its throwaway `linux-sandbox` runner
(`.github/workflows/ci.yml`).

Other cases the probe reports:

- **bubblewrap not installed:** `sudo apt install bubblewrap` (or your distribution's
  package).
- **User namespaces switched off** (`kernel.unprivileged_userns_clone=0` on older
  Debian kernels, or `user.max_user_namespaces=0`): turn them back on with `sysctl`.
- **Inside a container** (Docker, Podman): the container runtime's seccomp profile
  blocks the namespaces bubblewrap needs, and fixing the host's AppArmor doesn't
  change that. Run Houston on the host, or treat the container as the sandbox and
  approve commands with that in mind. Loosening the container's seccomp or AppArmor
  confinement to let bubblewrap work weakens the container itself, so Houston doesn't
  suggest it.

## File tools: containment that holds while a shell runs (all backends)

The structured file tools (`write_file`, `edit_file`, `multi_edit`, `notebook_edit`,
`apply_patch` and its rollback, `lsp_rename`, which runs as an `apply_patch`, and the
checkpoint and Changes-view restores) run in Houston's own process, outside the shell
sandbox. Their confinement is in code: a path that resolves outside the project roots,
lexically or through a symlink (a dangling one included), is refused
([`resolveInRoots`](../src/main/agent/tools.ts)).

A check on a path string is not enough on its own, because a sandboxed background shell
may create symlinks inside the project. If the write resolved the same string again
later, a shell could replace a folder on the path with a symlink to somewhere outside
the project in between, and the unconfined write would follow it. So every write,
delete, and mode change goes through
[`src/main/agent/safeWrite.ts`](../src/main/agent/safeWrite.ts), which re-derives
containment at the moment it acts:

- missing parent folders are created one at a time from the canonical in-project
  ancestor, each re-checked after it is made;
- the file is opened with `O_NOFOLLOW` (and `O_EXCL` when it is new), so a symlink put
  at the file itself fails the open;
- before any byte is written, the open file is checked against the path: the parent
  must still resolve to the same in-project folder and the file must be the one at that
  path (same device and inode; on Linux the open file's real location is also read). An
  existing file is opened without truncating it and only truncated once it passes, so a
  redirected open damages nothing. Modes are set on the open file, not by path;
- a delete removes a symlink as a link, and refuses a parent that no longer resolves
  inside the project. A rolled-back `apply_patch` removes the folders it created only
  while they are empty.

A symlink inside the project that was already there is still followed to its
in-project target, as before.

Residuals. Node has no `openat`, so a step that names a path resolves its folders again:
a swap landed in the microseconds between the last check and the open can leave an
empty file or folder outside the project (an empty file is removed again when the swap
is detected), and a delete timed the same way could remove a same-named file elsewhere.
On macOS, getting file contents written outside would take several swaps landed within
microseconds, in order. Windows has no `O_NOFOLLOW`, so there the checks run but the
open itself can follow a link planted in that window; shell commands on Windows are
unconfined and ask every time anyway (see below).

## Git hooks and settings (all backends)

Each workspace root is writable, `.git` included, and that is deliberate: `git commit`,
`git config`, `git push -u`, `git remote add`, husky's `prepare` script, `pre-commit
install`, and submodule setup all write there. But a few things in a repository's git
data are commands git runs on its own: hooks, `core.fsmonitor` (run by every
`git status`), filter, diff, and merge drivers, `core.sshCommand`, aliases, includes,
and the `commondir` file that points git at another directory's config. A confined
command can write those, and the user's own git, or a shell prompt that calls
`git status` on every `cd`, later runs them **outside** the sandbox. None of it shows in
`git status` or a diff, and none of it is checkpointed. (Houston's own host-side git is
hardened against every one of these; see `hardenedGitArgs` in
[`src/main/agent/gitRead.ts`](../src/main/agent/gitRead.ts).)

### What Houston does

**Detect after each command, ask, and undo on request**
([`src/main/agent/gitGuard.ts`](../src/main/agent/gitGuard.ts)). Before the run's first
shell command or file-tool write into git data Houston snapshots, for each root: the hooks directory (by content hash
and mode, ignoring `*.sample`), the exec-capable keys in the repository's own config
files (`config`, every `config.worktree`, one level of `include.path`), every
`commondir`, the `.git` pointer file, and the same for each nested repository the index
records as a submodule, since the root's `git status` recurses into those and runs
their fsmonitor. For a linked worktree that covers the shared common dir, the other
worktrees' redirects, and the main checkout's index too, because the sandbox makes the
common dir writable (see `gitWritableRoots`). After each foreground `run_shell` (and
when a background shell's output is read, it is waited on with `wait_for`, it is
stopped, or the user moves a running command to the background; after each
verify-on-stop command, which runs the project's scripts outside the tool-approval gate;
and after a file-tool write whose path, as written or with symlinks resolved, lies in git
exec data or in a git dir the baseline found), it compares again. For a file-tool write
the approval gate cleared as a protected write (the user approved its prompt, or an allow
rule for the path covered it), the changes at the git exec paths it wrote are kept
without a second question, like a Keep; anything else that changed is still asked about:

- Settings that run nothing (`user.*`, remotes, upstreams, `core.fsmonitor=true`, which
  selects git's built-in daemon) are never reported.
- `core.hooksPath` set to husky's folder is noted in the result, not asked about: those
  hooks are checked in and visible.
- Anything else exec-capable pauses the run with a question listing each change. Undo
  restores exactly those items (a key's previous values, a hook's previous bytes and
  mode, or no file at all) and leaves unrelated changes from the same command alone;
  Keep makes the new state the baseline and the result names the commands to remove it
  by hand. With nobody to ask (headless) it undoes. After an undo the new baseline is
  the state the question was asked about with the undone items put back, never a fresh
  snapshot, so something another writer (a background shell, a writable subagent)
  planted while the question was open is still reported at the next check.
- Each run compares against its own baseline, so a change made while one chat's
  command ran also appears in every other chat working in the same repository, on that
  chat's next command. Once the user keeps a change in one chat, the others skip that
  exact change (same file, same key or contents) instead of asking again, where Undo
  would remove what was just kept. A different value in the same place is asked about
  again, and a change no chat has resolved yet (a run stopped before its question was
  answered) is still asked about everywhere it shows up.

Cost: a snapshot of an unchanged repository is a handful of `stat`s and small reads.
git runs only to parse config bytes Houston hasn't parsed since it started (`git config
--file -` fed exactly the bytes Houston read, outside any repository, which runs nothing;
a parse is reused only for a file with those same bytes, by SHA-256) or to list submodule
entries when the index changed (through the hardened runner).

Separately, the file tools treat `.git/hooks/…`, `.git/config`, `config.worktree`,
`commondir`, and a `.git` pointer file as protected writes (`isGitExecPathAt` in
[`src/main/agent/sensitive-paths.ts`](../src/main/agent/sensitive-paths.ts)), like the
project's control files: they ask in every mode, full auto included, and "Allow for this
chat" doesn't cover them; only an `allow` rule for the path does. The path is judged as
written and at its real location (symlinks resolved, a dangling one followed, Windows
8.3 short names expanded, `::$DATA` stream suffixes and trailing dots ignored), so a link
`g -> .git` that a cloned repository carries doesn't turn `g/config` into an ordinary
file. Credential files get the same real-location check for reads and writes.

### Options weighed

| | Stops it beforehand | Breaks ordinary git | Covers |
|---|---|---|---|
| **A.** Sandbox deny on `.git/config`, `hooks/`, `commondir`, `.git` itself | Yes | Yes: `git config`, `remote add`, `branch --set-upstream-to`, husky `prepare`, `pre-commit install`, submodule init fail; `push -u` silently drops the upstream | Not a nested repository registered as a submodule (verified bypass); on Linux, bubblewrap can only make existing files read-only, so a new `commondir` can't be blocked |
| **B.** Detect after each command (chosen) | No: reports right after | No | Everything above, the same on every platform |
| **C.** File tools ask for git exec paths (chosen, alongside B) | Yes, for file tools only | No | Not shell commands |

A was measured on macOS (commit, checkout, push, fetch, tag, stash, gc, and
`worktree add` kept working; everything that writes config failed) and rejected for
breaking routine setup. It could come back as an opt-in strict mode.

### What remains

- **The window.** Detection happens when the command finishes. Something else that
  runs git in the repository in between (a shell prompt in another terminal) runs what
  was planted before the question appears.
- **Background shells** are checked when their output is read, they are waited on, or
  they are stopped, so a change one makes after the run's last such call isn't reported.
  A background shell outlives the run that started it, and a later run's baseline is
  taken at its first shell command or file write into git data, so a change such a shell makes before
  then is taken as the starting state.
- **Untracked nested repositories** aren't inspected: git doesn't enter them on its own,
  only when the user `cd`s into one, which is the same trust as running any other code
  the agent wrote.
- **Hooks outside `.git`** (a `core.hooksPath` folder in the project) are project
  files: they show up in `git status` unless ignored, and run only on commit or push.
  `.husky/` is also watched as a control file (next section).

## Project control files (all backends)

The same goes for files in the project itself that another program runs, unconfined,
later: `.vscode/` (a task with `runOptions.runOn: folderOpen` runs when the folder
opens), `.idea/`, `.devcontainer/`, `.husky/` (git hooks through `core.hooksPath`),
`.envrc` (direnv runs it on `cd`), `.mcp.json` (MCP servers an editor or agent
launches), `.github/workflows/` and `.github/actions/` (CI that runs with the
repository's secrets once pushed), and `.houston/` (Houston's own hooks, MCP servers,
rules, and plugins for the folder). The sandbox keeps the project writable, so a
command can write them. A file edit, or a shell command that names one of these paths,
already asks before it runs in every mode (`isProtectedControlPath`,
`shellWritesProtectedPath`). A command that doesn't name the path, such as a
dependency's `postinstall` writing `.vscode/tasks.json` during `npm install`, ran
without a prompt and without any report until this check.

### What Houston does

**Detect after each command, ask, and undo on request**, through the git guard above
([`src/main/agent/controlFiles.ts`](../src/main/agent/controlFiles.ts)). Each snapshot
also records, for each root, the control paths at its top level: every file and link
under those folders (by git blob id, kept for undo when small) and the two files. It
runs at the same points as the git check (each foreground `run_shell`, each read of,
wait on, or stop of a background shell, a command moved to the background, each
verify-on-stop command, writable subagents' commands, and file edits to those paths),
and a change is handled the same way:

- **A new, changed, or removed file** pauses the run once with Undo and Keep, together
  with any git change from the same command. Undo removes what is new (and folders it
  created), and puts back the old bytes, mode, or link target of what changed or was
  removed. It only walks plain folders inside the root, so a folder swapped for a link
  to somewhere else can't steer it, and it leaves a file that changed again since it was
  reported (an edit of the user's own). Headless runs undo without asking.
- **Husky's generated shims** in `.husky/_/` (its `.gitignore`, the per-hook shim, the
  `husky.sh` notice, and the `h` runner when it matches the installed husky byte for
  byte) are noted, not asked about, so a husky project's first `npm install` doesn't
  pause. A hook script in `.husky/` itself is asked about.
- **History from before the run** isn't asked about: a file that only goes back to what
  the HEAD commit holds, when that commit was reachable from a ref at the run's first
  snapshot (`git checkout`, `git switch`, `git reset` to existing history). A commit
  made during the run doesn't count, so committing a planted file and checking it out
  is still reported.
- **A protected write the user approved** isn't asked about again: what a file edit
  wrote at its path, and the control files a shell command named in the write its
  approval prompt was about. Anything else the same command changed is asked about.

Cost: one `readdir` of each root and an `lstat` per entry under the control folders;
a file is read again only when its size, times, inode, or mode changed. Git runs once
per run to list the ref tips at the first snapshot, and again only when a control file
changed, to check it against history.

### What remains

- **The window**, as for git: a program that acts on the file between the command
  finishing and the question appearing (an editor already open on the folder that
  reloads `tasks.json`) has seen it.
- **Only the top of each root.** A `.vscode/` or `.envrc` in a subfolder (a nested
  package) isn't snapshotted; the file tools and the shell tripwire still ask for one.
  direnv runs a nested `.envrc` when you `cd` into that folder.
- **Left out on purpose:** `.houston/worktrees/` (Houston's own checkouts) and the files
  a JetBrains IDE rewrites on its own while the project is open (`.idea/workspace.xml`,
  `.idea/shelf/`, `.idea/dataSources*`, `.idea/httpRequests/`,
  `.idea/usage.statistics.xml`), which would otherwise pause after every command.
- **Limits.** Past 2,000 entries per root, the rest are fingerprinted together by path
  and metadata (a change there is reported, but can't be undone automatically); past
  20,000, changes go unseen. A file over 256 KB is fingerprinted by metadata and can't
  be restored by Undo.
- **Your own edits during a run** (saving `.vscode/settings.json` in your editor while
  the agent works) are reported at the agent's next command; Keep them.

## Language servers

Language servers (see the guide's *Code intelligence* section) are long-running
processes launched through the same backend as background shell commands, with the
network off and writes confined to the roots, the posture the post-edit checkers in
`diagnostics.ts` already had. A server can execute project code (TypeScript plugins
from `tsconfig.json`, Rust build scripts and proc macros), and unlike a shell command
it starts without an approval prompt, so on a host whose backend does not confine
(`isSandboxed()` false) servers do not start unless the user sets them to run
unconfined explicitly. Under the Windows `cmd.exe` fallback they never start, since a
path can't be quoted safely there. Two consequences of confinement: the client sends
`processId: null` in `initialize`, because servers poll the given pid with `kill(pid, 0)`
and the sandbox denies signals outside it (they would exit within seconds), and
Houston therefore stops servers itself (idle timeout, app quit, terminal-client exit).
A server's `workspace/applyEdit` request is always refused: edits reach disk only
through the agent's write tools and their approval gate.

A server only reads dependencies, and offline it can't fetch any, so the package-cache
redirects below would leave it Houston's cache, empty unless the agent downloaded into
it. Servers instead get the user's own Go module cache and Cargo home
([`depCaches.ts`](../src/main/agent/lsp/depCaches.ts)), which the sandbox lets them
read (reads are allowed everywhere) but not write (they're outside the roots), plus
`GOPROXY=off` and `CARGO_NET_OFFLINE=true` so a missing dependency fails at once.
Houston checks the project's `go.mod` or `Cargo.lock` against that cache to tell the
agent what's missing, since servers don't report it reliably.

## Environment sanitization (all backends)

The sandbox is a *filesystem/network* jail, not an environment one: a child can read
files essentially everywhere, and the process environment isn't a path it can be denied.
A GUI-launched Houston inherits the full environment of the shell that started it, which
routinely holds exported credentials (`AWS_*`, `GH_TOKEN`, assorted `*_API_KEY`s). So
before spawning any `run_shell` child (or an MCP stdio server, which is a third-party
process), Houston strips credential-bearing vars from the inherited environment
([`src/main/childEnv.ts`](../src/main/childEnv.ts), wired through
[`sandbox/shared.ts`](../src/main/sandbox/shared.ts) `sandboxEnv` and
[`mcp/client.ts`](../src/main/mcp/client.ts)). Without this, a prompt-injected command
with network could `env | curl` those secrets out, and a compromised MCP server would
receive them all on startup.

It's a **denylist** (drop names containing `_KEY`, `_TOKEN`, `_SECRET`, `PASSWORD`,
`PASSWD`, `PASSPHRASE`, `CREDENTIAL`, `_AUTH`, `APIKEY`, or `COOKIE`; names ending in
`_PAT`, `_PASS`, `_PWD`, `_SESSION`, or `DSN`; plus the `AWS_` namespace and the GitHub
tokens), not a strict allowlist, because the sandbox runs an open-ended toolchain that
reads an unpredictable tail of ordinary config vars (`NODE_ENV`, `CI`, `DATABASE_URL`,
proxies, …) that must survive. The suffixes are anchored because as substrings they
would hit ordinary config (`_PAT` starts every `*_PATH`, `_SESSION` starts
`XDG_SESSION_TYPE`). A var named `*_URL` or `*_URI` is kept but loses any userinfo, so
`DATABASE_URL=postgres://user:pass@db/app` reaches the child as `postgres://db/app`. This is
defense-in-depth: Houston's own provider keys never travel through the environment (they
go via SDK constructor params), so it hardens the user's *ambient* shell secrets rather
than fixing an active leak. An MCP server that legitimately needs a token still receives
it: `McpServerConfig.env` is re-applied after the strip.

## Egress allowlisting (macOS + Linux)

Granting the sandbox "network" used to be all-or-nothing at the OS layer: once a run
had the shell-network grant, a prompt-injected `curl` could read any file the sandbox
can read (essentially everything) and POST it to any host. The egress allowlist closes
that per-domain, **without TLS interception**: granted network is routed through a
loopback HTTP proxy owned by the main process
([`src/main/sandbox/egress-proxy.ts`](../src/main/sandbox/egress-proxy.ts)), and the
OS sandbox denies every direct route out, so the proxy is the only egress path. HTTPS
arrives at the proxy as `CONNECT host:port` and plain HTTP as an absolute-form URI;
the hostname is visible either way, which is exactly the granularity a per-domain
allow/deny needs. Bodies stay opaque; no masking (MITM) proxy, no trust-store changes.
A plain-HTTP request is forwarded with its `Host` header set to the URI's host, the one
the policy judged, and a request whose own `Host` header names another host or port
(or repeats the header) is refused with a 400. Without that, an allowed URI sent with
`Host: other.site` would be routed by a shared CDN edge or virtual-hosting front to an
origin the policy never approved.

The policy ([`src/shared/egress.ts`](../src/shared/egress.ts), user-visible in
Settings → Permissions → Sandbox egress) is: deny entries win over every allow; user allow entries
extend a built-in allowlist of dev infrastructure (package registries, VCS hosts);
every entry covers its subdomains on label boundaries; anything else is refused with
an `EGRESS_BLOCKED` body that names the host. The proxy re-reads settings per request,
so adding a domain applies mid-run. Private/loopback/metadata IP *literals* are never
proxied: the proxy runs outside the sandbox and must not become an SSRF pivot with
more reach than the sandbox itself. Mode `all` (Settings) is the explicit escape hatch
back to unrestricted granted network.

Per-platform enforcement of "the proxy is the only road out":

- **macOS (Seatbelt):** the proxied profile allows outbound only to loopback
  (`(allow network-outbound (remote ip "localhost:*"))`), where the proxy listens;
  loopback bind/inbound stay allowed so dev servers keep working. DNS is cut
  explicitly: `getaddrinfo` resolves through the `com.apple.mDNSResponder` mach
  service (which lives outside the sandbox), so a socket-only restriction would
  leave a DNS-tunnel exfiltration channel open, so the profile *denies*
  the resolver mach services (`com.apple.mDNSResponder`, `com.apple.dnssd.service`)
  in the confined modes. `localhost` still resolves (via `/etc/hosts` / the numeric
  path, no daemon) and the proxy resolves public names for the toolchain, so
  nothing legitimate breaks. `HTTP(S)_PROXY` / `ALL_PROXY` in the command's env
  point the toolchain at the proxy; `NO_PROXY=localhost,…` keeps loopback traffic
  direct.
- **Linux (bubblewrap):** proxied mode KEEPS `--unshare-net` (the empty network
  namespace), so there is no route out at all, including to the host's loopback,
  where the proxy's TCP port lives. The bridge is a unix socket, which crosses the
  namespace via the temp-dir bind: a small forwarder (written by the proxy, run as
  the bwrap entrypoint under `ELECTRON_RUN_AS_NODE=1`) listens on a fixed inner
  loopback port, pipes each connection into the unix socket, and starts the real
  command only once the bridge is up. The `linux-sandbox` CI job exercises this chain
  for real (conformance tests C8a–C8d).
- **Windows / no-sandbox hosts:** cannot be enforced (no OS mechanism blocks direct
  sockets), so no proxy env is injected: advisory-only restriction would break
  commands without adding security. The existing posture holds: unconfined shell
  always requires explicit consent, even in full auto.

Failure is **closed**: if the proxy cannot start, the run's shell network stays off
rather than falling back to unrestricted egress.

**When shell has network.** With the proxy in place, full auto gives shell commands
proxied network from the start: the allowlist, not an offline default, is what bounds a
prompt-injected command. Ask and auto-edit start offline and ask the one-time
shell-network consent (`offerShellNetwork` in
[`src/main/agent/loop.ts`](../src/main/agent/loop.ts)) the first time a sandboxed command
fails without network; approving a shell command, even for the chat, never grants it.
Under mode `all` there is no proxy, so full auto also runs shell offline until that
consent, as before.

**Per-chat host grants.** Each run registers a random token with the policy
(`registerEgressRun` in [`src/main/agent/egress.ts`](../src/main/agent/egress.ts)), and
its commands carry it in the proxy URL's userinfo, which the toolchain sends back as
`Proxy-Authorization`. A host refused only for not being listed is reported to the run
whose token the request carried, and after the current tool call the user is asked
whether to allow that exact host for the chat (`offerEgressHosts`). The refusal comes
from the proxy, so the question appears even when the command piped its output away or
ran in the background. The token is an attribution tag, not access control: a request
without one (a client that drops proxy credentials) gets the settings alone, deny
entries and private literals win over any chat grant, only plain DNS names are ever
offered, and a token stops naming a run when the run ends (a background command that
outlives its run falls back to the settings alone). Because the sandbox can
read the user's files, a command that reads another live run's environment could
borrow that token, and with it the hosts the user allowed in that chat; that widens
nothing past what the user already approved. A run holds at most 20 refused hosts and
raises at most 3 questions per tool call, naming the rest to the agent instead. Grants
live in memory per conversation, like the other "Allow for this chat" grants.

Known residuals, accepted and documented: an allowlisted collaborative host (e.g.
github.com) still accepts authenticated writes, so exfiltration to *your own
reachable services* on allowed domains remains possible (authenticated, attributable,
and revocable, unlike arbitrary-domain egress); an allowlisted hostname that resolves
to a private IP is not re-checked at connect time (the proxy refuses private IP
*literals* only, unlike `web_fetch`, which vets and pins every address a name resolves
to); and SSH/raw-TCP protocols simply
don't traverse an HTTP proxy, so under the allowlist they are blocked, which is the
conservative direction (SSH is an uninspectable channel). Inside a `CONNECT` tunnel the
TLS SNI and the inner HTTP `Host` header are encrypted, so a client can open a tunnel
to an allowed host's edge and then ask it for a different origin served from the same
edge (domain fronting). The proxy cannot see or correct that without TLS interception,
which it deliberately does not do; the host-header check above covers plain HTTP only.
Many CDNs refuse a mismatched SNI and `Host`, but that is the CDN's policy, not a
Houston guarantee. On Linux, per-command
network namespaces mean a sandboxed dev server is only reachable within its own
command; users who need the old shared-namespace behavior can select mode `all`.

## Windows: why not AppContainer?

AppContainer is the closest Windows security primitive. A process runs under a token
carrying an AppContainer SID plus an explicit set of *capability* SIDs; it is
**deny-by-default**: it may touch a resource only if that resource's ACL grants the
AppContainer SID (or `ALL APPLICATION PACKAGES`) or a capability covers it.

That model is wrong for confining an arbitrary dev command:

- **The trust model is inverted.** We want "read-all, write-only-here." AppContainer is
  "touch-nothing, then grant." There is no native capability that expresses "writable
  project tree, read-only world." You would have to ACL-stamp the AppContainer SID onto
  every path and registry key the command needs, and for an *arbitrary* build command
  that set is effectively unbounded and changes per tool and per version (MSVC, Node,
  Git, Python, package caches, COM registrations, named pipes, `%TEMP%`,
  `%LOCALAPPDATA%`, …). Tools fail in non-obvious ways (broken named-object namespace,
  registry redirection) when a grant is missing. This is the "toolchain-hostile" point.
- **Making it work widens the writable set past the project.** Real toolchains write to
  temp/cache dirs outside the project, so to avoid breakage you would grant write access
  there too, at which point the "writes confined to the project" guarantee, the whole
  point, is gone.
- **It mutates persistent state.** Granting access means editing ACLs on the user's
  project tree (and creating an AppContainer profile), with no clean teardown: residue
  and surprising permission changes on their files.
- **It needs native code.** There is no `sandbox-exec`-style CLI; you drive it through
  Win32 (`CreateAppContainerProfile`, capability SID arrays, `STARTUPINFOEX` +
  `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`). From an Electron/Node app that means a
  native addon or helper executable, a real surface for a bring-your-own-model desktop
  app.
- **One genuine upside:** network is a capability, so "deny network by default" maps
  cleanly. That single axis is the only one AppContainer gets right for us.

AppContainer works well for **browser renderer sandboxes** because those sandbox a
*known, minimal* program and broker the few resources it needs through a broker process.
Our case is the opposite: we sandbox *whatever command the model decides to run*, which
needs a full, open-ended toolchain. AppContainer shines when you control and minimize
what the sandboxed code touches: the opposite of "run any build step."

## Windows: why not Windows Sandbox?

Windows Sandbox is a disposable Hyper-V-backed throwaway Windows desktop (`.wsb`
config). Wrong tool, for two independent reasons:

- **Availability.** Pro / Enterprise / Education only, **not on Windows Home**, so a
  broadly distributed app can't depend on it. It also needs hardware virtualization +
  Hyper-V enabled, and breaks under nested virtualization and in many CI/VM setups.
- **Granularity.** It is a *whole clean OS*, not a per-command jail. Each instance boots
  a fresh Windows with **no toolchain installed**, so you'd reprovision the entire dev
  environment on every run, with seconds of boot latency and hundreds of MB of RAM per
  invocation. It is desktop isolation, not a fast write-jail.

## Other Windows options (and why not)

- **Job Objects** scope process *lifecycle* and resource limits (kill-tree,
  memory/CPU caps), **not** filesystem paths. Useful for teardown; useless for write
  confinement.
- **Restricted tokens / Low Integrity Level** are coarse privilege-dropping. Low-IL blocks
  writes to medium-IL objects (most of the filesystem) but *also* blocks the project dir
  unless you re-ACL it, and breaks tools that expect a normal `%TEMP%`. Closer in spirit,
  still toolchain-hostile and not project-scoped.
- **A filesystem minifilter driver** (what dedicated third-party kernel-driver sandbox
  products do) could do true path-scoped redirect/deny, but requires a **signed kernel
  driver + admin install**, a large security and maintenance surface, out of scope for
  this app.
- **WSL2 / a Linux container** is a Linux VM with a translated filesystem; it edits
  Linux-side files, not the Windows project the user opened. The Windows backend
  deliberately avoids the WSL `bash.exe` shim for exactly this reason
  ([`windows.ts`](../src/main/sandbox/windows.ts), `resolveWindowsBash`).

## What Windows does instead: unconfined but honest

Because no low-friction, broadly-available, path-scoped write-confinement primitive
exists on Windows, `run_shell` there runs **unconfined**, and the design is honest about
it ([`src/main/sandbox/windows.ts`](../src/main/sandbox/windows.ts),
[`select.ts`](../src/main/sandbox/select.ts)):

- the backend reports `sandboxed: false`;
- the approval gate **never silently auto-approves** an unconfined shell command: each one
  asks **even in full-auto** until you grant consent for the chat ("Allow for this chat"
  on such a prompt)
  ([`src/main/agent/approval.ts`](../src/main/agent/approval.ts));
- the structured file tools' JS-level path containment still holds on **every** OS, so
  `write_file` / `edit_file` / `apply_patch` stay confined to the project regardless of
  the shell backend (with the Windows residual noted under
  [File tools](#file-tools-containment-that-holds-while-a-shell-runs-all-backends)).

So the behavior degrades to "you are told it isn't jailed, and you must consent,"
rather than pretending to confine.

## If real Windows confinement were ever wanted

The only *practical* path is an **opt-in, experimental AppContainer mode** with a
curated writable set (project + temp), explicitly accepting that some toolchains will
break inside it, a power-user tradeoff, not the default. The driver-based and VM-based
routes are not viable for a consumer-distributed app. This is a deliberate non-goal
today, not a pending TODO.
