# Security policy

Houston is a desktop coding agent that can read, edit, and execute code on your
machine, and can send code and prompts to whichever model provider you configure.
Security reports are taken seriously. Thank you for helping keep users safe.

## Reporting a vulnerability

Please report security vulnerabilities **privately**. Do not open a public issue,
pull request, or discussion for a suspected vulnerability.

- Use GitHub's private vulnerability reporting: open the repository's **Security**
  tab and choose **Report a vulnerability**
  (<https://github.com/houston-code/houston/security/advisories/new>). This creates a
  private advisory visible only to the maintainers and you.
- If you can't use GitHub's flow, or prefer email, write to
  **security@houstoncode.ai**, which is monitored privately by the maintainers.

Please include, as far as you can:

- the affected version (shown in **Settings → About → Updates**, or **Houston → About** on
  macOS; `houston -v` for the terminal CLI) and your operating system;
- a description of the issue and its security impact;
- clear steps to reproduce, ideally with a minimal proof of concept;
- any relevant logs, screenshots, or crash output.

Please do not include live secrets (API keys, tokens) in a report; redact them.

## What to expect

- **Acknowledgement** within 3 business days that the report was received.
- **An initial assessment** (severity and whether we can reproduce it) within
  10 business days.
- **Progress updates** as we work on a fix, and coordination with you on a
  disclosure timeline.

We ask that you give us a reasonable opportunity to release a fix before any public
disclosure, and that testing never involves other people's data, denial-of-service,
or physical or social-engineering attacks.

## Supported versions

Houston ships as a rolling release and updates in place. Security fixes land in the
**latest released version**; there are no long-term support branches. If you are
running an older build, update before reporting so the issue can be confirmed against
current code.

| Version         | Supported          |
| --------------- | ------------------ |
| Latest release  | :white_check_mark: |
| Older releases  | :x:                |

## Scope and security model

Houston's security model (the shell sandbox per platform, workspace path containment
for file tools, the approval flow for writes / commands / network egress, and
encrypted-at-rest key storage) is described in the
[security model](docs/security-model.md) document and in
[docs/sandboxing.md](docs/sandboxing.md). The [threat model](docs/threat-model.md)
sets out which adversaries Houston defends against, what each layer does and does not
cover, and the known gaps. Reports that account for that model are especially helpful.

The packaged app is hardened against being started as something else by another
program running as the same user. Its Electron fuses ignore the Node debugger flags
(`--inspect`, `--inspect-brk`, and `SIGUSR1`) and `NODE_OPTIONS` on every platform,
load the app only from `app.asar` with its integrity checked (macOS and Windows), and
ignore `ELECTRON_RUN_AS_NODE` on macOS and Windows. Linux keeps `ELECTRON_RUN_AS_NODE`
because the shell sandbox's network forwarder runs under it; Linux keyrings don't tie a
secret to the program that stored it, so there it isn't what guards the keys. The macOS
build is signed without the entitlement that would honor `DYLD_INSERT_LIBRARIES`. A way
to run your own code inside a released Houston binary, or to read its stored keys under
its identity, is in scope. The unpackaged development build (`npm run dev`) has none of
these protections.

The following are **expected behavior**, not vulnerabilities, because they follow
directly from the tool's purpose and are gated by explicit user consent:

- The agent executing model-authored shell commands or file edits **after you approve
  them**, or under a more autonomous approval policy (*auto-edit* / *full auto*) that
  you deliberately selected. Running a coding agent in *full auto* with network access
  is equivalent to running untrusted code, as the
  [security model](docs/security-model.md) notes.
- A configured model provider, web-search provider, or Model Context Protocol server
  receiving the data you direct the agent to send it. Those services are governed by
  their own terms, not by Houston.

