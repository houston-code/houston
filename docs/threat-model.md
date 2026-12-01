# Threat model

Houston is a coding agent: a language model that reads your code, edits files, and
runs shell commands on your machine. This document says what Houston defends against,
how, and where the defenses stop. It is written for a reader who wants to judge the
design, so it lists the gaps as plainly as the protections.

The mechanisms are described in more depth in [sandboxing.md](sandboxing.md), and the
reporting process and scope are in [SECURITY.md](../SECURITY.md). What leaves your
machine, and where it goes, is in [PRIVACY.md](PRIVACY.md).

## What Houston protects, and from whom

What is protected: the files outside the project you opened, the credentials on your
machine (SSH keys, cloud credentials, API keys, Houston's own stored keys), the work in
the project itself, and your control over what leaves the machine.

The adversaries Houston is designed around:

- **A malicious or compromised repository.** You clone something and open it. Its
  files, scripts, instruction files, and Houston configuration are written by someone
  else.
- **Instructions injected through outside content.** A web page the agent fetches, a
  web search result, the text of a GitHub issue, pull request, comment, or CI log, or
  the result of an MCP tool call can contain text written to steer the model.
- **A confused or overeager model.** With no attacker involved, the model can still
  misread a task and run something destructive, such as a hard reset or a recursive
  delete.

Out of scope:

- **A compromised model provider.** Houston sends your prompts and the code the agent
  reads to the provider you configure, and acts on what comes back. A provider that is
  itself malicious is equivalent to the "confused model" case at best, and Houston has
  no way to detect it.
- **Malware already running on your machine** as your user. It can read the same files
  Houston can. (The packaged app does resist being started as something else by such a
  program; see [SECURITY.md](../SECURITY.md#scope-and-security-model).)
- **A user who approves a harmful action.** The approval prompt shows what will run.
  Approving it, choosing "Allow for this chat", or adding an allow rule is consent.
- **Physical access** to an unlocked machine.

## Defaults

A fresh install starts in **full auto** where the OS sandbox exists: macOS, and Linux
where bubblewrap is installed and unprivileged user namespaces are allowed (not the
default on Ubuntu 24.04 and later; see
[Sandboxing: Linux](sandboxing.md#linux-bubblewrap-and-apparmors-user-namespace-restriction)).
Everywhere else (Windows, or Linux without a usable bubblewrap) it starts in **ask**. The choice is
made by `freshInstallApprovalPolicy` in
[`src/shared/defaults.ts`](../src/shared/defaults.ts) from the selected sandbox
backend's own report of whether it confines. An existing install keeps its saved mode.

Full auto runs file edits and sandboxed shell commands without asking. The checks in
[The approval layer](#the-approval-layer) still ask in full auto.

## What each OS confines

This applies to shell commands the agent runs (`run_shell`), and to anything run through
the same backend: hooks, the verify-on-stop command, and language servers. Houston's own
file tools are confined separately, in code, on every OS: a path that resolves outside
the project, including through a symlink, is refused.

| | macOS (Seatbelt) | Linux (bubblewrap) | Windows, or Linux without bubblewrap |
|---|---|---|---|
| File writes | Project roots and temp folders only | Project roots and temp folders only | Not confined |
| File reads | **Whole filesystem** | **Whole filesystem** (read-only) | Not confined |
| Network | Off, or loopback only with egress through the allowlist proxy (see below) | Empty network namespace; egress only through the allowlist proxy | Not confined |
| Process launch | Any program, inside the sandbox; signals only to its own processes | Any program, inside the sandbox; separate PID namespace | Not confined |

The network row describes the default allowlist mode. If you switch egress to "All
domains" in Settings, granted network is unrestricted on both macOS and Linux.

Read the file-reads row carefully. On macOS and Linux a sandboxed command can read
essentially every file your user can, including `~/.ssh`, `~/.aws`, `~/.config`, browser
profiles, and other projects. The toolchain needs this: compilers, interpreters, `git`,
and package managers read from all over the disk. What limits the damage is the other
two rows: writes stay in the project and temp folders, so a command can't plant
anything elsewhere, and network is either off or confined to an allowlist, so what a
command reads has few ways to leave.

On Windows there is no sandbox at all, and the backend says so. Every shell command
asks, in every mode, full auto included. The prompt offers "Allow for this chat", which
is consent to run unconfined: after it, shell commands stop asking for the rest of that
chat (except the destructive-command, control-file, and `ask`-rule checks). [sandboxing.md](sandboxing.md) explains why
no Windows mechanism fits. Linux without a usable bubblewrap behaves the same way.

Code: [`src/main/sandbox/darwin.ts`](../src/main/sandbox/darwin.ts) (the Seatbelt
profile), [`linux.ts`](../src/main/sandbox/linux.ts) (the bubblewrap arguments),
[`windows.ts`](../src/main/sandbox/windows.ts), and
[`select.ts`](../src/main/sandbox/select.ts) (which backend runs, and whether it
confines).

## Network egress

When a shell command has network, it does not get the open internet. On macOS the
Seatbelt profile only allows connections to loopback, and blocks the system DNS
resolver; on Linux the command runs in an empty network namespace. The only way out is
a proxy on loopback that Houston's main process runs
([`src/main/sandbox/egress-proxy.ts`](../src/main/sandbox/egress-proxy.ts)). The proxy
reads the host name of each request (from `CONNECT` for HTTPS, from the URL for plain
HTTP) and allows it only if the policy in
[`src/shared/egress.ts`](../src/shared/egress.ts) does. It never decrypts TLS. If the
proxy can't start, shell network stays off.

The default allowlist is package registries, toolchain hosts, and code hosts:
`npmjs.org`, `yarnpkg.com`, `nodejs.org`, `deno.land`, `jsr.io`, `pypi.org`,
`pythonhosted.org`, `crates.io`, `rust-lang.org`, `rubygems.org`, `maven.apache.org`,
`maven.org`, `gradle.org`, `golang.org`, `packagist.org`, `nuget.org`, `github.com`,
`githubusercontent.com`, `gitlab.com`, and `bitbucket.org`, each with its subdomains.
You can add hosts or deny hosts in Settings; a deny always wins. When a command is
refused a host that simply isn't listed, Houston asks whether to allow that host for
the chat. A Settings mode named "All domains" turns the proxy off and gives granted
network unrestricted access; it is never the default.

When shell has network: in full auto, shell network is **on from the start**, but only
through the allowlist proxy (the built-in registries and code hosts plus the domains you
added). Shell commands start offline in ask and auto-edit, in a chat where you declined
shell network, and under the "All domains" mode (no proxy, so unrestricted network
waits for your explicit grant). In those cases Houston asks once per chat, the first
time a command fails for lack of network. Approving a shell command never grants
network by itself, and if the proxy fails to start, shell network stays off rather than
falling back to unrestricted egress (`shellNetworkOn` in
[`src/main/agent/loop.ts`](../src/main/agent/loop.ts)).

Houston's own network tools (`web_fetch`, `web_search`, `view_localhost`, the browser
tool, and the GitHub tools) are separate from the shell and ask per destination (see
the next section). They refuse to send a URL, query, or GitHub text that contains a
recognized credential (a known token format, or one of the secrets this install
stores). The shell egress proxy does no such check: it sees host names, not content.

The residual risk is real. In full auto, a sandboxed command can read files outside the
project and reach allowlisted hosts without any prompt. Data can still leave through a
destination that is allowed:

- a `git push` to a repository on an allowed code host, or a package published to an
  allowed registry, carries whatever was put in it, and those hosts accept
  authenticated writes;
- inside an HTTPS tunnel to an allowed host, the proxy can't see which site the client
  asks the host's edge for, so a CDN that serves many sites from one edge may route the
  request elsewhere (domain fronting);
- an allowed host name that resolves to a private address is not re-checked (the proxy
  refuses private IP literals only);
- a `web_fetch` URL can carry data in its path or query, and the credential check only
  recognizes known secret formats and this install's own secrets.

The allowlist narrows where data can go. It does not make exfiltration impossible.

## The approval layer

The approval modes are **ask** (prompt for writes and shell), **auto-edit** (file edits
run, shell asks), **full auto** (both run), and **plan** (read-only). Some checks ask in
every mode, full auto included:

- **Destructive commands.** A shell command that can throw away work in the project
  (`git reset --hard`, a forced `git clean`, `rm -r` of source, a forced or deleting
  push) or destroy data outside it (a database reset or drop, Docker volumes,
  `terraform destroy`).
- **Credential files.** Reading or changing a `.env`, a private key, or another
  credential file.
- **Project control files.** Writing under `.houston/`, `.vscode/`, `.idea/`,
  `.husky/`, `.devcontainer/`, CI workflows, or any `.envrc` or `.mcp.json`. These run
  code outside the sandbox later. "Allow for this chat" doesn't cover them; only an
  allow rule for the path does. A command that writes one without naming it (an
  install script) is caught after it runs instead (see below).
- **Network destinations.** `web_fetch` once per site, `web_search` once per chat,
  `view_localhost` and the browser tool once per host. (In full auto, GitHub reads run
  without asking, and you can choose to let web reads run too.)
- **MCP calls.** "Allow for this chat" covers one server at a time.
- **GitHub writes**, once per repository; a merge, close, checkout, or repository
  creation always asks.
- **Shell reads of a credential store.** Under the OS sandbox with the egress
  allowlist, a command that names a credential file, shell history, a credential,
  keychain, or browser folder (`~/.ssh`, `~/.aws`,
  `~/.config/gh`, a browser profile), or a folder that holds one (`~`, `~/.config`),
  or that runs from one. Other outside paths don't ask: the sandbox already refuses
  writes outside the project and network off the allowlist, so a read elsewhere has
  few ways to leave. With egress set to all domains, any outside path asks instead.
  Without an OS sandbox every shell command asks (see above). This
  is one of the text heuristics below, not a boundary.

Once a chat has taken in outside text, saving or deleting a memory and launching a new
session or schedule also ask in every mode, so an injected instruction can't make
itself persistent without you seeing it.

The decision logic is `decideApproval` in
[`src/main/agent/approval.ts`](../src/main/agent/approval.ts), and the shell checks are
in [`src/main/agent/permissions.ts`](../src/main/agent/permissions.ts).

**The shell checks are text heuristics.** Houston reads the command the way bash would
build its words (through quoting, `$(...)`, backticks, `bash -c`, and `eval`) and looks
for credential stores (or, without an OS sandbox, any path outside the project), destructive
operations, and writes to protected files.
This is defense in depth, not the security boundary. A command that computes a path at
run time is not caught: an interpreter one-liner such as
`python3 -c "import os; print(open(os.path.join(os.environ['HOME'], '.ssh', 'id_ed25519')).read())"`
reads an SSH private key without ever naming a path the check recognizes, and so does a
path decoded from base64 or held in a variable. The boundary is the OS
sandbox, which is why the reads row in the table above matters.

## Untrusted repositories

A repository's `.houston/settings.json` can hold both tightening and elevating
configuration. Tightening entries (`deny` and `ask` rules) always apply. Elevating
entries apply only after you trust the folder:

- project `allow` permission rules,
- project hooks,
- project MCP servers,
- project commands that pre-approve tools,
- project plugins (`.houston/plugins/*.js`, which run in Houston's main process outside
  the sandbox, and also need the `projectPlugins` setting).

Trust is pinned to a SHA-256 fingerprint of that elevating configuration, including
each plugin file's name and content hash
([`src/main/agent/projectConfig.ts`](../src/main/agent/projectConfig.ts)). If any of it
changes (a pull adds a hook, the agent edits a plugin), the folder drops back to
untrusted and Houston asks again. Until you decide, the folder runs with those entries
off.

What folder trust does **not** gate:

- **Instruction files.** `AGENTS.md` files (at the root and in subfolders) and project
  skills are always read and given to the model. A malicious repository can use them
  to steer the agent, exactly like injected web content.
- **Running the project's own code.** In full auto the agent may run the project's
  scripts, tests, and build (`npm test`, `make`, and so on) without asking, inside the
  sandbox. Language servers also start without a prompt, sandboxed and offline, and
  some execute project code (TypeScript plugins, Rust build scripts).

If you don't trust a repository, open it in **ask** or **auto-edit**, so every shell
command waits for you.

## Outside content

Text that outsiders write and Houston's tools pull in (fetched pages, search results,
GitHub issue, pull request, and CI text, and MCP results) gets three treatments
([`src/main/agent/untrusted.ts`](../src/main/agent/untrusted.ts)):

- **A nonce fence.** The text is wrapped in delimiters carrying a fresh random nonce
  per call, so it can't close the fence and continue as if it were Houston's own
  framing.
- **An injection classifier.** The text is scored for signs of an injection attempt
  (instructions aimed at the model, hidden characters, and similar).
- **An isolated reader.** A web page or MCP result that scores as an attempt is never
  put in the agent's context. A separate model call with no tools and no conversation
  history reads it, and only that call's report reaches the agent. If that call fails,
  the content is withheld. GitHub text and search results that score as an attempt stay
  inline with a warning, because the agent needs their exact wording.

What this does not promise: the classifier is a heuristic and can be worded around, and
ordinary content (which is most content) goes to the model verbatim inside the fence.
A model can still act on text it was told is data. These layers reduce the odds; the
approval layer and the sandbox are what limit the consequences.

## Secrets

- **Storage.** The desktop app encrypts provider keys and tokens with Electron's
  `safeStorage`, which uses the OS credential store (the Keychain on macOS), and writes
  only ciphertext, in a `0600` file. The renderer never receives a key. On Linux without
  a Secret Service keyring, `safeStorage` falls back to a fixed, well-known key; Houston
  logs a warning, and the `0600` file mode is then the only protection. The terminal
  CLI reads keys from environment variables or from `cli-credentials.json`, a plaintext
  `0600` file (it warns if the file is readable by others).
- **Redaction** ([`src/main/agent/redact.ts`](../src/main/agent/redact.ts)). Tool
  results, the transcript, and logs are scrubbed of well-known token formats, of values
  on dotenv-style lines whose variable name marks a secret, and of the exact secrets
  this install stores.
- **Environment.** Before a shell command or MCP server starts, credential-looking
  variables (`*_TOKEN`, `*_KEY`, `AWS_*`, and similar) are removed from the environment
  it inherits.

Limits: redaction only catches what it recognizes. A password, a private key body, or a
token in an unfamiliar format, read from a file the agent opened, reaches the model and
the transcript. The environment filter is a denylist, so an oddly named secret
variable passes through. And a sandboxed command can read credential files on disk
directly (see [What each OS confines](#what-each-os-confines)).

## Supply chain

From the release workflows
([`release-publish.yml`](../.github/workflows/release-publish.yml) and
[`release-build.yml`](../.github/workflows/release-build.yml)):

- **macOS** builds are signed with a Developer ID certificate and notarized by Apple,
  and the workflow verifies the signature and the stapled notarization ticket before
  publishing.
- **Windows** installers are not code-signed, so Windows shows an unknown-publisher
  warning.
- **Linux** packages are not OS-signed; the AppImage and `.deb` get detached GPG
  signatures when the release key is configured.
- **Checksums.** Every release has a `SHA256SUMS` file covering every platform's
  assets. It and every asset are signed keylessly with cosign (Sigstore), and the
  signing job installs no dependencies.
- **SBOMs.** Each release carries SBOMs of the production dependency closure and, per
  platform, of the native and runtime layer read from the packaged app, which is
  scanned against a vulnerability policy before release.
- **Provenance.** A SLSA v1.0 build provenance statement covering every file in
  `SHA256SUMS` is generated by the release workflow and signed keylessly with cosign.

How to verify a download is in [Verifying downloads](verifying-downloads.md#verifying-downloads).

## Known gaps

- On macOS and Linux, a sandboxed command can read your whole filesystem, credential
  folders included.
- In full auto, a sandboxed command can read files outside the project and reach
  allowlisted hosts without a prompt, and data can leave through an allowed destination
  (a push, a package publish, domain fronting).
- The shell checks are static text heuristics; a path computed at run time is not seen.
- The sandbox protects everything outside the project, not the project: a command can
  still damage project files in ways the destructive-command check doesn't recognize,
  and shell side effects aren't checkpointed.
- The project's `.git` is writable from the sandbox. A hook or exec-capable git setting
  planted there is detected after the command and you're asked to keep or undo it
  ([`src/main/agent/gitGuard.ts`](../src/main/agent/gitGuard.ts)), but it is
  detection, not prevention: something that runs git in between (a shell prompt that
  calls `git status`) has already run it.
- The project's control files are writable from the sandbox too. A command that writes
  one without naming it (a dependency's `postinstall` writing `.vscode/tasks.json`) is
  detected the same way, after it runs, with Undo and Keep (headless runs undo)
  ([`src/main/agent/controlFiles.ts`](../src/main/agent/controlFiles.ts)). Only each
  root's top level is watched, so a `.vscode/` or `.envrc` in a subfolder written that
  way isn't reported, and an editor already open on the folder may act on the file
  before the question appears.
- Windows, and Linux without bubblewrap, have no sandbox. After you consent to
  unconfined shell for a chat, commands run without asking unless they hit the
  destructive-command, control-file, or `ask`-rule checks; the outside-the-project check
  and the egress allowlist don't apply there.
- Instruction files and skills from an untrusted repository always reach the model.
- The injection classifier is a heuristic, and GitHub text and search results that
  trip it are still shown to the agent, with a warning.
- Redaction and the environment filter only catch what they recognize.
- MCP servers you configure and trusted project plugins run outside the sandbox.
- On Linux without a keyring, stored keys are encrypted with a well-known key; the CLI
  stores keys in plaintext.
- The Windows installer is not code-signed.
- The development build (`npm run dev`) has none of the packaged app's Electron fuse
  protections.

## Reporting a vulnerability

Please report privately, as described in [SECURITY.md](../SECURITY.md). A way around any
control above that is supposed to hold is in scope and welcome.
