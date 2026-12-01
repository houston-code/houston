<p align="center">
  <img src="build/icon.png" alt="Houston" width="128">
</p>
<h1 align="center">Houston</h1>

An open-source coding agent you can leave in full auto: shell commands run in an OS
sandbox (macOS, Linux): writes stay in the project, and network reaches only package
registries, code hosts, and domains you add. No telemetry, no account. Bring your own
model: Claude, GPT, Gemini, any OpenAI-compatible API, or a local model (Ollama,
LM Studio).

On Windows there is no OS sandbox yet, so shell commands ask before they run, even in
full auto.

**Website and downloads: [houstoncode.ai](https://houstoncode.ai)**

<p align="center">
  <img src="website/public/assets/demo/houston-demo.gif" width="880"
    alt="Houston in full auto: the OS sandbox refuses a setup script's write to ~/.zshrc and blocks a download from a host that isn't allowed; when the cloud model can't be reached, the chat finishes on a local model; then a CSS fix reloads live in the preview.">
</p>
<p align="center"><sub>The real app with scripted model replies.</sub></p>

> **Beta.** Houston is pre-1.0: expect rough edges, and settings or behavior may change
> between releases. Please [report problems](https://github.com/houston-code/houston/issues)
> you run into.

Built with Electron + React + TypeScript. Runs on macOS 13 Ventura or newer
(Apple Silicon and Intel), Windows 10 or newer (x64), and Linux x64 (glibc 2.35+).
The standalone CLI runs anywhere Node 22+ does.

Open source under the [Apache License 2.0](LICENSE).

## Highlights

- **Sandboxed full auto.** Shell commands run under Seatbelt (macOS) or bubblewrap
  (Linux): writes stay in the project, and network goes through a proxy that allows
  package registries, code hosts, and the domains you add. Commands that can throw
  away work still ask.
- **Any model, per chat.** Each chat keeps its own model, reasoning effort, and
  approval mode. Use API keys, your cloud account, any OpenAI-compatible host, or a
  local model, and name fallback models for when one can't serve a turn.
- **Your checkout stays clean.** In a git repo each new chat runs in its own worktree
  on its own branch, and one click reverts the files a turn changed.
- **Outside content is fenced.** Web pages, search results, GitHub issues and CI logs,
  and MCP results arrive marked as untrusted data, and a page or MCP result that looks
  like an injection attempt is read by an isolated model call with no tools.
- **One agent, many places.** The desktop app, an interactive terminal, headless runs
  for scripts and CI, editors that speak the Agent Client Protocol, and a GitHub Action.
- **Nothing phones home.** No telemetry and no account. Releases are signed, ship with
  SBOMs and build provenance, and can be [verified](docs/verifying-downloads.md).

The full list is in [docs/features.md](docs/features.md).

## Install

**Desktop app.** Download it from [houstoncode.ai](https://houstoncode.ai/#download) or
the [latest release](https://github.com/houston-code/houston/releases/latest): a `.dmg`
for macOS, a `-setup.exe` for Windows, and an `.AppImage` or `.deb` for Linux. macOS
builds are signed and notarized; on Windows, SmartScreen warns until the installer is
signed (**More info**, then **Run anyway**). Per-platform details, update behavior, and
signing are in [docs/install.md](docs/install.md).

**Terminal only.** The standalone CLI needs Node 22 or newer and nothing else. Each of
these puts a `houston` command on your PATH:

```bash
brew install houston-code/tap/houston                # Homebrew (macOS, Linux)
npm install -g @houston-code/cli                     # npm
bun add -g @houston-code/cli                         # bun
curl -fsSL https://houstoncode.ai/install.sh | sh    # install script (macOS, Linux)
```

The CLI loads no Chromium and needs no display server, so it runs on headless servers
and small VPSes. See [docs/cli.md](docs/cli.md).

## Quick start

1. **Connect a model.** Paste an API key for Anthropic, OpenAI, or Gemini (it is
   tested before it is saved), or point at a running Ollama or LM Studio server, which
   needs no key. In the terminal, set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or
   `GEMINI_API_KEY`, or run `houston providers`.
2. **Open a project folder.** Use the control bar above the composer, or drag a folder
   onto the window. In the terminal, run `houston` in the folder or pass `--cwd`.
3. **Pick an approval mode.** *Plan* (read-only), *ask* (every edit and command asks),
   *auto-edit* (edits apply, commands ask), or *full auto*. A new install starts in full
   auto where the OS sandbox is available, and in *ask* elsewhere.
4. **Give it a task.** Ask it to build, fix, or explain something. **Take the tour**
   in the command palette (⌘K) or the Help menu replays the tips.

```bash
houston                                                   # interactive session here
houston -p "Summarize the architecture"                   # one-shot, read-only by default
houston -p "Add a test for utils/date.ts and run it" --full-auto
cat task.md | houston -p - --full-auto --json --max-cost 5 --verify "npm test"
```

Headless flags, JSON events, and exit codes are in [docs/headless.md](docs/headless.md).

## FAQ

**Can I use my Claude or Gemini subscription?** No. Anthropic and Google don't allow
third-party apps to use their consumer subscriptions. Houston uses an API key, your
cloud account (Amazon Bedrock, Google Vertex AI, Microsoft Foundry, or Azure OpenAI),
any OpenAI-compatible host, or a local model. To keep spend visible, the desktop app
shows each chat's running estimated cost, the terminal shows each turn's cost, `/cost`
and `/usage` give totals, and a per-run spend limit (`--max-cost` in headless runs, or
a saved limit) stops a run when it is reached.

**Does it send telemetry?** No. Houston sends your prompts, code, and files only to
the model and other providers you configure. [docs/PRIVACY.md](docs/PRIVACY.md) lists
what it stores and every place data goes.

**Is it safe to run in full auto?** Safer than an unconfined agent, not risk-free. On
macOS and Linux the sandbox keeps writes in the project and network to package
registries, code hosts, and domains you add, and destructive commands, credential
files, and project control files ask in every mode. But a sandboxed command can still read most of your filesystem and can damage
the project itself, and Windows has no sandbox. For a project you don't trust, use
*ask* or *auto-edit*. [docs/threat-model.md](docs/threat-model.md) and
[docs/sandboxing.md](docs/sandboxing.md) spell out what is and isn't protected.

## Security in brief

- **Shell sandbox (macOS, Linux).** Writes are limited to the project and temp folders,
  and network reaches only package registries, code hosts, and domains you add (full
  auto has it from the start; ask and auto-edit start offline). Reads are not
  confined: a sandboxed command can read most of the filesystem. On Linux, bubblewrap
  needs user namespaces, which stock Ubuntu 24.04 and later block until you allow them;
  `houston doctor` says whether the sandbox works and how to fix it
  ([docs/sandboxing.md](docs/sandboxing.md#linux-bubblewrap-and-apparmors-user-namespace-restriction)).
- **No sandbox on Windows.** Shell commands run unconfined, so each one asks, even in
  full auto, until you allow them for that chat.
- **What asks in every mode.** Commands that can throw away work or wipe data,
  reading or changing credential files, changing project control files (such as
  `.houston/`, CI workflows, `.mcp.json`), MCP tool calls, GitHub merges and closes,
  the agent's own web and localhost requests (once per site or host), and shell
  network to a host that isn't on the allowlist.
- **File tools are contained** to the workspace, symlinks included, on every OS.
- **Secrets stay out of the transcript.** Tool results, the transcript, and logs are
  scrubbed of known token formats and stored keys, and the desktop app encrypts keys
  with the OS credential store.

Details: [docs/security-model.md](docs/security-model.md),
[docs/threat-model.md](docs/threat-model.md), [docs/sandboxing.md](docs/sandboxing.md),
and [SECURITY.md](SECURITY.md) for reporting a vulnerability.

## Documentation

- [Features](docs/features.md): everything Houston does, in detail
- [Install and updates](docs/install.md): platform downloads, first run, auto-update
- [Headless and scripting](docs/headless.md): `-p`, JSON events, budgets, exit codes
- [Interactive terminal and standalone CLI](docs/cli.md): `houston -i`, slash commands, keys
- [GitHub Action](docs/github-action.md): mentions, reviews, CI fixes, implementation runs
- [Editor integration (ACP)](docs/acp.md): `houston --acp` in any ACP editor
- [Security model](docs/security-model.md), [threat model](docs/threat-model.md), and
  [sandboxing](docs/sandboxing.md)
- [Signing and verifying downloads](docs/verifying-downloads.md)
- [Privacy](docs/PRIVACY.md)
- [Architecture](docs/architecture.md) and [development](docs/development.md)
- [User guide](docs/houston-guide.md), also at [houstoncode.ai/docs](https://houstoncode.ai/docs)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to build, test, and send changes, and
[docs/development.md](docs/development.md) for the scripts and release builds.

## Roadmap

What's not done yet (deferred increments and bigger directions planned for later)
is tracked in [ROADMAP.md](./ROADMAP.md) with the rationale for
each.

## License

Houston is licensed under the **[Apache License 2.0](LICENSE)**. You may use it for
any purpose, study and modify the source, and redistribute original or modified
copies, commercially or not. In return the license asks that you keep the license
and copyright notices, ship the [NOTICE](NOTICE) file with your distribution, and
state which files you changed. It also includes an express patent grant from every
contributor, and a patent-retaliation clause that ends that grant for anyone who
sues over patents in Houston.

Two things it does not give you: the **Houston** brand, and any warranty (sections 7
and 8 disclaim all of them).

The brand is reserved in two separate ways, because a name and a piece of artwork are
protected differently. The **name** is a trademark, and Apache-2.0 section 6 grants no
trademark rights. The **logo** is also copyrightable artwork, so the icon and logo
files are explicitly carved out of the Apache grant in [NOTICE](NOTICE); they live in
the repository so the project can build and ship itself, not as material you are
licensed to copy and modify. Everything else here, source and non-source alike, is
Apache-2.0 with no carve-out.

[TRADEMARK.md](TRADEMARK.md) is the practical version: what you may do without
asking (redistribute unmodified builds under the name, package Houston, refer to it
in your own work, fork it and say so) and the one thing it asks in return, which is
that a modified build you hand to other people gets a different name.

Houston bundles third-party open-source components, each under its own license;
they are listed with their license texts in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), which also ships inside the
packaged app. A CI [license gate](docs/development.md#build-a-release) keeps a copyleft or
source-available dependency from silently landing in that closure.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how contributions are licensed, and
the [Code of Conduct](CODE_OF_CONDUCT.md) for what is expected of everyone taking
part.

## Legal

Houston ships as a plain Apache-2.0 project: no separate Terms of Use, no account,
nothing to accept. The warranty disclaimer and liability limitation in sections 7
and 8 of the [LICENSE](LICENSE) apply on their own.

So, plainly: Houston is provided **as is**, and you use it at your own risk. It can
read, edit, delete, and run files and commands on your device, and it sends your
prompts, code, and files only to the model and other providers **you** configure,
under those providers' own terms, privacy, and model-training policies. You are
responsible for reviewing the agent's actions, keeping backups, and meeting any
data-residency or data-protection obligations that apply to you.

[docs/PRIVACY.md](docs/PRIVACY.md) describes what Houston stores and where data
goes. It is a description of the software's behavior, not a contract: Apache-2.0
requires no such document, but the "we receive nothing" claim is worth writing
down rather than leaving to be inferred.
