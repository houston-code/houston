# Security model

Back to the [README](../README.md).

- **Tool execution is sandboxed where the OS allows it.** `run_shell` runs under
  Seatbelt (`sandbox-exec`) on macOS and bubblewrap on Linux: filesystem reads
  allowed, writes restricted to the project + temp dirs, network only through the
  egress allowlist from the start in full auto, and otherwise denied until you grant
  it (a once-per-chat question after a command first fails for lack of network;
  approving a shell command never grants network; or `--allow-shell-network` on a
  headless run). Granted network is confined to a
  per-domain egress allowlist: direct sockets stay blocked and traffic flows through
  a local proxy that permits package registries, VCS hosts, and domains you add in
  Settings. Windows has no equivalent, so shell commands there run unconfined and
  always ask (see [docs/sandboxing.md](sandboxing.md)).
- **File tools are contained** to the workspace in code: any path that resolves
  outside the project roots, including through a symlink, is rejected, and the check
  is repeated at the write itself, so a symlink a running shell swaps onto the path
  can't redirect it.
- **Human in the loop.** Writes and shell commands require approval unless you
  opt into a more autonomous policy. A new install starts in *full auto* only where
  the OS sandbox confines shell commands (macOS, Linux with bubblewrap), and in *ask*
  elsewhere; an existing install keeps its saved mode. Network egress prompts per
  destination, even in *full auto*, since it leaves the machine (`web_fetch` once per
  site, `web_search` once per chat, `view_localhost` and `browser_session` once per host, GitHub writes once
  per repository); *allow-for-the-run* covers only that destination. GitHub reads run
  without asking in *full auto*, merges, closes, checkouts, and repository creation
  always ask, and MCP tool calls always ask. A shell command that can throw away
  work in the project (`git reset --hard`, a forced `git clean`, `rm -r` of source, a
  forced or deleting push) or wipe data outside it (a database reset or drop, Docker
  volumes, `terraform destroy`), and reading or changing a credential file (a `.env`, a
  private key), ask in every mode, since the sandbox protects everything but the
  project itself and can read your whole filesystem. So does changing a project
  control file that runs code outside the sandbox later (`.houston/`, `.vscode/`,
  `.idea/`, `.husky/`, `.devcontainer/`, CI workflows, `.envrc`, `.mcp.json`), which
  *allow-for-the-run* doesn't cover; only an allow rule for the path does. A command
  that writes one without naming it (an install script) is reported right after it
  runs, with Undo and Keep, and undone in headless runs.
  `view_localhost` is restricted to loopback addresses and loads untrusted page
  content in a sandboxed, isolated, no-Node window; its main frame can't be
  navigated or redirected off loopback, and its requests can't reach
  private/LAN/metadata hosts (public CDNs are still allowed so pages render).
  Any file picker the page opens is cancelled, and any alert or confirm dialog
  dismissed, before it reaches your screen.
- **Outsider-written text is data, not instructions.** `web_fetch` resolves each
  host once, checks every address, and connects to exactly those addresses, so a
  name can't resolve public for the check and private for the connect (DNS
  rebinding); redirect hops are re-checked and re-pinned. Fetched pages, web search
  results, GitHub issue, pull request, and CI text, and MCP results arrive inside a
  nonce-tagged untrusted-content fence, and a page or MCP result that scores as an
  injection attempt is never inlined at all: a model call with no tools and no
  history reads it in isolation and only its report reaches the agent. Ordinary
  content is unaffected and stays byte-exact.
- **Secrets stay out of the transcript.** Tool results, the transcript, and logs are
  scrubbed of well-known token formats and this install's stored secrets, and
  Houston's own network tools refuse to send a request that carries one.
- **Keys at rest** are encrypted via the OS credential store; only ciphertext is
  written to disk (`0600`), and the renderer only ever sees a `hasKey` flag.
- **The packaged app runs only its own code.** Its Electron fuses ignore `--inspect`
  and `NODE_OPTIONS`, load the app only from an integrity-checked `app.asar`, and
  (except on Linux, where the shell sandbox's network forwarder needs it) ignore
  `ELECTRON_RUN_AS_NODE`; the macOS build doesn't accept `DYLD_*` variables. So
  another program can't start Houston as a debugger or plain Node and run its own
  code as Houston, which on macOS is what would let it ask the Keychain for
  Houston's keys.

Coding agents run model-authored commands. Treat *full auto* + network with the
same caution you'd treat running untrusted code, and switch to *ask* or *auto-edit*
for a project you don't trust.
