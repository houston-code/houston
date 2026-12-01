# Features

Back to the [README](../README.md).

- **Any model, your keys.** Anthropic (Claude), OpenAI (GPT), Google (Gemini),
  any OpenAI-compatible endpoint, and local models via Ollama or LM Studio. Claude
  also runs through your cloud account (Amazon Bedrock, Google Vertex AI, or
  Microsoft Foundry), and GPT through your own Azure OpenAI deployments. Add a
  known host (OpenRouter, Together, Fireworks, Groq, and more) in one click, point
  at any custom endpoint, and fetch live model lists in Settings. The searchable
  model picker shows each model's context window and capability badges (tool
  calling, vision, reasoning, with a legend), read live from the host where it
  advertises them, so it warns before you pick a model that can't call tools. It
  marks each provider's recommended model and lists your recently used models first. Name
  `fallbackModels` in settings.json and a turn the selected model can't serve
  moves on to the next one. Each chat keeps its own model, reasoning effort, and
  approval mode, so switching in one chat never changes another; new chats start
  from the defaults (**Use for new chats** makes an open chat's settings the
  defaults).
- **Image attachments.** Drag-drop or paste images (PNG/JPEG/GIF/WebP) into the
  composer to send them to a vision-capable model: screenshots, diagrams,
  mockups. The affordance is offered only when the selected model supports
  vision. Thumbnails show inline and the images persist with the conversation.
  The agent can also `read_file` an image or PDF in the project and view it
  directly, and images a tool produces (a `read_file` image, a `view_localhost`
  screenshot) reach any vision-capable model, on Anthropic, OpenAI, and Gemini
  alike. (PDFs are Anthropic-only; elsewhere they fall back to a text placeholder.)
- **Agentic tool use.** The agent can `read_file`, `write_file`, `edit_file`,
  `multi_edit`, `apply_patch`, `notebook_edit`, `list_dir`, `glob`, `search_files`,
  `ast_grep`, `run_shell`, `git_status`, `git_diff`, `web_fetch`, `web_search`,
  `gh_pr_*` (pull requests), `todo_write`, `pr_sweep`, and `ask_user` to actually
  do the work, not just describe it. Reads the agent asks for together (e.g. open
  five files at once) run **concurrently**, in a subagent too, even after an edit
  in the same step (they wait for it to land first); anything that writes, runs a
  command, or needs approval runs on its own, in order. Edits are matched
  **resiliently**: if the model's snippet drifts from the file by indentation or
  whitespace, Houston still locates and applies it instead of failing, and shows the
  model the lines it actually changed. Reads come back **line-numbered**, and the
  agent must have read a file, unchanged since, before it overwrites or edits it, so
  an edit you make in your editor mid-turn is never clobbered.
  `search_files` ships with a bundled **ripgrep**, so fast content search works
  out of the box without anything installed on your PATH (it falls back to a
  built-in scan if the binary is ever unavailable).
- **Jupyter notebooks.** `read_file` on an `.ipynb` shows it as **numbered
  cells**, with each cell's source and a summary of its output (a plot is named,
  not dumped as base64), instead of the raw JSON a notebook is stored as.
  `notebook_edit` then edits a cell by that same number, so the rest of the
  document (other cells, their outputs, kernel metadata) is left exactly as it
  was, and replacing a code cell clears the now-stale output it used to produce.
  Files that turn out to be binary are reported as such rather than being decoded
  into pages of nonsense.
- **Structural code search.** `ast_grep` matches code by its **syntax tree**
  rather than text, using a bundled [ast-grep](https://ast-grep.github.io)
  binary. Meta-variables make it precise (`console.log($A)`,
  `function $F($$$) { $$$ }`, `useEffect($CB, [])`), so the agent can find
  calls, declarations, and JSX without the false positives of a regex. Pass the
  language (`ts`, `tsx`, `py`, `rust`, …).
- **Web search.** Pick a search provider and supply its API key (Settings →
  *Tools* → *Web search*) and the agent can `web_search` the web for current
  information. With no search key, models on the Claude API or OpenAI use their
  provider's built-in web search instead, billed to your model key. Like `web_fetch`, it asks before it leaves the machine (once per chat
  in full auto, unless Settings → *Permissions* → *Web reads in full auto* lets it
  run without asking).