Even so, *full auto* is defended in depth rather than treated as a blank cheque, because
the sandbox can read your whole filesystem: network egress is granted **per destination**
(not all-or-nothing), shell commands reach the network **only through the per-domain
allowlist** (in *ask* and *auto-edit*, and in the "All domains" egress mode, they start
offline until you allow network for the chat; Houston asks the first time a command
fails without it, so unrestricted outbound access is never automatic, and a decline
keeps commands offline), and
Houston's own network tools (`web_fetch`, `web_search`, and the GitHub tools) **refuse to send**
a URL, query, title, body, or comment that carries a recognized credential. In *full auto*
the GitHub calls that only read (lists, views, check and run status) run without asking;
GitHub calls that publish are granted per repository, and a merge, close, checkout, or repository
creation is never covered by a grant for another kind of call. Each GitHub call is pinned to the
repository its grant names (`GH_REPO`), so a remote or `gh repo set-default` change made by the
agent can't redirect an approved call; it changes the repository, and the next call asks again. Granted shell network is additionally confined to a
**per-domain egress allowlist** on macOS and Linux: the OS sandbox blocks direct sockets
and routes shell egress through a Houston-controlled loopback proxy, which allows only
package registries, VCS hosts, and domains you add in Settings (see
[docs/sandboxing.md](docs/sandboxing.md)). These bound the exfiltration surface; they do
not eliminate it. Egress bodies over TLS are not inspected (the proxy sees hostnames, not
content), an allowlisted collaborative host still accepts authenticated writes, and on
Windows (no OS sandbox) the allowlist cannot be enforced.

The sandbox protects everything outside the project, not the project itself, and shell
side effects aren't checkpointed. So a shell command that can throw away work in the
project (`git reset --hard`, a forced `git clean`, `git checkout -- .`, `rm -r` of
anything but build output and dependencies, `find … -delete`, deleting a branch or
stash, a forced or deleting `git push`) **asks in every mode**, full auto and "Allow
for this chat" included; only an explicit `allow` rule for the command skips it (one that
is exact for the command, or whose pattern names the destructive part itself, never a
prefix such as `git push` that merely matches it). So does a
command that destroys data the project doesn't hold and a checkpoint can't restore: a
database reset or drop (`prisma migrate reset`, `rails db:drop`, `manage.py flush`,
`dropdb`, or `DROP`/`TRUNCATE` SQL handed to a database client), removing Docker
volumes, or `terraform destroy`. The check
reads words as bash builds them (inside `$(…)`, backticks, `bash -c`, `eval`, and
across line continuations), but like the workspace-escape check it is a static
tripwire: a command assembled from variables isn't seen. A new install starts in full
auto only where the OS sandbox confines shell commands, and in ask elsewhere.

The optional verify-on-stop command runs outside the tool-approval gate, so it carries
the same limits itself. A command Houston inferred from the project's files (such as
`npm test`) runs only where the OS sandbox confines it, or after the user allowed
unsandboxed shell commands for the run; elsewhere it is skipped with a notice. A
user-set command gets network exactly when the agent's own shell commands do, since it
runs project scripts the agent can edit. Each one is followed by the git check below.

The project's **control files** are guarded the same way: a file edit or shell command
that writes anything under `.houston/`, `.vscode/`, `.idea/`, `.husky/`,
`.devcontainer/`, `.github/workflows/`, or `.github/actions/`, or any `.envrc` or
`.mcp.json`, asks in every mode, and "Allow for run" does not cover it; only an
explicit `allow` rule for the path does. Those files run code outside the sandbox later
(an editor task, a direnv script, a git hook, a Houston plugin, a CI job) or change
Houston's own settings for the folder. Like the other shell checks this reads the words
a command names, so a path assembled from variables, or a write made after a `cd` into
one of those folders, isn't seen. A file edit to a repository's git hooks, its
`.git/config` or `config.worktree`, a `commondir` redirect, or a `.git` pointer file is
held to the same rule. The file tools judge these, and credential files, both as
written and at the path's real location (symlinks, a dangling one included, and
Windows short names resolved, data-stream suffixes ignored), so a link such as
`g -> .git` or `notes.txt -> .env` that a cloned repository carries doesn't hide one.

A project's elevating configuration (its `allow` rules, hooks, and MCP servers from
`.houston/settings.json`, and its `.houston/plugins/*.js` files) is honored only after
the user trusts that folder, and the trust is bound to a fingerprint that includes each
plugin file's name and content hash. Plugins also need the `projectPlugins` setting,
which is only a master switch: it never runs a plugin in a folder the user hasn't
trusted, and a plugin added or edited after the trust turns the folder's trust off until
the user consents again. Plugins run in Houston's main process, outside the sandbox.

The sandbox also leaves the project's `.git` writable, so ordinary git (commits,
`git config`, upstreams, hook installers) works inside it. What a command could plant
there for the user's **own** git to run later, outside the sandbox (a hook,
`core.fsmonitor`, a filter driver or other command-valued setting, a `commondir`
redirect, or a nested repository registered as a submodule that carries one), is
**detected after each shell command** (verify-on-stop included) rather than blocked: Houston compares those
parts of each root's repository with their state before the command and, on a change,
asks the user to keep or undo it (an unattended run undoes it). Houston's own git
calls run hardened against all of these regardless. This is detection, not
prevention: a program something else runs in the window between the command finishing
and the question (a shell prompt calling `git status`) has already run. Details and
the options weighed are in [docs/sandboxing.md](docs/sandboxing.md#git-hooks-and-settings-all-backends).

Text that outsiders write and Houston's tools pull into the agent's context (fetched web
pages, web search results, GitHub issue and pull request titles, bodies, comments, and
diffs, GitHub Actions run, job, step, and check names and failed-step logs, and MCP tool
results and resources) is treated as **data, not instructions**. It
arrives inside a fence tagged with a **fresh random nonce per call**, so the text cannot
close the fence and pose as Houston's own framing, and only fields the platform
guarantees (such as an issue's number, state, author, and URL) render outside it. A web
page or MCP result that scores as a prompt-injection attempt is read by an **isolated
model call with no tools and no history**, and only that call's report reaches the agent;
if the isolated read fails, the content is withheld. GitHub text and search results that
score as an attempt stay inline with a warning, because the agent needs their exact text.
The scoring is a heuristic that can be worded around, so this is defense in depth behind
the approval flow, not a guarantee that a model never acts on injected text.

Once a conversation has taken in such text (or a subagent's or spawned session's
report), the actions that would let an injected instruction outlive it **ask in every
mode**, past allow rules and "Allow for this chat": saving or deleting a memory, and
launching a session with `spawn_session` or `schedule_run`, whose first message the
model writes and the new session would otherwise read as the user's. A session launched
from such a conversation (a spawned one, each run of such a schedule, a proposal the
user starts) carries that mark, so its own memory writes and launches ask too. A
scheduled run never runs under a more autonomous mode than the user's current default,
whatever mode the chat that created it was in.

"Allow for this chat" is scoped so one approval doesn't widen into unrelated autonomy: it
covers a tool kind for the chat, except that `schedule_run`, `spawn_session`, and
`dispatch_writable_agent` each need their own grant, each MCP server is granted
separately, and network egress is granted per destination. A writable subagent runs
shell commands, so dispatching one asks wherever shell asks. A PreToolUse hook's
`approve` stands in only for the ordinary prompt of the user's own mode or rules: it
is ignored from a project's hooks, and it never skips a check that asks in every mode
(a managed or project `ask` rule, a shell command that escapes the project or discards
work, a credential read or write, a tainted memory write or launch, or unconfined shell
before the user's per-run consent to it).

Reports that demonstrate a way to **bypass** a control that is supposed to hold (for
example, escaping the shell sandbox, writing outside the workspace without approval,
reaching a private/metadata network address through a network tool, sending network
egress to a destination the run was never granted, exfiltrating a stored key through one
of Houston's own network tools, getting outsider-written tool output to close its
untrusted-content fence or render outside it, or leaking stored keys to the renderer or
disk in plaintext) are in scope and very welcome.