- **See its own localhost.** After starting a dev server (a background
  `run_shell`), the agent can `view_localhost` to load the page in an offscreen
  Electron window, screenshot it, and read back the browser console, closing the
  build → look → fix loop without a human eyeballing the page. The screenshot
  comes back through the same vision pipeline as pasted images, so a
  vision-capable model views it directly, and it shows inline in the transcript.
  Only loopback hosts (`localhost`, `127.0.0.1`, `::1`) are allowed (public URLs
  go through `web_fetch`), and, being local network egress, it asks for approval
  (once per host in full auto, and once more for a call that clicks or types). Pass a `selector` to capture just one element. It can
  also run steps first (fill a field, click, press a key, wait for an element,
  check that some text is or isn't shown) to try a flow such as logging in and get a
  pass or fail for each step, or capture the page at several viewports and color
  schemes in one call.
- **Test a flow across calls.** `browser_session` keeps one localhost page open for
  the rest of a turn, so cookies and page state carry over between calls: `open` a
  URL, `act` with the same steps (naming elements by a ref from the last snapshot or
  by selector), `snapshot` the accessibility tree with a screenshot, read recent
  `console` messages and `network` requests (method, URL, status, timing), and
  `close`. It runs in the same hardened offscreen window, loopback pin, and network
  guards as `view_localhost`, with its own in-memory cookies, and shares its
  per-host approvals (`act` asks separately). Desktop app only.
- **Mockups and image galleries.** `render_mockup` turns an HTML mockup file in the
  project into screenshots at desktop, tablet, or mobile sizes, in a locked-down
  hidden browser with no network, and `show_images` shows image files the agent
  produced as a gallery. The full-size viewer has a before/after compare slider,
  plus Copy, Save, Show in Files, and Open file.
- **Diagrams in replies.** A Mermaid or SVG block in a reply is drawn as a diagram
  in the desktop app, with a switch to see the source. Mermaid renders in a hidden
  window with no network, and the result is shown as an image. Sandboxed
  interactive HTML visuals are off by default (Settings > *Appearance*).
- **Live command output.** While a shell command runs, its row in the transcript
  shows the latest lines of its output (credentials masked), following the newest
  line, until the full result replaces it.
- **Live preview panel.** When the agent starts a dev server (a background
  `run_shell`), Houston detects the loopback URLs it prints and opens a **Preview**
  panel, once per chat (Settings → *Tools* → *Preview* turns that off; the title-bar
  button opens it any time): a resizable right-hand dock that renders the running page live and
  interactively, right beside the chat. A script that starts several servers (a
  client and its API) shows the page it labels `Local:`, with a picker for the
  others. Multiple servers stack top-to-bottom (up to three), each showing its full
  URL with reload, copy, and open-in-browser controls; you can also add a
  `localhost` URL or port by hand. Each chat's Preview shows the servers its own agent
  started, so switching chats switches the pages. The pages render in isolated, sandboxed,
  loopback-pinned views with the same network guards as `view_localhost`, so
  untrusted dev-server output can't reach your network.
- **Chat status at a glance.** Every chat in the sidebar carries a status dot: amber
  when it is waiting on you (an approval, a question, a plan, a server asking for input,
  with the reason under the title), a grey pulse while it works, red when its last run
  failed, and blue when it finished while you were elsewhere. Mark any chat unread or
  read from its ⋯ menu (or right-click the chat) or with ⌥U (Alt+U), or from a specific reply with **Mark unread
  from here**. Reopening an unread chat lands on a "New" divider above what you missed.
  Mark everything read from the filter menu, or sort the chats that want attention to
  the top. Collapsed groups, the collapsed sidebar, and the app icon (Dock badge, or a
  taskbar dot on Windows) count what is waiting; a title-bar pill jumps to the next
  chat that needs you, and clicking a notification opens its chat. `/resume` in the
  terminal marks chats the desktop app has unread or failed.
- **Background tasks.** The tasks button in the titlebar shows a pulsing count while
  terminals or commands the agent backgrounded in the open chat are running, and opens
  a **Tasks** tab in the same right-hand dock as Preview. Another chat's backgrounded
  commands show when that chat is open; terminals show in every chat. Each row names the command that does the
  work (setup like `cd` and virtualenv activation is stripped), its port and folder;
  expand it for the full command, recent output, and Stop or Open preview. A shell that exited but left a server running is flagged, with a button to
  stop the leftover process. The panel never opens by itself.
- **Integrated terminal and Files panel.** A resizable, multi-tab terminal panel runs
  full PTY sessions (interactive programs, colors, resize) next to the chat. The
  Files tab of the right-hand dock browses the project like a file manager beside the
  chat (the dock also holds Background tasks, Preview, and a waiting plan's review,
  reopens on the tab used last, and **View > Reset Layout** restores the
  first-launch layout), with an in-app preview
  (syntax-highlighted code, images) and an Open action that hands a file to its
  default app. File paths in the transcript (tool rows, the receipt, relative links
  in replies) open there too, at the line when one is known. Each chat's ⋯ menu also has **Open in**, which opens the chat's
  folder in a detected editor or reveals it in the file manager.
- **Message box extras.** `Ctrl+R` searches the messages you sent before, a very
  large paste folds into a chip you can expand, and any file dropped on the box
  attaches (text inlined, binary files such as PDFs by name).
- **@-mention files.** Type `@` in the composer to fuzzy-search project files and
  drop a path into your message, with no need to paste or describe where things live.
- **Slash commands.** Type `/` for a command menu. The desktop app and the terminal
  share one set of built-ins, among them `/new` (or `/clear`), `/compact` (summarize
  older turns to free up context now), `/plan` `/ask` `/auto` `/full` (switch
  approval mode), `/model`, `/reasoning`, `/review` (adversarial review), `/rewind`,
  `/undo` and `/redo`, `/cost`, `/context` (what fills the context), `/doctor`
  (check your setup), `/skills` and
  `/agents` (list them), `/agent <name> <task>` (hand a task to one of your agents),
  and `/help`; see the [terminal table](cli.md#interactive-terminal) for the rest.
  Any Markdown file in `.houston/commands/` (or `~/.houston/commands/` for every
  project) becomes a custom command: its contents are a prompt template
  (`$ARGUMENTS` is filled in with whatever you type after the command name, `$1`,
  `$2`, … with the individual words).
- **Remember an instruction.** Start a message with `#` (`# always run the linter
  before committing`) and Houston appends it to the rules file it already reads,
  `AGENTS.md` in the project or `~/.houston/AGENTS.md` for everywhere.
- **Memory across sessions.** The agent saves what a later session should know (your
  preferences and corrections, project facts the code doesn't show) and recalls it in
  later conversations. Memories live in `~/.houston/memory`, never in the project.
  Review, edit, or delete them in Settings → Memory or with `/memory`; once a chat has
  read web or GitHub content, every save asks first.
- **Steer or queue while it works.** Keep typing while a run is in progress. **Enter**
  steers the running turn: the agent reads your message before its next step, and
  the message is labelled **Steered**. **⌘+Enter** (Ctrl+Enter on Windows and Linux)
  queues it instead, to be sent as the next turn. Line up as many as you like (a bar
  above the composer lists them, and you can drop any or clear them all); when the
  turn finishes they're combined into one next message and sent automatically. The
  queue is per-chat and lives in the background, so a follow-up still fires when its
  chat's run finishes even after you've switched to another conversation. If the
  turn fails or you stop it, the queue is held: retry (or send) it deliberately
  rather than firing onto a broken turn. A slash command typed mid-run runs as a
  command (`/compact` waits for the turn to end).
- **Subagent delegation.** The agent can `dispatch_agent` to hand a focused,
  read-only question to a subagent with its own fresh context: it reads, globs,
  and searches the project and reports back, keeping the main agent's context
  clean. `dispatch_writable_agent` delegates a whole implementation task to a
  subagent that can also edit files and run shell commands, confined to the
  project; that dispatch is approval-gated, so one consent covers the delegated
  task's local actions. Permission rules still apply inside either tier: a `deny`
  (including a managed-policy or project one) refuses the subagent's call, and an
  `ask` rule, a credential-file read (a `.env`, a private key), or a shell
  command that reads a credential store (`~/.aws`, `~/.ssh`, the home folder as
  a whole) asks you first, just as it would
  for the main agent. Either tier can also fetch public URLs and
  search the web, with every network request routed back to you as its own
  per-destination approval prompt (and shown live in the transcript); a
  subagent's shell commands never get network access. On a host without an OS-enforced sandbox,
  each shell command the subagent runs would be unconfined, so it too is routed
  back to you as its own approval prompt, exactly like an unconfined command
  from the main agent. While a subagent works, its row lists each step as it happens
  (in every client); afterwards it expands to the rendered report, every step with
  its result or diff, and the exact task, model, and tools it ran with, and **Open
  transcript** shows the whole run. This record is saved with the chat. Each report ends with an id the
  agent can `resume` to send a follow-up into that subagent's context; a dispatch
  can pass `model` to run routine legwork on a cheaper sibling model, and a
  subagent can fan out one level of nested read-only researchers of its own.
  Tokens a subagent spends roll into the conversation's usage meter, priced at
  the model it actually ran on.
- **Spawn separate sessions.** Where a subagent reports back into the current turn,
  `spawn_session` spins off a *separate* chat: the agent hands it a task, optionally
  on its own git branch and worktree, and sets it running autonomously in the
  background. It appears in the sidebar nested under the chat that started it, with a
  live status dot, seeded with
  the handed-off context as its first message (open it to watch, answer an
  approval, or take over), or with a copy of the current chat when the agent
  forks it. The spawned session inherits your current approval policy, so it is
  never more permissive than the chat that spawned it, and when it finishes the
  chat that started it gets a short report on its next turn. Use it to run
  independent work in parallel without leaving your current chat. Spawning works
  in the TUI and headless CLI too: sessions run non-interactively there (approvals
  auto-declined) and persist as conversations you can pick up with `/resume` or
  `--resume <id>`.
- **Proposed sessions.** When the agent notices parallel work you didn't ask for,
  it proposes it with `propose_session` instead of starting it: a card with
  **Start session**, **Do it here**, and **Dismiss**. Nothing runs until you pick.
  A started proposal runs on its own worktree in a git project. In the terminal,
  `/proposals` lists them and `/proposals start <n>` starts one.
- **Side chat.** The titlebar's side chat button opens a panel for quick questions
  about the open chat, answered by a read-only aside that sees the chat so far and
  can read the project but never writes into the chat. It works while a turn is
  still running. Each chat keeps its own side chat across closing the panel,
  switching chats, and restarts; **New side chat** starts it over. Send an exchange
  to the main chat (queued if a turn is running) or continue it in a new chat. In
  the terminal, `/btw <question>` (and `/btw clear`).
- **Scheduled runs.** Ask for something recurring ("every morning at 9, run the
  tests and summarize failures") and the agent stores a schedule with
  `schedule_run`; at each occurrence a fresh background session starts with the
  stored prompt, under the approval policy of the chat that created it (never
  more permissive). Schedules persist across restarts, fire while Houston (the
  desktop app or the TUI) is running, and catch up an occurrence missed while it
  was closed; `list_scheduled_runs` and `cancel_scheduled_run` manage them, and
  creating or cancelling asks like a file edit (and creating always asks once the
  chat has read outside text). In the desktop app, **Settings >
  Scheduled Runs** lists them with their next and last run, pauses and resumes
  them, runs one now, deletes them, and creates one from a form (task, schedule,
  folder, model, approval mode).
- **Adversarial review.** `review_changes` (or `/review`) reviews your uncommitted
  changes for correctness, security, and quality. It runs an independent read-only
  reviewer per dimension (each in its own fresh context, so they don't inherit the
  author's blind spots), then a skeptical verifier that re-checks every candidate
  finding against the real code and drops the false positives, and reports the
  confirmed ones. The agent can self-review after a substantial change before
  telling you it's done. Review the whole diff, a different `base` (e.g. a branch),
  or scope it to specific `paths`; raise `effort` to `high` to verify each finding
  with several independent skeptics (majority-confirmed) for high-stakes changes,
  or pass `model` to run the reviewers and verifiers on a cheaper sibling model.
  Large diffs are split by file across reviewers, so nothing is skipped. The
  review streams its progress live (which reviewer/verifier is running), and the
  tokens its nested reviewers spend roll into the conversation's usage meter, so a
  multi-agent review isn't a silent black box.
- **Custom agents & skills.** Drop a Markdown file in `.houston/agents/` to define
  a specialized subagent (front-matter `description` + a system-prompt body); the
  main agent can dispatch it by name. Agents are read-only by default; mark one
  `write: true` to make it dispatchable via the approval-gated
  `dispatch_writable_agent`. An optional front-matter `tools:` list narrows which
  tools that agent may use (it can only restrict its tier's set, never widen it;
  network requests always stay behind the per-destination approval prompts), and
  `model:` pins the agent to a
  (usually cheaper) sibling model from the current provider. Add a
  `.houston/skills/<name>/SKILL.md` to register a skill: its description is
  surfaced to the agent, which reads the full instructions on demand. Skills in
  the open Agent Skills format are read from `.agents/skills/` too, with their
  `license`, `compatibility`, `metadata`, `allowed-tools` (which only ever narrows
  the tools in use) and `paths:` triggers, and `/<skill-name>` runs one. Agents,
  skills, and custom commands in `~/.houston/` work in every project (a project's
  own wins a name clash). **Settings > Customize** lists them all, creates new
  ones from a template, opens them in your editor, switches them off and on, and
  moves them to the trash, and shows the instruction files Houston loads.
- **Explains itself.** Ask how Houston works (its slash commands, approval modes,
  hooks, MCP servers, skills, sandboxing, and more) and the agent answers from a
  built-in guide instead of guessing. The guide lives in
  [docs/houston-guide.md](houston-guide.md) and ships as a built-in
  `houston-guide` skill, so Houston's self-knowledge stays accurate as features
  change.
- **MCP servers.** Connect Model Context Protocol servers in Settings: a local
  **stdio** process (with optional working directory and encrypted env vars) or a
  remote **HTTP** (streamable) or **SSE** endpoint. Add one by hand, from a small
  built-in catalog of well-known servers (reviewed before it's saved, and saved
  switched off), or by pasting a standard `mcpServers` JSON object. Remote servers authenticate
  with a static bearer-token / custom header, or with **OAuth** for hosted
  services that require a sign-in: Houston discovers the authorization server,
  registers itself as a client, opens the browser to authorize, and stores +
  auto-refreshes the tokens (Settings *Sign in*, or `/mcp login` in the
  terminal). Their tools are offered to the agent namespaced as
  `mcp__<id>__<tool>` and always require approval; servers exposing MCP
  resources or prompt templates get discovery meta-tools, list changes are
  picked up live, and oversized results are capped. When a server asks for input
  mid-call (elicitation), Houston shows it as a small form (an inline prompt in the
  terminal; declined automatically in headless and background runs). Point Houston at the
  filesystem, git, a hosted MCP service, or any other server to extend what the
  agent can do. When a lot of MCP
  tools are connected, Houston **loads their schemas lazily**: above a threshold
  the agent gets a compact catalog plus a `find_tools` meta-tool and pulls in only
  the tool definitions it needs, instead of paying to send every schema on every
  request (which matters when you bring your own metered API key). Less common
  built-in tools (the GitHub tools, scheduled runs, sessions, the localhost preview,
  mockups, notebook editing, `ast_grep`, review, and writable subagents) load on
  demand the same way, with approvals and rules applying exactly as before.
- **Task list.** For multi-step work the agent keeps a `todo_write` scratchpad,
  rendered live as a checklist in the transcript so you can see the plan and
  watch it tick off items. While a turn runs, or items are left, the current list is
  also pinned as a small card above the message box (progress and the item in
  progress; click it for the whole list).
- **Desktop notifications.** Wander off during a long turn: Houston fires a
  native notification when the agent finishes, needs approval, asks a question, or
  opens/merges a pull request while the window isn't focused, and clicking it
  brings the app to the front on that chat. They stay on screen until you click or
  close them (on macOS this is the Persistent style, the default for a new install,
  which you can change in System Settings > Notifications > Houston). PR events also show inline in the transcript: a notice
  banner when `gh_pr_create` opens a PR and when a `gh_pr_view` shows it merged.
  On by default; toggle it in Settings → *General*. An optional, off-by-default
  setting there also plays a short sound when a turn finishes or the agent needs
  your input while the window isn't focused. While you work in Houston, a chat
  that starts waiting for your approval, an answer or a plan review shows a short
  note above the message box with an *Open* button. *Send test notification* there shows
  one right away (on macOS that is when the system asks to allow Houston's
  notifications), and a button opens the system notification settings in case
  they're blocked.
- **Rich transcript.** Replies render as full **Markdown**: headings, lists,
  tables, blockquotes, and syntax-styled code blocks with one-click copy. Tool
  activity collapses into a compact, grouped list (one tidy row per call,
  expandable for output and diffs) instead of a wall of cards.
- **Sandboxed execution (per-platform, honest).** Shell commands run under the host's
  OS sandbox where one exists, confined to the project directory: writes outside the
  project and (by default) network access are blocked. On **macOS** that's **Seatbelt**
  (`sandbox-exec`); on **Linux** it's **bubblewrap** (an unprivileged user namespace),
  when available. **Windows** has no broadly-available equivalent, so shell commands run
  unconfined, and the app says so: the command is reported as not sandboxed and is never
  silently auto-approved (each one asks, even in full auto, until you choose "Allow for
  run" on such a prompt). The
  structured file tools stay confined to the project on every platform. See
  [docs/sandboxing.md](sandboxing.md) for the per-platform model and why
  AppContainer / Windows Sandbox aren't a fit for confining arbitrary build commands.
- **Background processes.** `run_shell` can start long-running commands (dev
  servers, watchers) in the background and return immediately; the agent polls
  them with `read_shell_output` and stops them with `kill_shell`. They're killed
  when the app quits. If Houston exits without that cleanup (a crash or a force-quit),
  the next launch stops the ones it left running (macOS and Linux).
- **Persistent shell session.** Foreground `run_shell` commands share a session
  within a turn: `cd` and exported environment variables carry over to later
  commands (e.g. `cd build` then `make`, or activate a virtualenv once and reuse
  it), so the agent gets "same terminal" behavior.
- **Headless mode.** Run one prompt without the GUI and stream the result to
  stdout: `Houston -p "<prompt>"` (read-only by default; add `--full-auto` to let
  it edit/run, `--json` for machine-readable events and a final summary line).
  Per-run effort, turn and cost budgets, a verification command, tool scoping, a
  JSON Schema for the final answer, multi-turn input over stdin, a versioned event
  schema, and distinct exit codes make it drivable from scripts, CI, and benchmark
  harnesses.
  See [Headless / scripting](headless.md#headless--scripting).
- **Interactive terminal.** A stay-resident REPL in your terminal: `Houston -i`.
  Conversation streams live, tool approvals and questions are answered inline, and
  slash commands (`/model`, `/approval`, `/clear`, …) switch settings mid-session.
  See [Interactive terminal](cli.md#interactive-terminal).
- **Standalone CLI.** The same `-p` and `-i` clients as a single-file Node script:
  no desktop app, no Chromium, no display server, so a much lighter footprint than
  the desktop app. Runs on headless Linux servers and small VPSes; API
  keys come from environment variables. See [Standalone CLI](cli.md#standalone-cli-no-desktop-app).
- **GitHub Action.** Answer `@houston` mentions, review pull requests, and fix failed CI
  runs in GitHub Actions, on your runners with your key. See [GitHub Action](github-action.md#github-action).
- **Use it from your editor.** `houston --acp` speaks the Agent Client Protocol, so
  any ACP-capable editor can run Houston as its agent, with the same sandbox,
  approvals, and permission rules. See [Editor integration](acp.md#editor-integration-acp).
- **Approval flow.** Choose how much autonomy to grant: *plan mode* (read-only:
  the agent researches and proposes a plan, with writes and shell commands
  blocked), *ask every time*, *auto-approve edits*, or *full auto*. On each tool
  call you can allow once, deny, *allow for this chat* (auto-approves that kind of
  tool for the rest of the chat, until Houston quits), or *always allow* / *always deny*, which
  saves a permission rule so the choice sticks across future runs (the app names the
  saved rule, with Undo). In the app, `Y`, `A` and `N` answer a waiting approval. File edits show
  an inline red/green **diff** so you can review exactly what changes before
  approving.
- **Project guardrails.** A repo can ship a `.houston/settings.json` with its own
  *deny* / *ask* permission rules (checked before your global ones), e.g. always
  ask before touching `infra/**`. Guardrails always apply and can only *tighten*,
  so cloning an untrusted repo can't auto-approve actions or run commands.
- **Trusted folders.** The same project file may also define `allow` rules, hooks,
  and MCP servers. Because those elevate (auto-approve matching actions, run
  processes as you), Houston ignores them until you explicitly trust the folder:
  the desktop app shows a consent banner (Trust / Not now / Never), the terminal
  asks at session start, and headless runs just note what's being ignored. The
  decision is bound to a fingerprint of the elevating config, so if the project
  later changes it (a pull adds a hook, say), trust drops and Houston asks again.
  Review or reverse decisions any time: Settings > Permissions > Trusted folders
  (with a Forget button per folder), or `/trust` in the terminal (`/trust forget`
  clears the decision and asks again immediately).
  Trusted `allow` rules sit below your own rules, project hooks run after yours,
  and project MCP servers get a `proj-` namespace prefix.
- **Managed policy (admin-locked).** On a managed device an administrator can ship a
  machine-wide `managed-settings.json` (macOS `/Library/Application Support/Houston/`,
  Windows `%PROGRAMDATA%\Houston\`, Linux `/etc/houston/`) with *deny* / *ask*
  permission rules that outrank both project guardrails and every user's own rules.
  Like a project file it can only *tighten*, so a policy can enforce (for example)
  denying every `run_shell` that matches `*rm -rf*` for everyone on the machine,
  never auto-approve anything. It lives in a root-owned location a normal user cannot
  edit, and Houston reads that fixed path with no override, so the lock holds.
  Distribute it however you manage devices (MDM, a provisioning script, config
  management). A blocked call tells the user the reason was their organization's
  policy.
- **Permission rules.** Beyond the coarse policy, add fine-grained
  *allow* / *deny* / *ask* rules in Settings, matched on the tool and a glob over
  its target (e.g. allow `run_shell` matching `git *`, deny anything matching
  `*rm -rf*`, always ask before `write_file` under `src/secret/**`). Rules are
  checked before the policy; first match wins. An *exact* rule matches only its
  one target (no wildcards, no folder contents); *always allow* on a file, URL,
  or search saves one, as it does for a shell command holding `*` that it can't
  shorten to a prefix like `npm install`.
- **Hooks.** Run your own shell commands at set points in the agent loop (Settings →
  *Hooks*): a *PreToolUse* hook can block a call by exiting non-zero (or approve or
  rewrite it with a JSON reply), and a *PostToolUse* hook's output is fed back to the
  agent, e.g. auto-format after every edit, or run tests after a write.
  *UserPromptSubmit*, *SessionStart*, *Stop* (keep the agent going until a check
  passes), and *PreCompact* hooks cover the rest of the turn, and observe-only
  *Notification* (the agent is waiting for you) and *SessionEnd* hooks let you react to
  them, and *SubagentStart*, *SubagentStop*, and *PostCompact* hooks can add context
  around a subagent or a compaction; see the [guide](houston-guide.md#hooks). Hooks run sandboxed to the project
  with 60 seconds each unless a hook sets its own `timeout`. The call's context is in
  `$HOUSTON_TOOL_NAME` / `$HOUSTON_TOOL_INPUT` (or, for an input over 16 KB, a temp file
  named by `$HOUSTON_TOOL_INPUT_FILE`), and as one JSON object on stdin.
- **Plugins.** Drop a JS file in `.houston/plugins/` to register *observational*
  lifecycle hooks, `houston.on('onToolStart' | 'onToolResult' | 'onUserMessage',
  fn)`, for logging, metrics, or notifications. Plugins are executable code, so they
  load only after you set `"projectPlugins": true` in settings.json and trust the
  folder for its current plugin files (a plugin added or edited later asks again).
  A plugin is ordinary code that runs with your permissions and network (its
  separate context only guards against accidents), hooks can't block or alter a call, and a
  throwing or slow plugin is caught and ignored. To *block* a tool, use a
  *PreToolUse* shell hook instead.
- **Format on save (optional).** Turn on *Format on save* (Settings → *Tools*)
  and Houston runs the matching formatter on each file the agent writes:
  Prettier for JS/TS/JSON/CSS/Markdown, `gofmt`, `rustfmt`, and `ruff`/`black` for
  Python. The formatters are **optional, not bundled**: install the ones you want on
  your `PATH` and Houston uses them when present (it silently skips a file when its
  formatter is missing). Settings → *Tools* → *Optional integrations*
  shows which it detects, with an **Install** button for each missing one that
  opens the terminal with the install command typed in for you to run. Runs in the same sandbox as `run_shell` (no network); off by
  default.
- **Code intelligence from language servers (optional).** When a language server is
  installed (`typescript-language-server` or `vtsls`, `pyright`/`basedpyright`,
  `gopls`, `rust-analyzer`, `clangd`, or one you add in settings), the agent's edits
  are checked as they land: the tool result lists the errors the edit introduced,
  compared with what the file had before, so the agent fixes them in the same turn.
  Servers are **optional, not bundled**; a project's own `node_modules/.bin` copy is
  preferred. They start on demand, are reused across turns, stop when idle, and run in
  the same sandbox as `run_shell` (no network). Settings → *Tools* shows
  which are detected and lets you turn them off. With a server for the project's
  language, the agent also gets `lsp_definition`, `lsp_references`, `lsp_hover`,
  `lsp_document_symbols`, `lsp_workspace_symbols`, and `lsp_rename` (a semantic rename
  applied as one approved, revertible patch).
- **Undo / redo a turn's file changes.** Houston snapshots each file before and
  after the agent writes it, so when a turn edits files a **Revert** button appears:
  one click restores everything that turn changed (and deletes files it created).
  Changed your mind? **Redo** puts the changes back.
- **Rewind to any earlier message.** Hover one of your messages and pick **Rewind**
  to go back to just before it: the conversation only, the code only, or both. The
  confirmation says how many messages and files it affects, files you changed since
  the agent wrote them are left alone, and **Undo rewind** reverses it until you send
  again. **Edit and resend** rewinds to a message and sends your edited version in
  its place, and **Retry** on the last reply sends your last message again for a new
  reply. Right-clicking a message offers the same actions plus copy. Esc Esc in an empty composer (or `/rewind`, also in the terminal app)
  picks the message from a list. Shell commands' side effects aren't snapshotted, so
  a rewind can't undo them.
- **Status bar.** A slim bar along the bottom shows what the agent is doing right
  now (Ready, Responding…, running a tool, or waiting for your approval, answer, or
  plan review), how long the turn has run with its output tokens so far, the git
  branch the chat's folder has checked out, the approval mode, and the active model.
  A tool call that runs longer than a second shows its own time.
- **Turn receipts.** A reply that ran checks or changed files ends with a
  **Recorded by Houston** line built from what actually executed, not from what the
  agent says: tests (with pass/fail counts for common runners), builds, installs,
  browser checks, background servers, subagent work, the verify command, and files
  changed. It flags a todo item marked done with nothing run behind it (or only a run
  from before the last change), a test command whose rerun ran fewer tests or skipped
  more than before, and tracks an
  accepted plan's progress across turns. It never goes to the model and costs no
  extra calls.
- **Keyboard shortcuts.** A ⌘K command palette, ⌘N new chat (⇧⌘N in another
  folder, also in the File menu with recent folders), ⌘1–9 / ⌃Tab to switch
  chats, Shift+Tab to cycle approval mode, ⌘F find-in-conversation, ⌘⇧M to switch
  model, ⌃` to toggle the terminal, ⌘, for Settings, ↑/↓ to recall earlier prompts,
  Esc Esc to rewind to an earlier message, and Esc to stop a running turn (Ctrl replaces ⌘
  on Windows and Linux). Press ⌘/ (or ?) for the full list; rebind any of them
  under Settings → Keyboard.
- **Accessible.** The Settings dialog is a proper focus-trapped `dialog` (focus
  moves in on open and restores on close, Tab stays inside, Esc closes), and all
  animations honor the OS *reduce motion* setting.
- **Light & dark themes.** Pick *System*, *Dark*, or *Light* in Settings →
  *Appearance*; *System* follows your OS appearance and switches live. The same
  page sets the chat text size (small, default, large), a compact density, a code
  theme (default, high contrast, muted) for code blocks and diffs, and an accent
  color (blue, violet, green, orange, pink). The terminal client picks its light
  palette on a light terminal until you choose one with `/theme`.
- **How much detail the transcript shows.** Tool rows start collapsed to one line;
  the **Expand tools** button at a chat's bottom right opens them all (and collapses them
  again). Settings → *Appearance* can open tool output by default and keep the
  model's reasoning in view.
- **Resilient streaming.** Transient provider failures (rate limits, overloads,
  dropped connections) are retried with exponential backoff, shown inline as a
  "retrying…" notice, so a blip mid-run no longer throws the whole turn away. A
  reply that drops partway through is discarded and started over, never shown
  twice. If a turn still fails, a bar says why in plain words (a rejected key, a
  rate limit, the provider down, no network, a missing model, a conversation too
  long for the model) with the next step: **Retry** re-runs it without you
  re-typing, or open the provider settings, run the doctor, or switch model. The
  provider's own message stays one click away.
- **Secure key storage.** API keys are encrypted with the OS credential store
  through Electron `safeStorage` (the Keychain on macOS, DPAPI on Windows, a desktop
  keyring such as GNOME Keyring or KWallet on Linux) and never leave the main process
  or touch the renderer. Settings warns when Linux has no keyring and encryption
  would fall back to a weak built-in key.
- **Persistent conversations**, scoped per project folder. Export any chat to a
  JSON file and import it back (or onto another machine) from the sidebar, or
  export it as a self-contained HTML file for sharing and reading offline. HTML
  exports import back the same way; one from an older version brings back only
  the chat text.
  **Search** the sidebar to find a past chat by its title or anything said in it.
  **Fork** a chat from its ⋯ menu to branch off a copy and explore a different
  direction without disturbing the original, or **Fork from here** on one message to
  branch off at that point.
- **Suggested next message (opt-in).** With it turned on in Settings → *Agent*, the
  chat's model suggests one short follow-up after each turn, shown faintly in the
  empty message box; Tab uses it. It costs a small extra request per turn.
- **Auto-named chats.** A new chat shows the first message as a placeholder, then,
  as soon as the first turn starts, the conversation's own model writes a short,
  specific title to replace it, usually within seconds (the new title appears in the
  sidebar live). If that misses, it tries once more when the turn finishes. Renaming
  a chat yourself always wins; auto-titling never overwrites a title you set.
- **Organize the sidebar.** Pin important chats to a "Pinned" section, and file
  the rest into your own named, collapsible groups via each chat's ⋯ menu. Pins
  and groups persist across restarts. The filter menu can also split the rest by
  project folder or by date (Today, Yesterday, This week, Older). **Resize** the sidebar by dragging its right
  edge (double-click to reset), or **collapse** it to a thin rail with the ⌘B
  shortcut or the « toggle; the chosen width and collapsed state are remembered.
- **Several windows.** File → *New Window*, or *Open in New Window* in a chat's ⋯
  menu, puts a chat in a window of its own. Every window shares the sidebar, and runs,
  approvals, notifications and the app badge keep working whichever window shows the
  chat.
- **Long sessions stay in budget.** When a conversation grows too large, Houston
  first trims tool output the agent has moved past, then summarizes the older turns
  so it never overflows the model's context window. The threshold is sized from the
  selected model's context window, and the summary is saved with the conversation.
  The full transcript stays on screen: only what's sent to the model is compacted.
  Set a fixed threshold or disable it in Settings → *Agent Behavior* → *Context
  window*.
- **Multiple folders.** Beyond the project folder, add extra directories in
  Settings → *Workspace* → *Additional folders* that the agent may read and write; they're
  added to the file tools' allowed roots and the shell sandbox so it can work
  across more than one repo at once.
- **Git-aware.** If the project is a git repo, Houston folds the current branch
  and a short working-tree status into the agent's context each turn, so it knows
  what branch it's on and what's already modified without having to run git first.
- **Changes view.** The **Changes** button in the title bar (and `/changes`) opens a
  **Changes** tab in the right-hand side panel, beside Preview and Background tasks,
  so the chat stays in view. It has three scopes: **This turn** (what the chat's latest
  turn changed), **This chat** (everything the chat changed across its turns, from the
  snapshots Houston takes before each write), and **Working tree** (every uncommitted
  change, tracked and untracked, from git). Diffs are syntax-coloured, show their real
  line numbers, and can be shown side by side. Each file can be opened in its default
  app or reverted, and each change inside an edited file can be reverted on its own;
  every revert asks first and is refused if the file changed since the list was read.
  Click a line to leave a comment on it; **Send N comments to the agent** sends them all
  as one message naming each file, line and the code it is on.
  Git runs hardened (no repository hooks or filters) with argument lists only. A
  **Create PR** action hands off to the agent: it commits, pushes, and opens the pull
  request through the same `gh_pr_*` tools and approval gate. It
  opens an independent PR against the default branch, or, when the current branch
  already has an open PR, stacks the new one on top (based on that PR's branch) so
  its diff shows only the new changes. Whenever the working tree has changes, the
  same **Create PR** action (and a clickable `N changed files +/−` summary that
  opens the panel) also sits at the top of the composer, so it's one click away
  without opening the panel first. The button adapts to the repository: **Publish
  to GitHub** when there is no remote yet, **Push first commit** when nothing is
  committed, and **Commit & push** for a remote that isn't on GitHub.
  The Changes panel also commits and pushes without an agent turn: a message box with
  **Suggest message** (written by the chat's model), **Commit** (stages every change;
  repository hooks don't run) and **Push** / **Publish branch**. When the branch has a
  GitHub pull request, a chip above the message box shows its number, state and CI
  checks (needs `gh` installed and signed in).
- **Start a chat in its own worktree.** Every new chat in a git repo defaults to
  running in a fresh, isolated worktree on its own branch, so the agent's edits
  never touch your current checkout. Right after the folder picker in the control
  bar you choose the base branch to fork from and name the new branch (or untick
  *New worktree* to work in the repo directly); picking a subdirectory of a repo
  keeps the chat scoped to that folder instead (the toggle defaults off there).
  The worktree is created on your
  first message, under `.houston/worktrees/` and kept out of the parent repo's
  `git status` via `.git/info/exclude`. Deleting the chat offers to remove the
  worktree too (uncommitted or unmerged work is always kept).
- **GitHub repos, PRs, issues & CI (first-class).** The [`gh` CLI](https://cli.github.com)
  is an **optional, not-bundled** integration: without it these tools simply aren't
  offered and everything else works. When it's installed and authenticated
  (`gh auth login`), Houston gets dedicated tools for the whole GitHub loop:
  - **Pull requests:** `gh_pr_create`, `gh_pr_list`, `gh_pr_view` (with diff),
    `gh_pr_comment`, `gh_pr_review` (approve, request changes, or comment),
    `gh_pr_checkout`, `gh_pr_checks` (CI status rollup), `gh_pr_merge`, and
    `gh_pr_set_state` (close, reopen, mark ready for review, or convert to draft).
  - **Issues:** `gh_issue_list`, `gh_issue_view` (with comments),
    `gh_issue_create`, `gh_issue_comment`, and `gh_issue_set_state` (close as
    completed, not planned, or a duplicate, or reopen).
  - **CI runs:** `gh_run_list` and `gh_run_view` (set `log_failed` to read just
    the failed steps' logs, the quickest way to diagnose a red build).
  - **Repositories:** `gh_repo_create` (private by default, made from the
    current project directory and pushed).

  It drives your local `gh`, so no token is stored
  in the app and `gh` owns the credentials. Reads (listing and viewing PRs, issues,
  checks, and CI runs) run without asking in full auto; calls that post or update
  something share one approval per repository, and merging, closing, checking out,
  and creating a repository each ask on their own. The mutating ones (PR/issue
  create, comment, and state changes, PR review, merge, and checkout, repo create)
  are refused in plan mode. Because these tools run `gh` *outside* the shell sandbox, they reach
  the network on approval, unlike a raw `gh` in `run_shell`, which the sandbox keeps
  offline until the run is granted shell network. Houston tells the agent in its
  system prompt when `gh` is available, so it reaches for these instead of raw
  shell `gh`. Settings → *Tools* → *Optional integrations* shows whether
  `gh` is detected and signed in, with a one-line hint on how to enable it.
- **PR sweeps.** For batch pull-request work the agent keeps a `pr_sweep` board
  (the same scratchpad idea as the task list, specialized per PR), rendered live in
  the transcript with each item's status, branch, and PR link. Two modes:
  **author** (turn a list of tasks into PRs: branch → change → push → open) and
  **process** (work a batch of existing open PRs: check out → review/fix →
  update). It tracks the plan; the real work happens through the `gh_pr_*`,
  worktree, and file tools. Like the task list, the board lives in the
  conversation: it's recorded as tool use in the message log, so it persists with
  the chat and needs no separate store.
- **Project-aware.** Houston loads a small rules hierarchy into the system prompt:
  your global `~/.houston/AGENTS.md` first, then the project's own `AGENTS.md` /
  `CLAUDE.md` at its root, then any `AGENTS.md` / `CLAUDE.md` found in
  subdirectories (so per-package conventions in a monorepo are picked up
  automatically, shallowest first), so the agent follows your conventions,
  build/test commands, and house rules without you re-explaining them each time.
  Any rules file can also pull in others with `@path` imports (relative, `~/…`, or
  absolute), to split or share common rules across files. To reuse an existing
  global rules file such as `~/.claude/CLAUDE.md`, add `@~/.claude/CLAUDE.md` to
  `~/.houston/AGENTS.md`; Houston offers to do this once when it finds one.
- **Import from other tools.** Settings > Import lists the instruction files, MCP
  servers, skills, and custom commands other coding tools keep in your home folder
  and the open project (for example a `.mcp.json` or `.claude/commands` in the
  project), and copies the ones you pick into Houston's own locations. Originals
  are never changed, nothing Houston already has is overwritten, and imported MCP
  servers start switched off. Houston offers this once when it first finds any.
- **Token usage & cost at a glance.** The control bar above the composer shows how
  full the context is (a small bar and "used/maximum") and the chat's **estimated
  USD cost** (for models with known pricing: Claude/GPT/Gemini; local models show
  their output tokens instead), so you can see how big and how expensive a
  conversation is getting. Click it for a per-model breakdown (subagents and reviews
  often run on a cheaper model) with the prompt-cache split. In the transcript, each
  message shows when it was sent, and each turn's last reply names the model that
  answered and that turn's tokens and cost. The model, project folder, approval policy and
  reasoning controls live there too, down by the composer, where you're typing.
- **Usage across chats.** `/usage` opens spend and tokens per day (last 30 days)
  and per project, summed from the chats saved on your computer (nothing leaves
  it), with the per-turn cost reminder beside them. When a provider rate-limits a
  request, the retry notice says so, how long Houston waits, and the remaining
  quota the provider reported.
