# Houston: product guide

This is Houston's own reference for how Houston works. When the user asks how to
do something *in Houston itself* (its slash commands, skills, subagents, hooks,
plugins, MCP servers, approval modes, permission rules, plan mode, sandboxing,
GitHub tools, settings, or keyboard shortcuts), answer from this guide rather
than describing a generic assistant. Relay the relevant part concisely and point
at the exact setting or file. If a detail is not covered here, say so instead of
guessing, and offer to look it up in the project.

## What Houston is

Houston is a coding agent that runs on your own machine and works inside a single
project folder.

- **Your models.** You bring the model connection: your own API keys, or a model
  running locally.
- **Real tools.** It reads and edits files, runs shell commands, searches code and
  the web, and works with GitHub.
- **You decide what runs.** A permission system sets how much happens without
  asking you first.
- **Desktop or terminal.** It ships as a desktop app and as terminal clients.

## Clients (where Houston runs)

Houston runs in six places. All of them share one agent core, so tools,
permissions, and skills behave the same everywhere.

| Client | Start it with | Good for |
| --- | --- | --- |
| Desktop app | the app | everyday work, with diffs, previews, and panels |
| Interactive terminal | `houston -i` | a chat that lives in your terminal |
| Headless | `houston -p "<prompt>"` | scripts and CI |
| Standalone CLI | `houston` (Node script) | headless Linux servers |
| GitHub Action | `houston-code/houston/action` | answering mentions, reviews, fixing CI |
| Editor integration | `houston --acp` | editors that support ACP agents |

**Desktop-only surfaces.** The sidebar, the Preview panel, the integrated terminal
and Files panel, rendered diagrams, and the tools that need a browser engine
(`view_localhost`, `browser_session`, and `render_mockup`). Spawned sessions run in every client, but
only the desktop app lists them in a sidebar.

### Desktop app

The full GUI:

- a chat sidebar and diffs
- a right-hand dock with a **Background tasks** list of background commands (stop
  them, read their output, see which port each one holds), the live **Preview** (it
  opens by itself, once per chat, when the agent starts a dev server and its address
  shows up; turn that off in Settings > Tools > Preview), the **Changes** in the
  project, its **Files**, and a waiting **Plan review**. It opens on the tab you used last.
  A plan opens it on its review and puts it back as it was once you answer.
  **View > Reset Layout** (or "Reset layout" in the command palette) closes it and the
  terminal and side chat, and puts every panel back to its first-launch size
- Settings

**Chat status.** Each chat in the sidebar has a status dot:

| Dot | Means |
| --- | --- |
| amber | it's waiting on you (an approval, a question, a plan to review) |
| grey pulse | it's working |
| red | its last run failed |
| blue | it has a reply you haven't seen |

- **Read and unread.** A chat's ⋯ menu (or ⌥U / Alt+U) marks it unread or read. The
  filter menu marks every chat read, or sorts the ones that want attention first.
- **Grouping by folder or date.** Under **Group chats by** in the filter menu, choose
  **Project folder** (a worktree chat goes under its repository) or **Date** (Today,
  Yesterday, This week, Older) to split the chats outside your own groups into
  sections. Pinned chats and your groups stay as they are, and each section collapses
  on its own. **Your groups only** (the default) turns it off. The choice is remembered.
- **Labels.** A chat can carry any number of labels, on top of the one group it's in.
  Tick them under **Labels** in its ⋯ menu, or make a new one there; the first two show
  beside the title. The tag button on a section's header (Pinned, a group, Ungrouped, or
  an automatic section) filters that section to the chats carrying any of the labels you
  tick, and the count reads "2 of 5" while it's on. Each section keeps its own filter,
  and it's remembered. A spawned chat that matches keeps the chat that started it on
  screen. **Manage labels** in the filter menu renames, recolors, and deletes them;
  deleting a label takes it off every chat. Dragging into a filtered section moves the
  chat in but doesn't reorder it, and search ignores label filters.
- **Right-click menus.** Right-click a chat in the sidebar for the same actions as its
  ⋯ menu. Right-click a message to copy it (or just the text you selected) and for that
  message's own actions: rewind or edit one of yours, or mark unread from a reply.
- **Picking up where you left off.** A reply's hover actions include **Mark unread from
  here**, and reopening an unread chat lands on a "New" divider above the first reply
  you haven't seen.
- **When, and what it cost.** Each message shows when it was sent ("5m ago"; hover for
  the full date and time). Under a turn's last reply, a quiet line names the model that
  answered and what the turn spent: tokens in and out, and the cost when the model's
  price is known. Messages saved by older versions show none of this.
- **Suggested next message.** Off by default. Turn on **Suggest a next message when a
  turn ends** (Settings, Agent) and, after each turn, the chat's own model writes one
  short follow-up, shown faintly in the empty message box. `Tab` puts it in the box to
  send or change. Each suggestion is a small extra request to the model (the same kind
  as the one that names a chat), billed like any other. The terminal (`houston -i`)
  shows it the same way, dim in the empty prompt with `Tab` to take it, under the same
  setting.
- **Message box.** `Ctrl+R` searches the messages you sent before, from every folder
  (type to filter,
  `Ctrl+R` or the arrows for an older match, `Enter` to put it in the box). A very large
  paste (40 lines or more, or about 4,000 characters) folds into a **Pasted text** chip
  that is sent as pasted; **Expand** puts it back in the box. Dropping a file attaches
  it like **+ Attach files**: a text file's contents go in the message, and a binary
  file such as a PDF by name only.
- **Why a turn stopped, after a reload.** When a turn ends without finishing (an
  error, your Stop, the step limit, the model's output limit, or a stall), the notice
  that said so is saved with the chat, so reopening it shows the same notice in place.
  The terminal (`/resume`, `--continue`, `--resume <id>`) and editors that load a
  session say it too.
- **Back where you were after a restart.** Houston reopens the chat that was open when
  you quit. If that chat was deleted, or its folder or worktree is gone, it opens a new
  chat in your last folder instead.
- **Seeing what's waiting at a glance.** A collapsed group's header, the collapsed
  sidebar, and the app icon count what's waiting (the Dock badge on macOS, a dot on the
  Windows taskbar button; turn it off under Settings, Notifications). A "N need you"
  pill in the title bar opens the next chat waiting on you, and clicking a desktop
  notification opens the chat it's about.

**More than one window.** **File > New Window** opens another window on a new chat, and
a chat's ⋯ menu has **Open in New Window**. Each window shows its own chat, and the
sidebar lists every chat in all of them.

- If another window already shows that chat, it comes to the front instead of a second
  copy opening.
- A run keeps going, and stays live, in any window showing its chat. Approvals and
  questions can be answered there, even after the window that started the run closes.
- Notifications and the app icon badge cover every window. Clicking a notification
  opens the window showing that chat.
- A settings change made in one window (the approval mode new chats start in, the
  model, the theme) applies in every window, and so does a chat created, renamed,
  pinned, archived or deleted in one: every sidebar shows it.
- Only the first window remembers its size and position for the next launch. Others
  open slightly offset from the window you're in.
- On Windows and Linux, closing the last window quits Houston, and Houston asks first if
  work is still running. Closing any other window quits nothing.

**Links.** The desktop app opens `houston://` links from a browser, another app, or
the terminal. Only three kinds do anything:

| Link | Opens |
| --- | --- |
| `houston://open?path=/path/to/folder` | a new chat in that folder |
| `houston://chat/<chat id>` | that chat (the window already showing it comes to the front) |
| `houston://settings/<page>` | Settings at that page (`models`, `tools`, `permissions`, …); `houston://settings` alone opens the first page |

- A link never runs a command, sends a message, or changes a setting.
- Opening a folder Houston hasn't opened before (not a recent folder, and no chat in
  it) asks first. Network and device paths (a Windows share such as `\\host\share`
  in any spelling, including `/\host\share` and `\\?\UNC\...`) are refused before
  Houston looks at them.
- From a terminal, `houston open [dir]` (the standalone CLI) opens a folder, the current
  one by default, in the desktop app, and `houston open --chat <id>` opens a saved chat
  there. Inside `houston -i`, `/open-in-app` hands the chat you're in to the app.
- Only one copy of the desktop app runs per profile. Launching it again brings the open
  window forward and passes it the link.

### Interactive terminal

`houston -i` keeps a chat open in your terminal.

- The conversation streams live, and you answer approvals and questions inline.
- **Links in replies.** Web links and files in the folder a reply names (in a link,
  in backticks, or as a path like `src/app.ts:12`) are clickable in terminals that
  support hyperlinks (Cmd- or Ctrl-click in most); a labelled link still shows its
  target beside it. A script, app or other file a click could run is never linked.
  Links are off when color is off (no TTY, `NO_COLOR`) and in
  screen-reader mode. Tables narrow their widest columns to fit the terminal, wrapping
  long cells, and a long code line wraps under the block's edge.
- **What a run shows.** Tool calls read the way the desktop's rows do: a burst of file
  reads prints as one line ("Read 3 files  a.ts, b.ts, c.ts"), directory listings get
  no line (`/verbose` shows every call), a tool that returned images says how many, and
  a finished review ends with its severity tally ("2 high · 1 low"). A turn stopped
  from somewhere other than your keyboard (a hook, another client) says "Stopped.". The
  line that ends each turn names the model or models it ran on, then its tokens and
  cost.
- Slash commands switch settings mid-session.
- `--continue` reopens this folder's most recent chat at launch; `--resume <id>`
  reopens a specific one, wherever it was saved: a chat from another folder opens in
  that folder (when it still exists), and a worktree chat in its worktree.
- `--screen-reader` starts in screen-reader mode: plain lines, no redraws, and
  numbered choices. See "Screen-reader mode".
- **First run.** With no model ready, it lists the providers that take a key, then
  the hosts that need none: Ollama and LM Studio on their usual ports, and any
  endpoint added with `houston providers add`. It asks each host for its models
  first, so the list says which are running; picking a running one starts on it
  and remembers it. For an added endpoint that lists no models, you can type a
  model id instead. `/login` shows the same list later.
- **Managing providers.** The terminal does what Settings, Providers & models does:
  - `/login edit <provider>` changes a provider's base URL, region, project, Azure
    endpoint and API version, or Foundry resource, with today's value as the Enter
    answer (`-` clears an optional one), then its custom headers. A header value is
    read hidden, kept in the same encrypted store the desktop app uses, and never
    shown. The standalone CLI can't store header values; it names the
    `cli-headers.json` scope to put them under instead.
  - `/login remove <provider>` removes a provider you added (asks first, then offers
    to forget its key). Built-in providers stay; the one this chat runs on is refused
    until you switch with `/model`.
  - `/login forget-key <provider>` forgets a stored API key, and says when an
    environment variable still supplies one.
  - `/model refresh [provider]` asks a provider for its models (by default this
    chat's) and adopts the list, keeping labels you set, as Fetch models does. It
    says which models are new and which are no longer listed; an empty answer
    leaves the list alone.
- **A typo is an error.** An unknown flag, a flag missing its value, or a stray word
  (`houston "fix the bug"`) stops with a message and the usage, instead of opening
  an empty session. To run a prompt once, use `-p`. `houston --help` lists every flag.

See "The terminal composer" for how to type, paste, and edit a message.

#### Session flags (interactive and `-p`)

These shape the whole session, interactive or one-shot, and never change your saved
settings. A bad value, a file that can't be read, or a folder that isn't there exits
with code 2 before anything runs.

| Flag | Effect |
| --- | --- |
| `-C, --cwd <dir>` | the project folder to work in (default: the current directory) |
| `--effort <off\|low\|medium\|high\|xhigh>` | the chat's starting reasoning effort (interactive: `/reasoning` still changes it) |
| `--allowed-tools <list>` / `--disallowed-tools <list>` | restrict the session's tools (see "Automation flags") |
| `--append-system-prompt <text\|@file>` | adds instructions in their own marked section of the system prompt |
| `--mcp-config <file>` | adds MCP servers for this session only |
| `--add-dir <dir>` | another folder the agent may read and edit this session; repeat it for more, or add one later with `/add-dir` (see "Working across repos") |
| `-n, --name <title>` | the chat's title, set at the start (a resumed chat is renamed); it is never replaced by a generated one |

An interactive session prints which of these are in effect when it starts. The
sessions the agent spawns in the background don't inherit them.

#### Starting in a worktree (`-w`)

`houston -w [name]` (or `--worktree`) starts the session in a fresh git worktree on
a new branch from the folder's current HEAD, so its edits stay off your checkout.

- It is the same kind of worktree the desktop app's worktree chats use: it lives in
  `<repo>/.houston/worktrees/<name>`, and the branch is the name you give or a
  generated one like `swift-otter-78dj6e`. The chat records it, so the desktop app
  shows its branch and offers to clean it up as it does for its own.
- The session runs in the worktree: the status line shows its folder and branch.
- Outside a git repository, with a branch name that already exists, or in a
  repository with no commits yet, it stops with a message and exit code 2. It can't
  be combined with `--continue` or `--resume`.
- **Leaving an interactive session.** A worktree with no changes and no commits of
  its own is removed with its branch. One with work in it is kept unless you answer
  `r` to "Keep it or remove it?". Removing uncommitted changes needs a second,
  typed `remove`; commits stay on their branch. A worktree with commits on no branch
  (made on a detached HEAD) is kept even then, so they are never lost. A kept worktree
  prints the command that comes back to it: `houston --resume <id> -C <path>`.
- **One-shot (`-p`).** The worktree is always kept. Its path goes to stderr, and the
  `--json` init line carries it as `worktree`.
- `--resume <id>` of a chat that ran in a worktree opens it in that worktree.
- A signal (Ctrl-C from outside, a closed terminal, `kill`) never removes it.

### Headless

`houston -p "<prompt>"` runs one prompt, writes the result to stdout, and exits.
Each model round's text is written once that round has finished.

- **Read-only by default.** Add `--full-auto` to let it edit files and run commands.
- **Machine-readable output.** Add `--json` for one JSON line per event.

**Nobody is there to answer**, so a headless run handles prompts itself:

- **Approvals.** `--on-approval <allow|deny|fail>` decides what a gated tool call
  gets. The default is `deny` (`allow` under `--full-auto`). `fail` also exits
  non-zero, so a script can tell the run hit a permission wall.
- **Questions.** The agent isn't offered `ask_user`. It is told no user is
  available, makes the call itself, and states its assumptions in the final answer.
- **Early stops.** A reply that ends on a step the agent announced but did not do
  ("Next I'll add the tests"), or on a question for the user, would end the run with
  the work undone, so the agent is sent back to keep working, at most twice per prompt.
- **Shell network.** Under `--full-auto`, shell commands reach the network through the
  egress allowlist from the start. Under ask or auto-edit, approving a shell command
  with `--on-approval allow` is an "Allow once", so the command runs without network.
  Pass `--allow-shell-network` to let shell commands reach the network for the run
  under any policy (see "Shell sandbox and network").
- **No sandbox.** Where the OS sandbox can't confine shell commands (Windows, or Linux
  where bubblewrap is missing or blocked), a headless run refuses them, `--full-auto`
  included. `--allow-unconfined-shell` lets them run unconfined, after a warning (see
  "Shell sandbox and network").

#### Prompt from stdin

- `-p -` reads the prompt from stdin.
- So does `-p` with no value when input is piped in: `cat task.md | houston -p --json`.
- The standalone CLI also reads a piped prompt with no `-p` at all.

#### Per-run settings

These apply to one run and never change your saved settings. A bad value exits
with code 2 before anything runs.

| Flag | Effect |
| --- | --- |
| `--effort <off\|low\|medium\|high\|xhigh>` | reasoning effort |
| `--max-turns <n>` | caps the model steps (a hard cap that never auto-extends) |
| `--max-cost <usd>` | a hard cost limit: once the run's estimated cost reaches this, the agent gets one last step without tools to summarize, then the run stops (`limitReason` `max-cost`, exit 3). It is told to wrap up at 80% of the limit. The step that crosses the limit still finishes, so a run can end slightly above it |
| `--verify <command>` | runs this command when the agent stops after editing files, and sends a failure back for a bounded fix-up pass (needs a policy that can edit, such as `--full-auto`) |
| `--no-memory` | runs without the memories saved in earlier sessions (a headless run reads memories but never saves them) |

#### Resuming a chat

`--continue` (this folder's most recent chat) or `--resume <id>` runs on that chat's
own model and reasoning effort, unless `--provider`, `--model`, or `--effort` says
otherwise.

The approval mode always comes from the flags (read-only unless `--full-auto`),
never from the chat. A chat you use in full auto can't loosen an unattended run.

#### Automation flags

These work in an interactive session too (see "Session flags").

- **`--allowed-tools <list>` / `--disallowed-tools <list>`** restrict the run's
  tools. Each entry is a tool name (`read_file`), a name ending in `*`
  (`mcp__github__*`), or a name with a permission-rule pattern (`run_shell(git *)`).
  - Tools out of scope aren't offered, and a call out of scope is refused under every
    policy, `full-auto` included.
  - Disallowed wins over allowed.
  - The scope only narrows: an allowed call still needs whatever approval the policy
    and rules require.
- **`--append-system-prompt <text|@file>`** adds instructions for the run in their
  own marked section of the system prompt.
- **`--output-schema <file|json>`** makes the final answer a JSON value matching that
  JSON Schema. Houston checks it and gives the agent one round to correct a miss.
- **`--mcp-config <file>`** adds MCP servers for this run only: the `mcpServers`
  shape of `.houston/settings.json`, at most 10. Their tools are named
  `mcp__run-<id>__<tool>`, and a local one starts in the run's folder (or in its
  `cwd`, resolved against that folder).
- **`--input-format stream-json`** (with `--json`) reads one
  `{"type":"user","content":"..."}` line per turn from stdin. Each turn starts after
  the previous one finishes, until end of input.

#### `--json` output

Lines arrive in this order:

1. **Init:** `{"type":"system","subtype":"init", "schemaVersion", "houstonVersion",
   "cwd", "providerId", "model", "approvalPolicy", "onApproval", "inputFormat",
   "tools"?, "worktree"?, ...}`
2. **Session:** a `session` line, when the run is saved.
3. **Events:** one JSON line per agent event.
4. **Result:** a summary (one per turn with stream-json input):
   `{"type":"result", "schemaVersion", "status", "stopReason", "limitReason"?,
   "turns", "costUsd", "inputTokens", "outputTokens", "durationMs", "finalText",
   "receipt"?, "structured_output"?, "schemaErrors"?, "error"?}`

In the result line:

- `status` is `success`, `limit`, `stalled`, `approval_denied`, `error`,
  `schema_invalid`, `input_error`, `verify_failed`, or `aborted` (stopped by a
  signal).
- `finalText` is the agent's closing answer (the text after its last tool call,
  or after the last time Houston sent a finished reply back for another round).
- `receipt` is Houston's record of what the run actually ran (see "What actually
  ran"), present when it ran checks or changed files.
- `structured_output` is the answer parsed against `--output-schema`.

Every line is described by `docs/schemas/headless-events.schema.json` in the
repository.

#### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | the agent finished on its own |
| 1 | an error or aborted run, a stalled agent, or a call refused under `--on-approval fail` |
| 2 | a usage error (a bad flag value, an unreadable flag file, or an empty prompt on stdin; nothing ran), or a bad stream-json input line |
| 3 | the run hit a budget before finishing (its step cap, its `--max-cost` limit, or the model's output limit) |
| 4 | the final answer still didn't match `--output-schema` after the corrective round |
| 5 | the agent finished, but the last `--verify` check it ran still failed (its fix-up passes ran out) |
| 129, 130, 143 | stopped by SIGHUP, SIGINT (Ctrl-C), or SIGTERM: the run is cancelled, its commands are stopped, the chat is saved, and `--json` still gets a result line (`status` `aborted`); a second signal exits at once |
| 141 | stdout was closed by its reader (a pipe into `head`, say): the run is stopped the same way, with nothing more written to stdout |

**Stopping Houston stops what the agent started.** When `-p`, `-i`, or `--acp` ends,
normally or because the terminal closed or it was sent a signal, it stops the
background commands the agent started, its MCP connections, and its language servers
before exiting. Background commands get SIGTERM first, so a dev server or `docker
compose up` can shut down cleanly (and stop its containers), and anything still
running a moment later is killed. Stopping one background command, from the agent or
the Background tasks list, works the same way, with a few seconds' grace. On Windows
the stop is immediate.

### Standalone CLI

The same `-p`, `-i`, and `--acp` clients as one self-contained Node script, with no
desktop app and no browser engine.

- Runs on headless Linux servers.
- API keys come from environment variables.
- Commands besides the sessions, each its own word after `houston`:

  | Command | What it does |
  |---|---|
  | `houston doctor [--json]` | the `/doctor` checks without a session; exits 1 when one fails (see "Checking your setup") |
  | `houston mcp ...` | lists, adds, removes, and signs in to MCP servers (see "MCP servers") |
  | `houston update [--yes]` | checks for a newer release and prints the command that upgrades this install (see "Version and updates") |
  | `houston completion bash\|zsh\|fish` | prints a shell completion script for every flag and command |
  | `houston providers ...` | manages model providers and their API keys |
  | `houston open [dir]` | opens a folder in the desktop app |

- **Shell completion.** Save the script where your shell looks for completions:
  `houston completion bash > ~/.local/share/bash-completion/completions/houston`,
  `houston completion zsh > "${fpath[1]}/_houston"`, or
  `houston completion fish > ~/.config/fish/completions/houston.fish`. It completes
  commands, flags, and the values some flags take (folders, files, approval policies,
  effort levels), and runs nothing while you type.

### GitHub Action

`houston-code/houston/action` runs the standalone CLI in GitHub Actions, on your own
runners, with your own model key from a repository secret. There is no Houston
service.

It has five modes:

- **`respond`** answers an `@houston` mention from someone with write access, as a
  reply.
- **`review`** posts one review on a same-repository pull request, from
  `review_changes`, with each finding on a line of the diff as an inline comment.
- **`fix-ci`** fixes a failed workflow run, pushes the fix to a new `houston/` branch,
  and opens a pull request.
- **`implement`** makes the change an issue asks for (or a scheduled or manual run's
  prompt), pushes it to a new branch, and opens a pull request. It runs only when a
  workflow opts in by setting `mode: implement`.
- **`task`** works on a scheduled or manual run's prompt read-only and writes its
  report to the job summary.

For safety, the action verifies the downloaded CLI's signature first, gives the
model only read access to GitHub and no web access, and does all posting and
pushing itself. Inputs, example workflows, and the security model are in
`action/README.md` in the Houston repository.

### Editor integration

`houston --acp` speaks the Agent Client Protocol (ACP) on stdio, so an editor that
supports ACP agents can run Houston without a Houston extension.

**Set it up:** point the editor's agent setting at the `houston` command with the
`--acp` argument (the desktop binary takes the same flag).

The editor's folder becomes the workspace. Its chat panel shows Houston's replies,
reasoning, tool calls (with diffs for edits), the todo list as a plan, and context
and cost as usage.

- **Modes** are the approval policies: Plan, Ask, Auto-edit, Full auto. A new session
  starts in your default policy, and the editor's mode picker switches it for the
  rest of the session, a running prompt included. The mode you pick is saved on the
  chat, so reopening it later starts in that mode, as in the terminal.
- **Model and reasoning effort** are session options the editor can show as pickers.
  A change applies from the next prompt and is saved on the chat.
- **Launch flags** set defaults for clients that never change them (a benchmark
  runner, a CI job): `--approval <policy>` or `--full-auto` sets the mode new
  sessions start in, `--effort <level>` their reasoning effort, and `--max-turns <n>`
  a hard step cap on every prompt. `--unattended` says nobody reads or answers the
  session while a prompt runs: Houston then works the way a headless run does, making
  every judgment call itself instead of asking, and when a reply ends on a step it
  announced but did not do, or on a question, it is sent back to keep working (twice
  at most). For example
  `houston --acp --unattended --full-auto --max-turns 1000`.
- **Token usage**: each prompt's reply carries the turn's token totals (input,
  output, and cached input), alongside the running cost.
- **Slash commands** the editor can offer: `/review`, `/init`, `/compact`,
  `/agent <name> <task>`, `/plan`, `/ask`, `/auto`, `/full`, `/approval [mode]`,
  `/model [name]`, `/reasoning [level]`, `/skills`, `/agents` and `/help`, plus the
  workspace's own `.houston/commands`, `/<skill-name>` for each skill, and
  `/mcp__<server>__<prompt>` for each prompt of the session's connected MCP servers (the
  list is sent again after a turn that connected one). A prompt that starts with another
  `/word` is sent as written.
- **Titles**: the chat's title is shown to the editor when a session opens and once
  a turn gives it one.
- **Approvals** appear as the editor's permission prompt: Allow (this call), Always
  allow (saves a permission rule, as in the app), Deny, or Always deny. Dismissing the
  prompt denies the call. The sandbox and your permission rules apply exactly as in
  the other clients, and file reads, writes, and commands go through Houston's own
  tools, not the editor's.
- **Plans** from Plan mode arrive as a permission prompt too: accept with edits
  applied automatically, accept approving each edit, or keep planning. Accepting
  moves the session's mode.
- **Questions** (`ask_user`) and an MCP server's input requests show as a form when
  the editor supports ACP forms. Without forms, a question is answered "use your best
  judgment" and an MCP request is declined, as in headless mode, so a run never hangs.
- **Sessions** are Houston conversations. The editor can list and reopen them
  (with the history replayed, or resumed without it), close one it no longer shows,
  and delete one. Deleting works as in the desktop app: a running prompt and the
  chat's background commands stop first. They also show up in the desktop app, and in
  the terminal's `/resume` (Ctrl-A lists every folder).
- **Extra folders** the editor adds to a session (`additionalDirectories`) can be
  read and written by that session's runs, like the folders under Settings >
  Workspace, but only for that session and never saved. Each must be an existing
  folder given by its full path.
- **A system prompt** from the editor is added after Houston's own instructions, in
  the same place as headless `--append-system-prompt`. It can't replace them.
- **Compaction** is shown as compaction progress in an editor that supports it, and
  as a notice otherwise. MCP servers
  the editor passes join your own for that session (as `run-acp-<name>`), start in the
  session's folder, and are never saved to your settings.
- **Credentials** resolve as in the CLI: environment variables, then saved keys. With
  no provider set up, the editor gets an "authentication required" error; an editor
  that can open a terminal is offered to run `houston -i`, which walks you through
  adding one.
- **Output and trust.** Stdout carries protocol messages only; diagnostics go to
  stderr and the log file. A folder that isn't trusted yet gets none of its project's
  allow rules, hooks, or MCP servers, as in headless mode. Trust it from the desktop
  app or `houston -i`.

## Models

Bring any model with your own key: Anthropic, OpenAI, Google, any
OpenAI-compatible endpoint, or a local model runtime.

**To add one:** open Settings, add a provider and its key, fetch its live model
list, and pick a model.

- The picker shows each model's context window and capability badges: **T** tool
  calling, **V** images (vision), **R** reasoning. A legend under the list says what
  each letter means.
- Each provider's default model is marked **Recommended**.
- A **Recent** section at the top lists the last few models your chats ran on, so
  switching back is one click. It hides while you search.
- It warns you before you pick a model that can't call tools.
- Keys are stored encrypted by the OS keychain and never reach the app's interface.

### Local and OpenAI-compatible models

- **Reasoning shows as reasoning.** Compatible servers send a model's thinking in
  different ways: a `reasoning_content` or `reasoning` field, OpenRouter's
  `reasoning_details`, or a `<think>…</think>` block at the start of the reply.
  Houston shows all of them as the model's reasoning, not as its answer. On
  OpenRouter, the reasoning is sent back with later requests so the model can carry it
  across tool calls; other servers never receive it back.
- **Tool calls written as text still run.** When a local model writes its tool call
  into the reply instead of as a real call (bare or fenced JSON, `<tool_call>` blocks,
  Qwen3-Coder's `<function=…>` format, or Mistral's `[TOOL_CALLS]`), Houston runs it,
  as long as it names a tool the request offered and nothing else is in the reply.
- **Ollama's context size.** Ollama runs a model with a context it picks at load time,
  often far smaller than the model supports, and silently drops the start of a longer
  prompt (Houston's instructions and tool definitions go first). When Ollama reports
  that context (a loaded model, or `num_ctx` in its Modelfile) and the first request
  of a turn won't fit, Houston says so and names the fix: start Ollama with
  `OLLAMA_CONTEXT_LENGTH=32768` (or more), or add `PARAMETER num_ctx 32768` to the
  model's Modelfile and run `ollama create`. Ollama's OpenAI-compatible endpoint takes
  no context setting per request, so Houston can't raise it for you.

### Each chat keeps its own settings

A chat's model, reasoning effort, and approval mode belong to that chat.

In the desktop app, the reasoning and approval pickers above the message box list
every option with a line saying what it does. Next to them a badge reads
**Sandboxed** when shell commands run confined by the operating system, or
**No sandbox** when this computer has none Houston can use.

- Changing one in a chat changes that chat only. Other chats, including ones running
  at the same time, keep theirs.
- Reopening a chat (or resuming it with `/resume`) brings back the settings it was
  using. In the terminal, a `--provider`, `--model`, `--approval`, or `--full-auto`
  flag given with `--continue` or `--resume` wins over the chat's own for that session.
- New chats start from the defaults, and sessions a chat starts begin with its
  settings.
- If a chat's model is no longer set up, the chat moves to another model of the same
  provider (or the default model) and says so.

**Changing the defaults:**

- **Desktop app:** the controls on the new-chat screen set the defaults, and **Use
  for new chats** in an open chat makes its settings the defaults.
- **Both:** add `--default` to change the default as well as the current chat:
  `/model <id> --default`, `/reasoning high --default`, `/approval ask --default`. In the
  desktop app, `--default` alone (`/model --default`) makes the chat's current setting
  the default, and `/model` needs an exact model name for it (a search opens the picker,
  which changes the chat only).

### When a model isn't found

If a provider answers that it doesn't serve a model (the id is mistyped, the model
was retired, or your key can't use it):

- the turn ends with a message saying so, instead of the raw error
- the model is marked "Not found" in the picker ("(not found)" in `/model`) until it
  answers a request again

Pick another model and retry.

### Claude through your cloud account

If your Claude access runs through a cloud account rather than an Anthropic API
key, add one of these from the provider picker in Settings:

- "Amazon Bedrock (AWS credentials)"
- "Google Vertex AI"
- "Microsoft Foundry"

Once added, all three behave like the Anthropic provider: the same streaming,
extended thinking, and prompt caching.

| Host | Signs in with | Region or resource | Model ids |
| --- | --- | --- | --- |
| Bedrock | your AWS credentials | region in Settings, or `AWS_REGION` | vendor prefix: `anthropic.claude-opus-4-8` |
| Vertex | Google Application Default Credentials | region in Settings, or `CLOUD_ML_REGION` | plain id, or a dated snapshot: `claude-opus-4-5@20251101` |
| Foundry | an API key from your Foundry resource | resource name in Settings, or `ANTHROPIC_FOUNDRY_RESOURCE` | plain id |

- **Bedrock** uses the standard AWS credential chain, so an `~/.aws/credentials`
  profile, an SSO login, or an instance role all work as-is. No API key needed. If
  you have an Amazon Bedrock API key instead, enter it as the optional key and it
  takes precedence over your AWS credentials. There's also a separate "Amazon Bedrock
  (API key)" provider for that case alone.
- **Vertex** needs no API key either. Run `gcloud auth application-default login` if
  you haven't already. The project is usually inferred from your credentials, so leave
  it blank unless you need a specific one.
- **Foundry** is the exception: it does take an API key. The resource name is the
  `my-resource` part of `https://my-resource.services.ai.azure.com`.

**Stuck sign-ins.** If Bedrock or Vertex can't get credentials within 30 seconds (an
expired SSO session, a `credential_process` waiting for input, a metadata server
lookup on a machine outside the cloud), the turn stops with an error that says which
credential source didn't answer and what to run, such as `aws sso login` or
`gcloud auth application-default login`. Houston doesn't retry it on its own, and
Stop ends the wait at any time.

**Model lists.** The picker shows each model under one name whichever host you use.
None of the three publishes a model list, so Houston ships a curated one, and
"Fetch" restores it rather than calling out to the network. If your account can use
a model that isn't listed, add its id by hand.

### GPT models on Azure OpenAI

Add "Azure OpenAI" from the provider picker to use GPT models on your own Azure
resource. Settings needs three things:

- **API key** from your Azure OpenAI resource.
- **Endpoint**, the resource URL, such as `https://my-resource.openai.azure.com` (or
  export `AZURE_OPENAI_ENDPOINT`).
- **API version**, the `api-version` Azure serves your deployments at. Houston
  pre-fills a widely supported one. A newer model may need a newer version, which you
  can change here without waiting for a Houston update.

**Models are deployments you name yourself.** Azure has no model list to fetch, and
Houston ships none. Each model id in the provider's list is a deployment name: add
the names you created in the Azure portal, and Houston sends each request to that
deployment. One provider entry covers all your deployments.

### Dropped connections

When the provider is overloaded, rate-limiting, or drops the connection, Houston
retries the turn with a growing pause between attempts and tells you it's retrying.

- **No duplicate answers.** If part of the reply had already appeared, it's discarded
  and the turn starts over, so you only ever keep one copy. The desktop app removes
  the partial text, the terminal marks it as discarded (it can't erase what it
  printed), and headless mode never writes it to stdout.
- **Stalled connections are cut.** A reply that stops arriving for two minutes (a
  network switch or a laptop waking from sleep can leave the connection open but
  dead) is treated as dropped and retried on a fresh connection. A model served
  from your own machine or private network (Ollama, LM Studio, and other local
  servers) gets ten minutes, since loading a model or reading a long prompt can
  take that long before the first word, and so does a Chat Completions request
  that asks for reasoning, which streams nothing while the model thinks. A stall
  that long is retried once, not waited out like an outage.
- **Outages are waited out.** If the network goes away after the provider has
  already answered in this run, Houston keeps retrying for up to five minutes and
  picks up when the connection comes back. Before the provider has answered once,
  a connection failure gets the usual few attempts, so a mistyped address fails fast.
- **Rate limits are named.** When the provider throttles a request (HTTP 429),
  the notice says so, how long Houston waits before trying again (the provider's
  `Retry-After` when it sends one), and how many requests or tokens its headers say
  are left in the current window. An exhausted quota is not retried. In the desktop
  app, what the selected provider last reported (requests and tokens left, and when it
  said it would take requests again) stays in the status bar, and the Usage view lists
  it for every provider, until the app quits. Nothing shows before a provider has
  rate limited a request.
- **Usage limits are waited out.** When a provider stops a turn at a usage or rate
  limit that says when it resets (a plan's hourly allowance, say), Houston waits for
  the reset and continues the same turn then, instead of failing it. The terminal says
  `limit resets at 14:05; continuing then (Esc to cancel)`, and the desktop app shows
  the same notice in the chat. Stop (Esc in the terminal) cancels the wait. The wait
  follows the clock, so a computer that sleeps through the reset carries on within a
  minute of waking. It waits
  up to three times a turn and at most six hours each, and tries a fallback model
  first when one is set. Turn it off with **Wait for usage limits to reset** (Settings,
  Agent Behavior), `/config usage-limit-wait=off` in the terminal, or `"usageLimitWait": false`
  in `settings.json`; it applies at once, even mid-run. Runs nobody attends
  (`houston -p`, an unattended editor session) never wait.
- **Quota is shown before you hit it.** Providers that send rate-limit headers (the
  Claude API, OpenAI and compatible hosts) report what's left on every reply, not only
  on a refusal. The terminal's status line shows it (`rate 45 req · 12k tok left`),
  in yellow once under a tenth of the window or after a throttle, with the time the
  window refills when the provider says (`rate 2 req left, resets 3:42 PM`). A
  throttled retry's count and `Retry-After` stay there until a newer reply reports
  again, and the terminal's `/usage` ends with what every provider last reported this
  session.
- **A garbled tool call gets one more try.** When Gemini can't parse the tool call a
  model wrote (`MALFORMED_FUNCTION_CALL`) and the reply is otherwise empty, Houston asks
  again once before treating the reply as empty. A Claude web search the API pauses
  partway (`pause_turn`) is resumed, up to twice.
- **Nothing half-runs.** Tool calls in a discarded reply never run.
- **Real errors stop.** A failure that isn't transient (a bad key, a malformed
  request) ends the turn instead.

### Behind a proxy

On a network where traffic must go through an HTTP proxy, Houston sends its own API
requests through it: model providers, MCP servers reached over HTTP or SSE (and their
sign-in endpoints), and web search APIs. It uses the **Network proxy** setting
(Settings → Providers & Models, or `proxyUrl` in `settings.json`) when set, and otherwise the
`HTTPS_PROXY` and `HTTP_PROXY` environment variables (either case), in the desktop
app and the terminal alike. `NO_PROXY` lists hosts that connect directly: names,
`.domain` suffixes, and address ranges such as `10.0.0.0/8` (`NO_PROXY=*` turns the
proxy off). Your own machine and private network always connect directly (`localhost`,
`0.0.0.0`, `*.local` names, and the private address ranges), so a model server on your
computer or LAN keeps working. Plain `http://` targets are forwarded through the proxy
rather than tunnelled. Only `http://` and `https://` proxy URLs are supported;
credentials can ride in the URL (`http://user:pass@proxy:8080`).

Two things never use it: `web_fetch`, which connects straight to an address it has
checked so it can't be pointed at a private network, and shell commands, which the
sandbox's own network proxy governs. Houston also trusts certificates in your
operating system's store, so a proxy that re-signs TLS with a company root works too.
Install that root in the OS store: the installed desktop app, `Houston -i` and
`Houston -p` included, ignores `NODE_EXTRA_CA_CERTS` and `NODE_OPTIONS` (the
standalone CLI, which runs on your own Node, still reads them).

### When a turn fails

In the desktop app, a failed turn leaves a bar above the message box that says what
went wrong in plain words and offers the next step:

| Cause | Next steps offered |
| --- | --- |
| The key was rejected, or none is set | Open provider settings, Run the doctor, Retry |
| Rate limited | Retry, Switch model |
| Out of credit or over quota | Switch model, Open provider settings, Retry |
| The provider had a server error (5xx, overloaded) | Retry, Switch model |
| No network (offline, DNS, proxy) | Retry, Run the doctor |
| The model isn't offered to this key | Switch model, Retry |
| The conversation is too long for the model | Switch model, Retry |
| The model can't call tools | Switch model, Retry |

Anything else reads "The last turn failed" with Retry and Run the doctor.
**Details** shows the provider's own message, which is also in the transcript.
`/retry` works in both clients. The terminal prints the provider's message, the same
plain-words explanation, and the commands for those steps (`/retry`, `/login` for
provider settings, `/doctor`, `/model` to switch).

### A smaller model for side tasks

Some requests Houston makes for you need far less than your chat's model: naming a
chat, summarizing older turns when it compacts (on its own or with `/compact`),
suggesting your next message, running a web search with the provider's own search
tool, and reading a web page flagged as possible prompt injection. Each provider sends these to
a cheaper sibling of the same family: Claude Haiku 5.5 on Anthropic, Bedrock, Vertex
and Foundry, GPT-6 Luna on OpenAI, and Gemini 3.5 Flash-Lite on Gemini.

- It is used only when that model is in the provider's model list and costs less
  than the chat's model. A summary goes to it only when the conversation fits its
  context window.
- If a request on it fails, the chat's own model does it instead.
- Change it per provider in Settings, *Models*, **Model for side tasks**: pick any
  model in the list, or **The chat's model** to turn this off. In settings.json it is
  the provider's `smallModel` (`""` for the chat's model).
- `/cost` and the usage panel list what the summaries, web searches and web-page reads
  spent under the model that ran them.

### Fallback models

Name backup models for Houston to try when your selected model can't serve a turn:

- the provider is still overloaded or rate-limiting after Houston's retries
- the conversation no longer fits the model's context window, even after compacting
- the provider doesn't serve the model

Edit the list in Settings > Providers & Models > **Fallback models** (add a ready
model, move one up or down, remove one), or in the terminal:

- `/model fallback` lists them, numbered, marking any a run would skip
- `/model fallback add <model>` adds one at the end (a model id, `provider/model`, or a
  provider for its default model). A model id may contain a slash, as aggregators' ids
  do (`deepseek/deepseek-r1`). When the part before the slash isn't a provider you have
  set up, or that provider doesn't list the rest, `/model` and the other commands that take
  a model match the whole id against the providers' model lists
- `/model fallback remove <n>`, `up <n>`, `down <n>` remove or move one

Both write the same ordered list in settings.json:

```json
"fallbackModels": [
  { "providerId": "openai", "model": "gpt-5" },
  { "providerId": "ollama", "model": "qwen2.5-coder" }
]
```

- Entries are tried in order and can name any provider you've configured.
- An entry that no longer resolves (you removed the provider, or its key is missing)
  is skipped rather than failing the run.
- Any part of the reply that had already appeared is discarded before switching, so
  two models' output is never spliced together. The transcript tells you when a reply
  came from a fallback.
- A request that failed for its own reasons (a bad key, a malformed request) isn't
  retried on another model, since it would fail there too.

Leave the list unset to have a failing model simply end the turn.

### Web search without a search key

The `web_search` tool uses the search provider picked in Settings → *Tools* → *Web
search* (Tavily, Brave Search or Exa) when its API key is set. With no key, it falls
back to the model provider's own web search where the provider offers one:

- **Claude API** (the Anthropic provider without a custom base URL).
- **OpenAI** (the built-in OpenAI provider without a base URL on another host, whether set
  in Settings or by `OPENAI_BASE_URL`; `https://api.openai.com/v1` still counts as OpenAI).

The search runs as a short extra request on the provider's model for side tasks (see
*A smaller model for side tasks*), or on the chat's current model when there is none or
it fails, so it is billed to the model key you already set: the provider's per-search fee plus the tokens of the
results. Each call runs one search. Its tokens count toward the chat's usage and cost
display and toward a cost limit (`--max-cost`), along with the per-search fee (about
$0.01 a search on both, an estimate like the token prices). Other providers (Gemini, Bedrock, Vertex, Azure,
Foundry, Ollama and other compatible servers) still need a search key. A search key,
once set, is always used first. Approvals and the untrusted-content fence work the same
either way.

## Slash commands

Type `/` in the composer for the command menu. In the terminal it appears under what
you're typing, filters as you go, and lists what each command does, including any
this project defines in `.houston/commands` and its skills. In the terminal, `/` also
completes mid-message, after a space (Tab fills in the name); a command still runs
only when the message starts with it.

In the desktop app, a bare `/` lists every command under headings (Chat, Modes,
Review and undo, Extend, Setup, then your own commands, then Skills, then MCP prompts). Typing more finds commands by any
part of the name, an alias, a word of the description, or the letters in order:
`/wind` finds `/rewind`, `/think` finds `/reasoning`, `/sandbox` finds `/doctor`.
Commands that take something after the name show it beside the name, such as
`/model [name]`. The command palette (⌘K) lists them too; start the search with `/`
to see only commands, and `/help` opens it that way.

Both clients accept the same names, so a command learned in one works in the other.
Names are case-insensitive: `/NEW` is `/new`.

### Built-in commands

| Command | Does |
| --- | --- |
| `/new` (or `/clear`) | start a fresh conversation |
| `/compact [focus]` | summarize older turns now to free up context; text after it says what the summary keeps in detail |
| `/retry` | run your last message again after a turn that failed |
| `/plan`, `/ask`, `/auto`, `/full` | switch the approval mode: plan, ask every time, auto-approve edits, full auto |
| `/approval` | show the current approval mode |
| `/review [base-branch \| pr# \| path]` | run an adversarial review of your uncommitted changes and fix what it confirms; or of everything since this branch split from a base branch (`/review main`), a pull request (`/review #12`), or only some paths (`/review src/`) |
| `/loop [interval] <prompt>` | run a prompt on a schedule in this chat's folder (`/loop 10m check CI`) |
| `/init` | write or improve `AGENTS.md`, the project's instructions file |
| `/undo`, `/redo` | revert the files the last turn changed, or put them back |
| `/rewind` | go back to an earlier message: the conversation, the code, or both. `/rewind <n> [both\|conversation\|code]` goes to message n (numbered as in the list), and `/rewind undo` reverses the last rewind |
| `/changes` (or `/diff`) | what's different in the working tree; `/changes last [n]` shows the diff of this chat's latest edit, or the one n edits back (the terminal also takes a scope, a file, or `revert <file>`) |
| `/skills`, `/agents` | list the workspace's skills and custom agents (run a skill with `/<skill-name>`) |
| `/help` | list the available commands (in the desktop app, opens the command palette on them) |

Also: `/model`, `/reasoning`, `/fork`, `/btw`, `/resume`, `/cost`, `/context`, `/cwd`, `/share`,
and `/doctor`. The exact set depends on the client.

**Settings commands.** `/settings`, `/login`, `/mcp`, `/hooks`, `/memory`, `/trust`, and
`/theme` open the matching page of Settings in the desktop app. The terminal edits
settings in place. In the desktop app:

- `/settings <page>` opens that page (`/settings permissions`)
- `/settings <words>` opens Settings searching for them (`/settings proxy`)
- `/theme system`, `/theme dark` or `/theme light` switches the app theme (the
  terminal's palettes have their own names)
- `/trust forget` forgets this folder's trust decision, and the banner asks again
- `/memory on`, `/memory off` and `/memory folder` work as in the terminal; other
  `/memory` and `/mcp` words open the page and say so, since the numbered verbs belong
  to the terminal's lists
- `/agent` alone lists the workspace's agents, as `/agents` does

In the terminal:

- `/settings` shows the settings file and every command that changes a setting from
  the terminal: API keys and hosts (`/login`), the model, thinking, and approval mode
  (`--default` for new chats too), permission rules, folder trust, MCP servers, hooks,
  memory, extra folders, and the terminal's own theme, keys, and notifications.
- `/settings <page>` names the commands that cover one of the desktop's pages, and says
  what on it only the desktop app edits (`/settings permissions`, `/settings keys`).
- `/settings get` lists the settings the terminal can change, with their values;
  `/settings get <key>` says what one takes (for `verifyCommand`, also the command this
  project suggests).
- `/settings set <key> <value>` changes one, checked against the same bounds as the
  desktop field, and `/settings unset <key>` puts it back to the default. The keys:
  Agent Behavior (`maxIterations`, `autoExtendTurns`, `maxIterationsCeiling`,
  `costCeilingUsd`, `maxCostUsd`, `compactionThreshold` as `auto`, `off`, `70%` or a
  token count, `shellOutputMaxBytes`, `subagentHistoryMb`, `stallDetection`,
  `doneEvidenceNote`, `verifyOnStop`, `verifyCommand`, `reasoningSummary`, `verbosity`,
  `suggestNextPrompt`, `systemPromptExtra`), `proxyUrl`, `searchProvider`, `lspEnabled`,
  `formatOnSave`, `diagnosticsOnSave`, `desktopNotifications`, `appBadge`,
  `backgroundWake`, and `webReads`. Anything else (rules, hooks, providers, egress) is
  refused.
- `/settings add additionalRoots <path>` and `/settings remove additionalRoots
  <path|n>` change the folders the agent may use in every session.
- `/settings search-key [provider]` takes a web search provider's API key, hidden, as
  `/login` takes a model provider's. Keys are never set with `/settings set`.
- `/settings export <path>` and `/settings import <path>` move your preferences as the
  desktop's Export and Import do (the same file format, and the same summary before an
  import, which asks first); `/settings reset` resets them, after asking.

**Desktop panels.** In the desktop app each command opens its own panel for the job:
`/changes` the Changes panel, `/model` the model picker, `/btw` the side chat.

**Terminal-only commands.** `/config`, `/status`, `/feedback`, `/add-dir`, `/cd`, `/vim`, `/keybindings`, `/notify`, `/statusline`, `/screen-reader`,
`/reduce-motion`, `/verbose`, `/focus`, `/output`, `/copy`, `/thoughts`, `/transcript`, `/todos`, `/spawned`,
`/tasks`, `/queue`, `/proposals`, `/image`, `/rename`, `/export`, `/import`, `/delete`, `/open-in-app`,
`/permissions`, `/schedule`, `/scorecard`, and `/exit`. Typed in the
desktop app, they tell you where the app does the same thing instead of being sent to
the model.

**Terminal sessions.**

- A terminal chat gets a model-written title after its first message, as in the desktop
  app, unless you named it (`/rename`, `--name`).
- `/rename <title>` gives the chat a title (the desktop sidebar shows it too).
- `/export [md|json|html] [path]` writes the chat to a file in the working folder:
  Markdown by default (your messages, the replies with the reasoning before them folded,
  each tool call, and tool output cut to 40 lines), JSON with every message as saved,
  or the desktop app's self-contained HTML page.
  Without a path it is named after the chat and the time. It never overwrites a file.
  Secrets are masked by default, the same way tool output is (`--no-redact` keeps
  them). `--copy` puts the export on the clipboard instead (with a path too, it does
  both), `--no-reasoning` leaves the model's reasoning out, and `--no-tools` leaves the
  tool calls and their output out (Markdown and JSON; the HTML page always has both):
  `/export --copy --no-tools`.
- `/import <file>` opens a chat exported as JSON or HTML (from the desktop app or
  `/export`) as a new chat in this folder, whatever folder the file names, and carries
  on in it. Files over 50 MB are refused.
- `/delete` deletes the chat after asking, then starts a new one. Like the desktop app's
  delete, it stops the chat's run and background shells. When the chat has its own git
  worktree you choose: `k` deletes the chat and keeps the worktree, `r` also removes it
  (uncommitted or unmerged work is kept, and so are commits made on a detached HEAD);
  anything else cancels. A worktree with no
  changes and no unmerged commits goes with the chat, and one another chat still uses
  always stays.
- `/permissions` lists every rule that applies, in the order they are checked: the
  administrator's policy and this project's guardrails (read-only, labeled), then your
  own rules, numbered, each with when it was added and last used and the same warnings
  Settings shows (a rule that can never apply, or one that approves everything), then
  the project's allow rules and whether its trust lets them apply.
  `/permissions remove <n>` deletes one of yours. `/permissions add allow|ask|deny <tool>
  <pattern> [--exact]` adds one at the end of your list, checked the same way the rules
  editor checks it; an allow that approves every call asks first. Rules in a project's
  `.houston/settings.json` are edited in that file.
  Under the rules it lists the calls you denied at an approval prompt this session
  (the last 20, newest first, with any reason you gave); `/permissions allow <n>` saves
  for one the allow rule "Always allow" would have saved.
  Under the rules it shows whether web reads ask first, the extra folders, and the
  sandbox egress mode with its added and denied domains (egress is edited in the
  desktop app).
  After "Always allow" or "Always deny" at a prompt, the terminal prints the rule it
  saved (a shell command may be saved as a shorter prefix), with its number and the
  `/permissions remove <n>` that takes it back.
- `/resume [search]` (or `/sessions`) opens a picker of this folder's saved chats,
  newest first, marked unread or failed as in the desktop sidebar. Under the list it
  previews the highlighted chat: its title, when it was last updated, how many messages
  it has, the first thing you asked, and the start of the last reply. In the picker:
  - type to filter by title and content (Backspace edits, Esc clears the filter, then
    cancels); a search given with the command starts the filter
  - Enter opens the highlighted chat, and 1-9 open that row (so digits don't go into
    the filter)
  - Ctrl-R renames the chat (type the title, Enter saves)
  - Ctrl-D deletes it after a y/N question (letters always go into the filter); deleting
    the chat you're in says so first, and you carry on in a new chat. A worktree that
    holds work is kept (use `/delete` inside the chat to remove it), and so is the
    worktree the session itself runs in, by the picker and by `/delete`
  - Ctrl-P pins or unpins the chat and Ctrl-E archives it, as in the desktop sidebar;
    archived chats are left out of the list (and of `--continue`), and the app's
    Archived section has them
  - Ctrl-A switches between this folder and all folders; all folders shows each chat's
    folder. A chat from another folder (a worktree chat among them) runs in its own
    folder, so picking one prints the command that opens it there instead
  Off a terminal that can't show the picker, it prints a numbered list to answer by
  number.
- Resuming a chat (`/resume`, `--continue`, `--resume <id>`) replays its last three
  exchanges, so you can see where you left off, and says how its last turn ended when it
  didn't finish (an error, a Stop, or a limit it hit). An earlier run in those exchanges
  that ended short shows its notice under its own exchange, as the desktop shows it
  under its message.
- Leaving prints the `houston --resume <id>` command that reopens the chat. When the
  session ran somewhere other than where you started it (a worktree, or a resumed
  chat's own folder), the command names that folder with `-C`.
- A reopened chat runs on its own model. When that model is no longer set up, it moves
  to another model of the same provider (or keeps the session's) and says so, as the
  desktop app does.
- `/fork` copies the chat and carries on in the copy. `/fork <n>` forks from before
  message n (numbered as in `/rewind`): the copy holds what came before it, and the
  message is back in the prompt to change or send. The desktop app takes `/fork <n>`
  too.
- `/open-in-app` opens this chat in the Houston desktop app.

**Terminal settings (/config).** `/config` opens a list of the settings the terminal
understands, each with its value: `theme`, `vim`, `verbose`, `focus`, `thoughts`,
`notify`, `turn-clock`, `progress`, `reduce-motion`, `screen-reader`, the defaults new
chats start with (`model`, `effort`,
`approval`), `desktop-notifications`, `background-wake`, `memory`, and `usage-limit-wait`
(whether a turn stopped at a usage limit waits for the reset and continues). Enter changes the
highlighted one to its next value (for `model`, it opens the model list) and saves it;
Esc closes the list. From the prompt:

- `/config <key>` shows one setting, what it does, and the values it takes
- `/config <key>=<value>` (or `/config <key> <value>`) sets it; an unknown key or value
  says so and changes nothing (`on`/`off` also take `true`/`false` and `yes`/`no`)
- `/config --help` lists every key with its value now

A value set here works exactly as its own command would (`/config theme=light` is
`/theme light`) and is saved to the same settings file the desktop app reads. The
defaults (`model`, `effort`, `approval`) apply to new chats and the next launch; `/model`,
`/reasoning` and `/approval` change the chat you're in. API keys are never listed or set
here; `/login` handles them. `/settings` still prints the settings summary.

**Session status (/status).** `/status` shows on one screen: the Houston version and
how it was installed, the model and thinking effort, the approval mode, the shell
sandbox and whether it confines, whether this chat's shell commands can reach the
network (and how many hosts you allowed this chat), whether a turn waits out a usage
limit, how many MCP servers are connected
or failed, the settings in effect (your settings file, this folder's
`.houston/settings.json` and whether it is trusted, and an administrator's managed
policy if one is installed), and what this session has cost so far. Each item is a
plain `label: value` line, so it reads the same in screen-reader mode.

**Reporting an issue (/feedback).** `/feedback` (or `/bug`) is the desktop app's Help >
Report an Issue. It first shows exactly the text the new issue starts with: your Houston
version, platform, Node version, and a summary of the `/doctor` checks, with no logs,
file paths, or keys (server and provider names you chose are counted, not named, and
the secret redacter runs over it). Then you choose: open the new-issue page in your
browser with that text filled in, print its link, or cancel. Nothing is sent until you
submit the issue on GitHub. To share the chat too, `/export` it, read the file over, and
attach it yourself. It also says where the log file is, to attach if it helps (read it
first: it can name your folders); the path is never put in the report.

### Terminal themes

`/theme` lists the terminal's palettes, and `/theme <name>` switches. Your choice is
remembered. Until you pick one, Houston asks the terminal for its background color
when it starts (or reads `COLORFGBG`) and uses `light` on a light background; a
terminal that doesn't answer gets `default`.

| Theme | For |
| --- | --- |
| `dark` | bright foregrounds for a dark background |
| `light` | readable on white: darker yellow and teal instead of colors that wash out |
| `colorblind` | maps a diff's red and green to orange and blue, for the most common forms of color blindness (deuteranopia and protanopia), on a dark background (`colorblind-dark` also names it) |
| `colorblind-light` | the same mapping in darker shades for a light background |
| `ansi16` | only the 16 colors your terminal's palette defines, with dim text in bright black |
| `mono` | no color at all |
| `default` | the default palette |

**Your own themes.** Each `~/.houston/themes/<name>.json` adds a theme called `<name>`:
a built-in base plus the colors you change. `/theme` lists them after the built-ins, and
says why it skipped a file it couldn't use.

```json
{ "base": "dark", "colors": { "green": "#56b4e9", "red": 208, "dim": "bright-black" } }
```

- **Keys:** `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `dim` and `bold`.
- **Values:** a color name (`red`, `bright-blue`, `gray`, `default`), a 256-color
  number from 0 to 255, a `#rrggbb` hex color, or `none` for no color.
- A file can't reuse a built-in theme's name, and the base must be a built-in theme.

### Custom commands

Any Markdown file at `.houston/commands/<name>.md` becomes a `/name` command.

- **Where:** in the project, or in `~/.houston/commands` for a command you want
  everywhere. A project's command wins if both define the same name.
- **Namespaces:** a subfolder groups commands: `.houston/commands/git/commit.md` is
  `/git:commit`, and folders nest up to three levels (`a/b/c.md` is `/a:b:c`). The menus
  show the full name. A built-in command wins a name clash, then a custom command, then
  a skill. The exceptions are `/commit`, `/push`, `/ship`, and `/pr`: your own command
  of that name runs in place of the built-in.
- **Arguments:** the file body is a prompt template. `$ARGUMENTS` is replaced with
  everything typed after the command name, and `$1`, `$2`, … with the individual
  words. So `/deploy staging v2` can fill a template that says
  `deploy $1 at version $2`. With no placeholder at all, the arguments are appended.
- **Description:** optional frontmatter sets it. Without it, the first line is used
  (so existing commands keep working).
- **Running one:** in the desktop app, `/name` fills the message box with the expanded
  prompt, for you to read, change, and send. In the terminal it runs at once. A
  command with frontmatter options (below) or dynamic context runs at once in both.
- **Names:** a command named like a built-in in either client (`/vim`, `/usage`) or
  one of their second names (`/diff`, `/q`) is ignored in both, so a name always means
  the same command in the desktop app and the terminal. `/commit`, `/push`, `/ship`,
  and `/pr` are the exceptions above.

```markdown
---
description: Ship the branch to staging
argument-hint: <environment> [version]
model: claude-haiku-5-5
effort: low
allowed-tools: run_shell(git status*), run_shell(git log*), read_file
---
Deploy the current branch and report what happened.
```

#### Frontmatter options

| Key | Effect |
| --- | --- |
| `description` | what the command does, shown in the menus |
| `argument-hint` | what may follow the name, shown beside it in the menus (like `/model [name]`) |
| `model` | the model this one turn runs on: `provider/model`, a model id, or a provider (its default model). The chat keeps its own model; one that isn't set up, or has no API key, is skipped with a note |
| `effort` | the thinking effort for this one turn: `off`, `low`, `medium`, `high` or `xhigh` |
| `agent` | hand the expanded prompt to that `.houston/agents` subagent, the same as `/agent <name> <prompt>` |
| `allowed-tools` | tools pre-approved for this one turn, comma-separated, in permission-rule syntax: a tool name (`read_file`) or a tool with a pattern (`run_shell(npm test*)`). They rank below every saved rule, so your own deny and ask rules still win, and the checks that ask in every mode (credential files, commands that discard work) still ask |

When a command sets any of these, a dim line says what applies to the turn. In the
desktop app such a command runs straight away rather than filling the message box,
and waits for a running turn to end.

#### Dynamic context

A template can pull facts in when the command runs, so the model starts with them
instead of going to get them:

- `@path` becomes that file's contents (fenced, with its name), and `@path#20-45` (or
  `#20`) just those lines, under a header naming the range. It must be inside the
  project, through symlinks too, the same as for `read_file`. A file over 50 KB is cut
  with a marker saying so; a binary file stops the command. Only a word that starts
  with `@` and holds a `/` or a `.` counts, and one that names no file (`npm i
  @types/node`) stays as written. A credential file (such as `.env`) asks first, every
  time.
- `` !`command` `` becomes what the command prints. It runs in your own shell from the
  project folder, as a `!` line in the message box does, for up to 30 seconds, keeping
  up to 32 KB of output.

```markdown
---
description: Review what changed
---
Review these changes for bugs: !`git diff --stat`
The style guide is @docs/STYLE.md.
```

Before a project command's shell commands run, Houston shows them exactly and asks
(a y/N prompt in the terminal, a dialog in the desktop app). It doesn't ask for your
own commands in `~/.houston/commands`, or in a folder you trusted. In an editor over
ACP there's no way to ask, so a project command with shell context runs only in a
trusted folder, and one that reads a credential file doesn't run there at all.

The words you type after the command are filled in after the context and never go
into a shell command. If you say no, a command fails or times out, or a file can't
be read, nothing is sent and a message says why: the model never gets a half-filled
prompt.

**Trust:** a project's commands come from the repository. In a folder you haven't
trusted (see Trusted folders), Houston ignores a project command's `allowed-tools`
and says so; its `model`, `effort` and `agent` still apply, since every tool call
still goes through your rules and the approval policy. Trusting the folder covers its
commands' `allowed-tools` and shell context, and a change to either asks again. Commands in
`~/.houston/commands` are yours and apply in full.

## The terminal composer

The interactive terminal's composer is a full line editor, so a message can be as
long as it needs to be.

- **Send:** `Enter` sends.
- **New line:** `Shift-Enter`, `Ctrl-J` or `Alt-Enter` adds a line break (or just paste
  one). `Shift-Enter` works in terminals that report it as a separate key; in the rest
  it sends, so use `Ctrl-J` there.
- **Pasting:** paste anything, including many lines. The whole block lands in the
  composer as one editable message and is never sent line by line. A paste of more
  than 5 lines or 800 characters collapses to a short placeholder like
  `[#1 pasted 120 lines]` so it doesn't bury the screen; the real text is what gets sent. This works even in terminals without
  bracketed-paste support.
- **History:** messages are remembered per project folder and survive restarts,
  multi-line ones included.
- **Drafts:** what you have typed but not sent is saved for each chat (in Houston's
  user data folder, readable only by you). Quitting, clearing it with `Ctrl-C`, or
  switching chats with `/resume` doesn't lose it: the next time the chat opens
  (`/resume`, `--resume`, `--continue`), the prompt starts with it and a note says so.
  A new chat's draft is kept for the folder until its first message. Sending the
  message forgets it.
- **Shell commands:** a line starting with `!` runs in your own shell. See "Running
  your own commands".
- **Mentions:** `@path` names a file for the agent to read. Three richer forms are
  filled in when you send the message (they stay text if they name nothing real):
  - `@path#20-45` (or `#20`) adds just those lines, fenced under a header naming the
    range. The file must be inside the project (symlinks included, as for `read_file`);
    a binary file stops the send, and a credential file such as `.env` asks first.
  - `@server:uri` names a resource of one of the chat's MCP servers. The agent is told
    to read it with `mcp_read_resource`, so your permission rules and the approval
    mode apply to the read as to any other.
  - `@agent-<name>` hands the message to that `.houston/agents` subagent, the same as
    `/agent <name> <message>`. One agent per message.
  Typing `@` lists matching agents, resources (`@github:`) and files; after a file,
  `#` lists it ready for a range. The transcript shows the message as you typed it.
  The desktop app's message box keeps `@path` as a plain reference.
- **Finding all this:** the startup banner shows two tips about keys and prefixes like
  these, a different pair each time, and `/help` ends with a **Keys** section.
- **Status line:** above the composer it shows the model, its reasoning level (as
  `/reasoning` sets it; left out for a model that can't reason), approval mode, folder,
  git branch, session cost and how full the context window is. While a turn runs, the
  model, branch and context stay on the spinner line. Your own command can replace it:
  see "Custom status line".
- **Turn time:** after each turn a dim line says how long it took (`done in 1m 6s`).
  Turn on `/config turn-clock` (or set `"tuiTurnClock": true` in settings.json) to
  add the time it finished (`done in 1m 6s at 3:42 PM`).

### Custom status line

Set `statusLine` in settings.json and the first lines your command prints (up to 3)
replace the built-in status line above the composer:

```json
{ "statusLine": { "command": "~/bin/houston-status", "refreshSeconds": 10 } }
```

- **How it runs:** in your shell, like a `!` command, in the session's folder. It reads
  one JSON object on stdin describing the session: `version`, `sessionId`, `title`,
  `provider`, `model`, `effort`, `approvalMode`, `cwd`, `branch`, `worktree`,
  `contextPercent`, `contextTokens`, `cost` (`usd`, `inputTokens`, `outputTokens`,
  `unknown`), and `vimMode`. `/statusline` lists them with this session's values.
- **When:** after each turn, when you change the approval mode or model, and every
  `refreshSeconds` while the prompt is open (leave it out to refresh only on changes).
- **Limits:** it has 1 second and 8 KB of output. Colors (SGR codes) are kept; any other
  escape sequence or control character is removed. A run that fails, times out or
  prints nothing keeps the last good output; until it has printed once, the built-in
  line shows. `/statusline` says why the last run didn't update it.
- **In a project:** `.houston/settings.json` can set `statusLine` too. It runs only once
  you trust the folder (it is one of the things the trust prompt lists), and yours
  wins when both are set. It belongs to its folder: after `/cd` the new folder's own
  status line applies (once that folder is trusted), and `/trust forget` stops it.
- Off by default: without the setting the built-in line is unchanged.


### Keys

| Key | Does |
| --- | --- |
| `Enter` | send the message |
| `Shift-Enter`, `Ctrl-J`, `Alt-Enter` | insert a line break (`Shift-Enter` where the terminal reports it) |
| `Up` / `Down` | move between lines, then step through past messages |
| `Ctrl-R` | search past messages: case doesn't matter and every word you type must appear, in any order (the same search as the desktop app). `Ctrl-R` or `Up` steps to an older match, `Ctrl-S` or `Down` to a newer one, and the prompt shows which match of how many; `Enter` accepts, `Esc` cancels |
| `Tab` | complete a slash command or an `@` mention (fuzzy: `@tuied` finds `src/tui-editor.ts`; also `@agent-`, `@server:` and `@path#`). Typing `@` already lists the matches under the message, as `/` lists commands. The menu follows the text before the cursor |
| `Up` / `Down` *(menu open)* | move through the `/` or `@` menu; `Enter` or `Tab` puts the highlighted one in, `Esc` closes the menu until you type again |
| `Alt-P`, `Ctrl-X Ctrl-P` | expand collapsed pastes (`[#1 pasted 120 lines]`) back to their text in the draft, to read or edit them; undo folds them again |
| `Ctrl-A` / `Ctrl-E` | start / end of line |
| `Alt-B` / `Alt-F` | move a word |
| `Ctrl-W` | delete the word before the cursor |
| `Ctrl-K` / `Ctrl-U` | delete to end / start of line |
| `Ctrl-Y` | paste back what was just deleted |
| `Ctrl-X Ctrl-E`, `Ctrl-G` | open the draft in `$VISUAL`/`$EDITOR` and come back with it. The variable is run through your shell, as git does, so `code --wait` or a quoted path with spaces works; an editor that can't be started says so |
| `Ctrl-_` / `Ctrl-^` | undo / redo the last edit (on most keyboards `Ctrl-/` and `Ctrl-6`). A run of typing is one step; a paste, a delete-word or a paste-back is a step of its own |
| `Ctrl-S` | stash the draft (text, cursor and collapsed pastes) and clear the composer; `Ctrl-S` on an empty composer brings it back. The stash survives sending other messages; stashing again keeps the older one in history |
| `Ctrl-L` | repaint the screen |
| `Ctrl-O` | open the transcript viewer: the whole session full screen (also `/transcript`) |
| `Alt-T` | cycle how the model's reasoning shows (show, summary, hide), also while a turn runs |
| `Ctrl-V`, `Alt-V` | attach the image on your clipboard (`Alt-V` where the terminal keeps `Ctrl-V` for itself, as on Windows). With no image there, it says so and leaves the draft alone |
| `/image` | attach the image on your clipboard (also `/paste`), or `/image <path>` for a file; `/image clear` drops the staged images. Up to 8 can be staged; the prompt shows how many (`[2 images]`). On a model that can't see images, nothing is attached and a note says to switch models; images staged before such a switch are dropped, with a note, when the message is sent |
| drop or paste image files | a paste that is only paths to existing `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` files (quoted, with escaped spaces, or as `file://` URLs; relative to the session folder) attaches them instead of inserting the text. Dragging a file onto the terminal pastes its path, so this is how drag and drop works |
| `Esc Esc` | press twice quickly: clear the draft (`Up` brings it back); on an empty composer, open the `/rewind` list |
| `Ctrl-C` | discard the draft (`Up` brings it back; twice in a row to leave) |
| `Esc` | *while the agent works:* clear what you typed, or stop the run if nothing is typed |
| `Enter` / `Tab` | *while the agent works:* steer the running turn / queue the message for after it (see "Typing while it works") |
| `Up` | *while the agent works, on an empty line:* take the newest waiting message back to edit |
| `Ctrl-Z` | suspend Houston to your shell (macOS and Linux); `fg` brings it back with the draft as it was. Works while a turn runs too: the run is not cancelled, it carries on after `fg`. At a question Houston asks (an approval's reason, a `[y/N]`), `fg` brings the question back with what you had typed |
| `Ctrl-B` | while the agent waits on a shell command: move it to the background. The command keeps running as a background shell (`/tasks` lists it), and the agent gets its shell id at once and carries on, reading its output later. Says so when no command is running. At the prompt, `Ctrl-B` moves the cursor left as before |
| `Ctrl-D` | leave (on an empty composer) |
| `Shift-Tab` | switch approval mode (plan → ask → auto-edit → full auto → plan) |
| `?` | on an empty composer: the keys above and your own keybindings, under the prompt until the next key (in screen-reader mode, printed as plain lines) |

When you send a message, characters that draw nothing are removed first: zero-width
spaces and joiners, bidirectional override and isolate controls, and Unicode tag
characters, which can hide text you never saw in something you pasted. A dim note says
how many were removed. Joiners that belong (inside an emoji like a family, or between
letters in scripts that need them) stay. The desktop app does the same.

### Keybindings

`/keybindings` opens `~/.houston/keybindings.json` in `$VISUAL`/`$EDITOR`, creating
it the first time with every option commented out. Houston reads it at startup and
again whenever it is saved. Without the file the keys are exactly the defaults.

```json
{
  "composer": {
    "ctrl-t": "transcript",
    "ctrl-x ctrl-k": "kill-line",
    "ctrl-g": null,
    "alt-r": "command:review"
  },
  "picker": { "ctrl-j": "down", "ctrl-k": "up" },
  "transcript": { "d": "page-down", "u": "page-up" }
}
```

- **Contexts:** `composer` (the prompt), `picker` (arrow-key lists such as `/resume`
  and approvals) and `transcript` (the `Ctrl-O` viewer).
- **Keys:** `ctrl-k`, `alt-b`, `shift-tab`, `shift-enter`, `enter`, `escape`, `tab`,
  `backspace`, `up`, `ctrl-left`, `pageup`, `home`, `f1` to `f12`, and so on
  (`C-x` and `M-x` work too). Plain characters can be bound only in the transcript
  viewer; in the composer and pickers they type. Keys a terminal can't tell apart
  (`ctrl-shift-k`) are refused.
- **Chords:** keys separated by spaces, pressed one after another within a second.
  The built-in `ctrl-x ctrl-e` and `ctrl-x ctrl-p` are chords; bind both to `null` to
  free `Ctrl-X`.
- **Actions:** `null` takes a key away. `command:<name>` sends that slash command from
  the composer (a draft you were writing is stashed; `Ctrl-S` brings it back). The
  other actions are named in the file's template: in the composer `submit`,
  `newline`, `kill-line`, `history-search`, `external-edit`, `undo`, `stash`,
  `transcript`, `cycle-mode`, `shortcuts` and the rest; in pickers `up`, `down`,
  `select`, `toggle`, `cancel`; in the viewer `scroll-up`, `scroll-down`, `page-up`,
  `page-down`, `top`, `bottom`, `search`, `next-match`, `prev-match`,
  `prev-message`, `next-message`, `editor`, `close`.
- **Mistakes** are listed once when Houston starts (and again if a later save has
  different ones), then skipped: the rest of the file still applies. `//` comments and
  trailing commas are fine.
- A paste never triggers a binding, whatever it contains.

### Vim keys

`/vim` turns on modal editing in the composer and remembers it; `/vim off` goes back.

- Each prompt starts in insert mode, so typing a message never needs a mode change.
- `Esc` goes to normal mode. `Esc Esc` never clears the draft here; pressed twice while
  already in normal mode on an empty composer, it opens the `/rewind` list.
- `Ctrl-_` undoes in both modes (in normal mode it is `u`).
- The marker in front of the prompt shows the mode: `I` or `N`. Terminals that
  support it also show a bar cursor for insert and a block for normal.

**Supported in normal mode:**

- **Motions:** `h j k l w W b B e E 0 ^ $ gg G`, with counts (`3w`, `d2j`); `f F t T`
  to a character on the line, `;` and `,` to repeat the last one forward and back;
  `%` to the matching bracket
- **Insert:** `i a I A o O s`
- **Edits:** `x X D C r`
- **Operators:** `d c y > <` over any motion or text object, plus `dd cc yy >> <<`.
  `>` indents by two spaces, `<` takes up to two away
- **Text objects:** `iw aw iW aW`, `i" a" i' a'`, `i( a( i[ a[ i{ a{` (the closing
  bracket works too, as in `di)`). `ciw` changes the word under the cursor, `da"` a
  quoted string with its quotes
- **Repeat:** `.` repeats the last change, with what you typed if it went into
  insert mode (`ce` then a word, then `.` elsewhere). A count replaces the old one
  (`3.`)
- **Paste and undo:** `p`/`P`, `u`

**Visual modes:** `v` selects characters, `V` whole lines. Motions, arrows and text
objects (`viw`, `vi(`) stretch the selection, shown in reverse video, and `o` jumps
to its other end. Then `d` or `x` deletes it, `y` copies it, `c` or `s` replaces it
with what you type, and `>` or `<` shifts its lines (with a count, that many times).
`Esc`, or the same `v`/`V` again, leaves without changing anything. `.` repeats a
visual change over the same amount of text from the cursor. The marker shows `v` or
`V`.

**Not supported:** registers beyond the unnamed one, marks, macros, `:` commands,
`/` search, and blockwise visual mode.

Everything else in the composer (Enter to send, `Ctrl-R` history search,
`Ctrl-X Ctrl-E`, pasting) works the same in both modes.

### Screen-reader mode

`/screen-reader` switches the interactive terminal to plain lines that a screen reader
can follow, and remembers it; `/screen-reader off` switches back. `houston
--screen-reader` (or `HOUSTON_SCREEN_READER=1` in the environment) turns it on for one
launch. In this mode:

- **Nothing is redrawn in place.** There is no spinner. What Houston is doing is
  printed once as a line ("working", "retrying", "waiting for approval", "done in 12s").
- **Messages say who is speaking.** Your prompt is `you:`, and each stretch of reply
  starts with `houston:` (`houston, thinking:` for its reasoning). Reasoning follows
  `/thoughts`: `show` reads it as it arrives, `summary` (the default) reads one line
  per thought under that label, and `hide` reads nothing.
- **Tool calls are sentences**, such as `Using tool Read: src/app.ts`.
- **Diffs are plain lines** marked `+` and `-`, with no color or line-number gutter.
- **No color or decorative marks.** Meter bars, box lines and bullets are replaced
  with words or dropped (the context meter reads `context 40%`).
- **Choices are numbered lists.** An approval, a question, a plan or `/model` lists its
  options as `1.`, `2.` and so on: type the number and press Enter. Typing anything
  else answers in your own words (`n` and a reason at an approval, a custom answer to a
  question), and Enter on its own takes the safe choice (deny, at an approval).
- **`/resume` lists this folder's sessions by number**: type one to open it. Search
  with `/resume` and some words. Its live filter, preview, renaming, deleting and
  the all-folders view need the arrow-key picker, so they are off in this mode.
- **The composer only appends.** Typed text is echoed once and Backspace erases one
  character. Pasting several lines still lands as one message. Up and Down, `Shift-Tab`
  and `Ctrl-U` print the prompt again on a new line with the text as it now stands.
  Ctrl-R search and in-line cursor movement are off in this mode.
- **Composer keys that work here:** `Ctrl-V`/`Alt-V` and pasting or dropping image
  files attach images and say so in one line, then print the prompt again with your
  text. `Ctrl-G` (or `Ctrl-X Ctrl-E`) opens the draft in your editor. `Ctrl-Z`
  suspends to the shell, and `fg` prints the prompt again with the draft. `Esc Esc`
  clears the draft (Up brings it back), or opens `/rewind` on an empty prompt.
  `Ctrl-C` discards the draft into history too. Invisible characters are removed
  from what you send, as in the full composer.
- **Composer keys that are off here:** undo and redo (`Ctrl-_`, `Ctrl-^`) and the
  `Ctrl-S` stash, since they rewrite the line in place. Pressing them does nothing.
- **`Ctrl-O` and `/transcript` print the whole session** as plain lines, ending with
  `end of transcript`, instead of opening the full-screen viewer.
- **Typing while it works** is not drawn on screen; Enter says whether the line went to
  the running turn or was queued for after it.

It also turns on reduced motion (below). `/settings` shows whether it is on.

### Reduced motion

`/reduce-motion` holds the activity line still while a turn runs: a fixed mark instead
of the spinning one, with the elapsed time updated every few seconds instead of ten
times a second. It is remembered; `/reduce-motion off` turns the animation back on.
Setting `HOUSTON_REDUCE_MOTION=1` in the environment turns it on for that launch.
`/settings` shows whether it is on. Nothing else in the terminal animates.

## Seeing what the tools did

In the desktop app, each tool call is a row in the chat: open it to see the call's
full arguments and output.

In the terminal, while a turn runs, each tool call and its result print as one line:
what it did, what it worked on, and how it went (`· Run  npm test · exit 0 · 12s`).
Calls of one kind in a row share the line (`· Search  TODO · 4 matches, FIXME · 1 match`).
File reads fold the way the desktop folds them: a burst of reads is one
`· Read 3 files  a.ts, b.ts, c.ts` line, and a lone read shows its row and the start of
what it read. Directory listings get no line. The line prints once the result is in (the
activity line names the tool meanwhile); when something has to show first (a command's
progress, an approval, a subagent), the call's row prints first and its result goes under
it. A successful edit that ran without a prompt prints its file and line counts. In
screen-reader mode, and under `/verbose`, each call is still announced as it starts. To
see more, or less:

- **Failures show themselves.** A failed tool prints its first lines without you
  asking, so you can see why.
- **`/verbose`** shows every call (each read on its own, and directory listings) with
  each tool's full output as it runs: a shell command's output prints line by line
  while it runs (each line once), and its result then shows only its summary line.
  `/verbose off` stops it, and plain `/verbose` toggles. The choice is remembered for
  later sessions.
- **`/focus`** shows only your messages, one line per tool call (an edit with its
  `+`/`−` counts, a failure marked `✗` with its exit code), and each turn's final reply.
  The model's reasoning, what it says between tool calls, progress lines and subagents'
  working are left out; errors, approvals and questions still show. `/focus off` turns
  it off, plain `/focus` toggles, and the choice is remembered. With both on, `/focus`
  wins: its one line per call, with directory listings still left out. Nothing is lost:
  `Ctrl-O` has everything.
- **`/output`** reprints the last tool result in full, after the fact. `/output 3`
  goes three results back. Nothing extra is stored for this: the whole output was
  always kept in the conversation.
- **`Ctrl-O`** (or `/transcript`) opens the transcript viewer: the whole session full
  screen, on the terminal's alternate screen so your scrollback is left as it was. It
  shows your messages, the replies, the model's reasoning, every tool call with its
  full arguments and full output, each subagent a call ran with its task and every
  step, the receipt of what each turn ran, how runs that ended short ended, compaction
  summaries, and when each message was written. A reopened chat shows its whole
  history here. It opens at the latest message. Keys: `j`/`k` or the arrows scroll a line,
  `Space`/`b` or `PgDn`/`PgUp` a page, `g`/`G` jump to the start or end, `/` searches
  (then `n`/`N` for the next or previous hit), `{`/`}` jump to your previous or next
  message, `v` opens the transcript in `$VISUAL`/`$EDITOR` (as an owner-only temporary
  file, removed when the editor closes), and `q`, `Esc` or `Ctrl-C` close it, putting
  your draft back exactly as it was. It follows the terminal when you resize it. While
  a turn runs, `Ctrl-O` says it will open once the turn ends rather than opening.
- **`/todos`** reprints the agent's current todo list (the latest one it wrote) and
  how many items are done, since the list printed when it changed has scrolled away.
- **`/copy`** copies the last reply to the clipboard, as the model wrote it (Markdown
  and all). `/copy 2` copies the reply before it. When the reply has fenced code
  blocks, a list offers the whole reply or one block (each shown by its first line).
  It says how many characters and lines it copied. The copy goes out as an OSC 52
  request, which works over SSH where the terminal allows clipboard access; on a
  local session Houston also hands it to the system clipboard (`pbcopy` on macOS,
  `wl-copy` or `xclip` on Linux, `clip.exe` on Windows) when one is installed. In the
  desktop app, use the copy button on a reply or a code block instead.

Very long output is capped, with a note saying how much was left out. When a shell
command's output is cut in the middle, Houston saves the whole output, with
credentials masked, to a file in its data folder (`shell-output/`) and the result
names the file and its line count, so the agent can read the part it needs instead of
running the command again. Each run keeps at most 64 MB of these files, and they are
deleted after a day.

In the desktop app, a shell command shows its output in its row while it runs: the
latest lines, scrolling to follow the newest unless you scroll up to read. It's a
window onto the last 200 lines or so, with credentials masked as in the result, and it
gives way to the full result when the command finishes.

In the desktop app:

- **Expand tools / Collapse tools**, the round button at the bottom right of a chat
  that has tool rows, opens or closes every tool row at once.
- **Show tool output expanded** (Settings, Appearance) opens each tool row with its
  output or diff in view. Off by default.
- **Always show reasoning** (same place) keeps the model's reasoning open above each
  reply instead of folding it away once the reply starts. Off by default.
- **Read replies to screen readers** (same place) has a screen reader read each
  finished reply's text, and name a tool that failed, instead of only saying the
  response is ready. Off by default. Each message is its own region with a heading
  ("You", or "Houston" and the time), so a screen reader can move message to message.

In the desktop app, file paths in the transcript open the file in the Files panel's
preview: the file a tool row names (a read opens at the line it started from), a diff's
file header, a file the receipt lists as changed, and a relative link in a reply
(`[setup](docs/setup.md)`, `src/app.ts#L42`, or `src/app.ts:42` opens at that line).
The preview's **Open** button hands the file to its default app. Only files inside the
project folder open this way; web links still open in your browser. A file that can run
a program (an app, a script such as `.command`, `.sh`, `.bat` or `.exe`, a `.desktop`
launcher, or a file marked executable) is shown in its folder instead of opened, and a
link to a different kind of file (`notes.md` pointing at `run.command`) or to a folder
isn't opened at all. This applies to every **Open** in the app.

### Reasoning in the terminal

While the model thinks, the terminal shows its reasoning one of three ways:

- **summary** (the default): nothing streams; when the thought ends, one dim line
  says how long it took and how it began, like `· thought for 12s: Reading the config`.
- **show**: the reasoning streams in full, dimmed, as it arrives.
- **hide**: nothing is printed; the spinner still says Thinking.

`/thoughts show`, `/thoughts summary` or `/thoughts hide` picks one, and plain
`/thoughts` or `Alt-T` steps to the next (`Alt-T` works while a turn runs too). The
choice is remembered for later sessions. Whatever you pick, `Ctrl-O` shows every
thought in full.

## What actually ran (the receipt)

A turn that ran checks or changed files ends with a line marked **Recorded by
Houston** under the agent's last message. For example:

`No tests ran · install failed (no network) · build failed · 14 files changed`

Houston builds it from the commands it executed and the files its tools changed.
In a git repository that includes files a shell command changed (a `sed -i`, `git
apply`, a heredoc, a code generator): Houston compares `git status` and each listed
file's size and modification time before and after a command that may write, so a
read-only command like `ls` or `git log` costs nothing. Files git ignores aren't
counted, and in a very large repository where that comparison is slow, Houston stops
making it for the rest of the turn.
**The agent can't write it**, so it's what to check the agent's own summary against:
if the reply says the tests pass and the receipt says no tests ran, believe the
receipt.

### What it lists

- **Checks.** Commands that test, typecheck, build, lint, install, start a server, or
  send an HTTP request to a local server, each with its real exit code. For most test
  runners (pytest, vitest, jest, mocha, node:test, cargo, unittest) it also shows the
  passed and failed counts from the runner's own summary. When the agent prints a
  test's status with `echo` (`npm test; echo "exit=$?"`), the exit code shown is the
  one that echo printed for the test, not the echo's own, and a later part of the
  command that times out doesn't count against the test.
- **Other commands** (`ls`, `git status`) are only counted. Click the line to expand
  it.
- **Browser checks.** A page the agent looked at with `view_localhost` is listed with
  how its steps went. It counts as passed only when a check of the page
  (`expect_text` or `wait_for`) passed after the last click or keypress. Clicking
  through a flow shows it didn't break, not that it did the right thing.
- **Subagents.** Commands a writable subagent ran, each by name with its exit code and
  which subagent ran it (even an `ls`, since you didn't watch it happen), and files a
  subagent changed, marked with who changed them.
- **Your verify command**, when Houston runs it at the end of a turn.
- **Background commands:** how one ended, or that it's still running (for a dev
  server).
- **Stale checks.** A check that ran before the turn's last file change says so, since
  it may not cover the final code. When the last test run is one of these, the line
  says so too: "Tests passed (12) before the last change".
- **Skipped and dropped tests.** The line says how many tests the last run skipped.
  When the same test command runs more than once in a turn and its last run ran fewer
  tests than an earlier one, or skipped more, it says that too ("Tests passed (11,
  down from 12, 1 skipped, up from 0)") and the receipt is highlighted the way it is
  for a failure, since a deleted test or an added skip can make a failing suite look
  green.
- **Test edits to review.** Edits the agent's file tools made that loosen a test: a
  deleted test file, an added skip or focus marker (`.skip(`, `.only(`, `xit(`,
  `@pytest.mark.skip`, `t.Skip(`, `#[ignore]`), fewer assertions or fewer tests in a
  test file, a
  `package.json` test script that now always passes (`|| true`, `--passWithNoTests`), or
  a test runner config (vitest, jest, pytest) that changed which tests run. Houston
  compares each file with how it was before the turn, so a test moved to another file
  with its assertions isn't listed, and neither are new tests. When the agent is about
  to finish with one of these, it's asked once to restore the test or to explain in its
  reply why the change is right, and the receipt is highlighted. Changes made only
  through shell commands (`rm`, `sed -i`) aren't seen, and Plan mode is skipped.

### Todo items it can't back

When the agent marks a todo done that says a check ran ("Backend tests with pytest",
"Verify the build") and no passing run of that check is recorded this turn:

- the receipt lists it as marked done with nothing recorded
- the agent is told at the moment it marks it
- the todo list itself stays as the agent wrote it

A run counts only if it came after the turn's last file change. When the only passing
run came before a later edit, the receipt lists the item as marked done, checked only
before the last change, and the agent is told to run it on the final code.

Items about writing something ("Write tests for the API") never need a run behind
them.

### Before it finishes

When the agent ends a turn after changing files, Houston checks its own record of the
turn and, if something is still open, tells the agent once before it finishes:

- todo items from this turn's list that are still pending or in progress
- no test, typecheck, build, or lint run that passed after the last code change (a
  change to prose only, such as a README, doesn't need one)
- a last test run that failed
- a todo marked done that claims a check nothing backs
- test edits to review (listed above)

The agent then closes the gap or says in its reply why it can't (no test suite, a check
only you can run). It's one note per turn, built from what already ran, with no extra
commands. Nothing is sent when there is no gap, or on the turn's last step (the one
where the agent writes its summary with tools off): there is no step left to close a
gap in, so the summary stands as the answer, and the receipt still lists what it
found. The verification command is skipped on that step for the same reason. To turn
it off, clear the checkbox that starts "Before the model finishes after changing files"
in Settings > Agent Behavior > Loop control, or set `"doneEvidenceNote": false` in
settings.

### An accepted plan's progress

After you accept a plan, each turn that works on it shows how far along it is,
counting every turn since you accepted it. For example: "plan: 9 of 11 files, 1 of 3
checks passed".

- It lists the files the plan named that nothing has changed yet, and each of its
  checks: passed, ran with nothing passing, or not run yet.
- It holds across turns, so "finish the planned implementation" two turns later picks
  up where it was.
- It says "plan complete" once, and stops when a newer plan replaces it or the chat
  moves on to other work.
- If you ask to skip the checks, they show as skipped.

### Outcomes it can't tell

These show as unknown rather than passed:

- an HTTP request made without `curl -f` (so an error page still exits 0)
- a test whose exit code is hidden by what follows it (`pytest | tail`,
  `pytest; echo done`), when its output has no test summary Houston can read (a
  summary it can read decides the outcome)
- a page that loaded with nothing on it checked

### Where it lives

- It's saved with the conversation and shown again when you reopen it.
- It never goes to the model.
- Importing a conversation doesn't bring receipts along, since Houston didn't record
  those runs.
- The terminal client and headless mode print it too, `--json` includes it in the
  result line, and an HTML export shows it under the turn.
- **It costs nothing:** no extra model calls and no extra commands. It only reads
  what already ran.

## Diagrams and visuals in replies

In the desktop app, the agent can answer with pictures as well as text. In the
terminal these blocks stay code, with a line pointing at the desktop app.

### Diagrams and images

- A ` ```mermaid ` block (a flowchart, sequence, state, or entity diagram) is drawn as
  a diagram.
- An ` ```svg ` block is drawn as an image.
- Each has a Rendered/Code switch, so the source is always one click away.
- Diagrams follow the app's light or dark theme. One that doesn't parse shows the
  error above its source.
- **Safe by design:** Mermaid runs in a separate hidden window that can't reach the
  network, never in the app itself, and the result is shown as an image, so nothing
  in it can run.

### Interactive visuals

Off by default. Turn on **Run interactive visuals in the chat** in Settings
(Appearance) to let an ` ```html visual ` block run, such as a small chart with
controls or a widget to try.

- It runs in a sandboxed frame with no access to the app, no network, and no forms,
  popups, or navigation.
- It has its own process, so a misbehaving one can't freeze the chat.
- With the setting on, plain ` ```html ` blocks also get a Preview button.
- At most three run at once; the rest wait behind a Run button.

## Editing files while it works

You can keep working in your own editor while a turn runs. Your changes are never
overwritten by an older copy.

**Before the agent overwrites or edits a file, Houston checks two things:**

1. the agent has read the file in this conversation
2. the file still says what the agent last saw

If you changed it in the meantime (or a shell command, a formatter, or a subagent
did), the write is refused and the agent reads the file again first.

- Creating a new file needs no read.
- Reads carry over between messages of one conversation for files nobody has changed
  since. After the app restarts, or once a read has been compacted out of the
  conversation, the agent reads a file again before changing it.
- Changes Houston makes on the agent's behalf right after a write (format-on-save, a
  PostToolUse hook) don't count as yours.

**Precise edits.** The agent sees files with line numbers, so it can cite exact lines
and page through a large file by them.

- When an edit lands somewhere the agent didn't spell out exactly (its snippet had
  drifted from the file, or carried copied line numbers), the result shows the edited
  lines so it can check them.
- An edit whose snippet matches nothing points the agent at the closest part of the
  file instead of only failing.

**Whole-file rewrites.** When the agent overwrites a file of 200 or more lines, the
result tells it how many lines changed and how many were removed, and warns it when
more than 30% of the file is gone. A rewrite that puts a placeholder such as
`// ... existing code ...` or `# rest unchanged` where real code was is refused, since
the code it stands for would be deleted; the agent writes the whole file or edits just
the part it means to change.

## Code intelligence (language servers)

When a language server for the project's language is installed, Houston uses it the
way an editor would: to check the agent's edits, and to give the agent type-aware
navigation. It's on by default whenever a server is installed.

### Checking edits

After the agent writes a file a server covers, the tool result lists the errors the
edit introduced (and up to five new warnings), so the agent can fix them in the same
turn.

- Problems the file already had before the edit are left out.
- A clean edit adds nothing.
- The first check in a conversation starts the server (a large project can take
  several seconds to load). After that, files the agent reads are opened in the
  running server in the background, so later checks are usually quick.

**Diagnostics on save** (Settings > **Tools**) picks what runs after an edit:

- the language server, when one covers the file (the default)
- the language server, or else a fast checker (`eslint`, `ruff`/`pyflakes`, `gofmt`)
  for other files
- no check at all

Checkers and formatters come from the project first: each folder's
`node_modules/.bin`, then its `.venv` or `venv`, then the virtualenv you activated
(`$VIRTUAL_ENV`), and only then your PATH, so the versions the project pins are the
ones that run. The Python language server is pointed at the project's virtualenv
interpreter too, so its imports resolve.

### Navigation tools

These are offered only when a server is installed for a language the project uses,
so a project without one pays nothing for them.

| Tool | Gives the agent |
| --- | --- |
| `lsp_definition` | where a symbol is defined (following imports through to the declaration) |
| `lsp_references` | every real use of a symbol across the project |
| `lsp_hover` | a symbol's type, signature, and documentation |
| `lsp_document_symbols` | a file's outline |
| `lsp_workspace_symbols` | symbols by name across the project |
| `lsp_rename` | renames a symbol everywhere it's used |

- **Read-only and fast.** All but `lsp_rename` are read-only, need no approval, and
  run in parallel with other reads.
- **Contained.** Results never include files outside the project, and lines from
  credential files aren't quoted.
- **Renames are ordinary patches.** The server's edits are applied as one
  `apply_patch`, so a rename asks for approval like any patch (with a diff of every
  file), follows your `apply_patch` permission rules file by file, and is undone by
  **Revert** like any other change. A rename that would touch a file outside the
  project, or create, move, or delete files, is refused.

### Supported servers

None are bundled; install the ones you want.

| Language | Server |
| --- | --- |
| TypeScript, JavaScript | `typescript-language-server` or `vtsls` (a copy in the project's `node_modules/.bin` is preferred over one on `PATH`) |
| Python | `pyright-langserver` (from `pyright`) or `basedpyright-langserver` |
| Go | `gopls` |
| Rust | `rust-analyzer` |
| C, C++ | `clangd` |

**Adding others.** In Settings > **Tools** > **Language servers**, add a JSON list of
`{ "id", "command", "extensions" }` entries (plus optional `args`, `languageId`,
`rootMarkers`). Reusing a built-in id (`typescript`, `python`, `go`, `rust`,
`clangd`) replaces it.

**What's installed:** Settings > Tools > **Optional integrations** and `/doctor` both
show it. There, each missing integration (`gh`, ripgrep, a formatter, or a language
server) that a package manager on this machine can install has an **Install** button:
it opens the terminal with the install command typed in (for example
`brew install gh`, `winget install --id GitHub.cli -e`, or
`npm install -g typescript-language-server typescript`) but not run. Check it and press
Enter to run it.

### How servers run

- They start on demand, one per language and project, are reused across turns, and
  stop after ten idle minutes or when Houston quits.
- They run in the same sandbox as shell commands, with no network.
- With no network, a server can't download the project's dependencies, so Go and
  Rust servers read them from your own caches: your Go module cache (`GOMODCACHE`, or
  `~/go/pkg/mod`) and your Cargo home (`CARGO_HOME`, or `~/.cargo`), the ones your
  own builds fill. They can read them but not change them. If a dependency isn't
  there, the agent is told which, and `/doctor` warns; run `go mod download` or
  `cargo fetch` in the project yourself, and Houston restarts the server once
  they're there.
- A server can run code from the project (a TypeScript plugin named in
  `tsconfig.json`, a Rust build script). So on a host where the sandbox can't confine
  it, servers stay off unless you set **Run language servers** to **Always**.
  **Never** turns them off everywhere.
- Setting `HOUSTON_LSP=off` in the environment also turns them off for that process.

## Typing while it works (steering)

You don't have to wait for a turn to finish before saying the next thing. Type while
the agent works, press `Enter`, and your message goes to the turn that's running.

**Why it helps.** The agent reads your message before its next step, so "no, use YAML
instead" changes what happens next rather than arriving after the work is done. It's
the middle ground between two bad options: interrupting throws away the turn's work
and its context, and waiting lets the agent keep building on the wrong thing.

- **Honest timing.** Houston prints `· steering: …` at the moment the message actually
  reaches the model, not when you pressed `Enter`. Until then it has changed nothing.
- **Part of the conversation.** A steered message appears in the transcript and is
  remembered like anything else you said.

### In the desktop app

- `Enter` steers the running turn.
- `⌘+Enter` (`Ctrl+Enter` on Windows and Linux) **queues** the message instead, to be
  sent as the next turn when this one finishes.
- While a run is going, the message box says so, and the **Steer** button sits where
  Send normally is, with **Queue** beside it.
- A steered message is labelled **Steered** in the transcript.
- Until it reaches the model, it waits as a chip above the message box, marked with
  the steer icon. Its × takes it back.

### In the terminal

- What you type shows on the activity line under the spinner. `Enter` steers the
  running turn; `Tab` **queues** the message instead, to be sent as the next turn when
  this one finishes.
- `Shift-Enter`, `Alt-Enter` or `Ctrl-J` adds a line break, and a pasted block keeps
  its lines, so a follow-up can be several lines long. On the activity line a line
  break shows as `↵`.
- Each message still waiting is listed under the activity line: `steering next:` until
  it reaches the model, `queued:` until the turn ends. `Up` on an empty line takes the
  newest one back into what you are typing, to edit or drop; a steer the model has
  already read stays where it is.
- `/queue` lists the queued messages, numbered, and works while the turn runs:
  `/queue drop <n>` removes one, `/queue send <n>` sends one to the turn now (it shows
  as `steering next:` until the model reads it), and `/queue clear` removes them all. A
  `/command` can't go into a running turn: it stays queued and runs once the turn ends.
- In screen-reader mode nothing is drawn under the activity line: each message is
  announced once as it is sent or queued, `Up` says what it took back, and `/queue`
  prints the list.

### Special cases

- **The agent asked you something.** While it waits on a question, `Enter` answers the
  question instead (the box says so), since the agent can't read anything else until
  it has your answer.
- **Long messages.** A message longer than a steer allows (2,000 characters) is queued
  for after the run instead of being cut.
- **Commands.** A `/command` or a `# rule` typed mid-run is run or saved, never sent to
  the model as text. In the terminal it runs once the turn ends. In the desktop app it
  runs right away (switching the approval mode applies to the running turn), except
  `/compact`, which waits until the turn ends.

### Your message is never dropped

- **The turn finished first** (you typed as the agent was wrapping up): the message is
  sent as the next one automatically, with no second `Enter`. Several such messages go
  together as one.
- **The turn ended another way** (you pressed Stop, the provider failed after its
  retries, the turn hit its step limit): the message stays as a queued chip to send or
  clear.
- **Restarts:** queued messages are saved with the chat, so quitting or restarting
  Houston keeps them. In the terminal, messages still waiting when Houston quits come
  back in the prompt the next time you open the chat, to edit or send.
- **Terminal interrupts:** a message typed before you interrupt a turn is put back in
  the prompt for you to edit or send.

### Stopping

- `Esc` clears what you've typed. On an empty line, `Esc` stops the run (so does
  `Ctrl-C`).
- Stopping a run also drops anything still waiting, since those messages were
  follow-ups to work you just threw away.

## How long a turn runs

A turn has a **step budget**: 40 by default, where each model reply is one step. Near
the end, the agent is told to wrap up. It finishes the edit in hand or summarizes
what's left instead of being cut off, and you say "continue" to pick it up.

### Productive turns keep going

A turn that's plainly making progress gets another round of steps instead of the
wrap-up, and the transcript says so. It counts as productive when, among its recent
steps, either:

- several edited files successfully, or
- most turned up something new (a file it hadn't read, a search or command it hadn't
  run)

and it hasn't been caught looping. Going back over calls it already made doesn't
count, and neither does an edit that puts a file back to a version it already had.
Putting a file back the way the turn found it (taking out a temporary debug line)
isn't a revert, and neither is an edit that leaves a file unchanged.

### Getting caught in a loop

Houston watches for an agent that is going in circles:

- making the same call again and again, or re-reading the same files with nothing
  changed in between
- hitting the same error over and over, including an edit that keeps missing
- rerunning a command (a test suite, a build) that keeps failing the same way while
  it tweaks things in between
- editing a file back and forth between the same versions (returning it to how the
  turn found it doesn't count)

The first time, it tells the agent to change approach. If the loop continues, the
turn ends: the agent gets one last step with tools off to tell you what it tried and
what keeps going wrong, and the transcript notes that it stopped for repeating
itself.

Separately, an agent that has made 20 rounds of tool calls without writing anything to
you or changing a file is asked to stop and give you a short update: what it has
found, what it thinks is going on, and what it will check next. If something in the
project keeps getting in its way (a command that fails however it's run, a repository
git can't open), it's asked to say so and ask you rather than keep trying variations.
This never ends the turn; the agent carries on after the update.

This continues up to a **hard limit** (200 steps by default), so a big job such as
scaffolding a new project, or a long debugging session, finishes in one go. Stopping
the run works as usual at any point.

**Settings:** Settings > Agent Behavior > Loop control has the per-turn step count,
the keep-going-while-productive switch, and the hard limit. If you had already set
your own step count, it stays a hard stop until you turn the switch on.

**Checking the work when it finishes.** Loop control also has an opt-in verification
command that runs when the agent stops after changing files, with a failure sent back
for a bounded fix-up. Changes made through shell commands count too (a `sed -i`, a
heredoc, `git apply`, a code generator): in a git repository, Houston notes the files
each such command changed (see the receipt above) and also compares the working tree
at the end of the turn with how it was when the turn started, so a read-only command
like `ls` or `git log` doesn't trigger a check. Outside a git repository, only the
agent's own file edits do. With a project open, Houston suggests one from the project's
files under the field: the `typecheck` and `test` scripts in `package.json` (run with
npm, pnpm, yarn, or bun by lockfile), `cargo test`, `go test ./...`, or `pytest`.
**Use this command** fills the field; it doesn't turn verification on.

With verification on and the field left empty, Houston uses the command it would
suggest, but only in Full auto, where shell commands already run without asking. It
says which command it is using the first time it runs one in a turn. That command
gets network access only if you allowed the agent's own shell commands to use the
network. It also runs only where shell commands are sandboxed: on a computer without
the OS sandbox (Windows, or Linux without bubblewrap) Houston skips it and says so,
unless you chose **Allow for this chat** on an unsandboxed command earlier in the chat. In the
other modes an empty field still means nothing runs.

A command you set yourself runs the project's scripts, which the agent can edit, so it
gets network exactly when the agent's own shell commands do. After any verification
command, Houston checks the repository's git hooks and settings the same way it does
after the agent's shell commands (see "Git hooks and settings"), and asks you to keep or undo
anything that could run programs outside the sandbox (a run with nobody to ask undoes it).

### Watching a running turn

- **Desktop:** the status bar shows how long the turn has run and the output tokens
  it has produced so far ("1m 5s · 2.4k tokens"). The count is estimated from the
  text while a reply streams and replaced by the provider's own figure when each reply
  finishes. A tool call that takes longer than a second shows its own running time on
  its row.
- **Terminal:** the spinner line shows the same running time and output tokens
  ("1m 5s · 2.4k tokens"), counted the same way.
- **Notices read the same everywhere.** A retry ("Connection issue, retrying (2/6): ..."),
  a model fallback, a compaction, a verification result and a missing runtime are
  worded alike in the desktop app, the terminal, `houston -p` and editors.

### Long replies

A single reply also has an output limit.

- When a reply is cut off there, the agent picks it up exactly where it stopped (up to
  three times in a row) instead of leaving a half-finished answer. The transcript
  notes each time.
- A tool call the limit cut off is never run on partial input. It's answered as "not
  run", and the agent redoes the work in smaller pieces.
- Either way, later replies in the turn ask for the model's full output allowance
  where Houston knows it.

## Undoing a turn, and seeing what changed

| Command | Does |
| --- | --- |
| `/undo` | puts back the files the last turn changed |
| `/redo` | re-applies them |
| `/changes` (or `/diff`) | summarizes everything different in the working tree: each file with its status and lines gained and lost, plus a total |
| `/changes turn`, `/changes chat` | *terminal:* the same list for what the chat's latest turn, or the whole chat, changed (the Changes view's other two scopes) |
| `/changes [turn\|chat] <path>` | *terminal:* that file's diff in the scope, with real line numbers and the changed words marked (long diffs stop after 200 lines) |
| `/changes [turn\|chat] revert <path>` | *terminal:* shows the file's diff, asks `[y/N]`, and on a yes puts it back, as the Changes view's **Revert** does |
| `/diff last [n]` | *terminal:* shows the diff of this session's last edit, or the one `n` edits back |

- **Edits you didn't approve one by one still show up.** In the terminal, an edit that
  lands without a prompt (auto-edit, full auto, or a saved rule) prints one line naming
  each file with its lines added and removed, like `✎ src/app.ts +12 -3`, and
  `/diff last` shows the whole diff.
- **Nothing to set up.** Houston snapshots every write before it happens.
- **Best with auto-approve modes**, where edits land without a prompt: "that was
  wrong, put it back" is one word rather than a hand revert.
- **Limits.** `/undo` covers the last turn's file writes only. It doesn't undo shell
  commands, and it doesn't touch git history.
- `/changes` is the natural question after a long autonomous run.
- **Reverting from the terminal.** `/changes revert <path>` discards the file's uncommitted
  changes (or deletes it, if git doesn't have it yet); with `turn` or `chat` it puts the file
  back as it was before that turn or chat. Anything but `y` keeps the file. A file that
  changed again after the diff was shown is refused, so a revert never discards what you
  didn't see, and the revert waits while the chat's run is going. A path can be a unique
  end of one (`/changes app.ts`); write `./turn` for a file named like a scope.

### The Changes view (desktop app)

The **Changes** button in the title bar, `/changes`, the composer bar's file count, and
**View > Show Changes** open a **Changes** tab in the right-hand side panel, beside
Preview and Background tasks. The button closes it again. Pick a scope at the top:

| Scope | Shows |
| --- | --- |
| **This turn** | what the chat's latest turn changed, against the files before that turn |
| **This chat** | what every turn of the chat changed, against the files before the first of them |
| **Working tree** | every uncommitted change in the project, tracked and untracked, from git. When the project folder is a subfolder of a repository, only changes inside that folder are listed |

The two chat scopes come from the snapshots Houston takes before each write, so they
work in a folder without git too; a turn cut by a rewind is left out, and very old
snapshots are cleared over time (the view says when). The view remembers the scope you
picked.

- **Reading diffs.** Syntax colouring by file type, real line numbers, changed words
  marked, and a **Side by side** toggle that puts the old lines beside the new. A long
  change shows its first 300 lines; **Show more** reveals the rest 300 at a time.
  **Show more lines above** and **below** a change read the file as it is now and add
  the unchanged lines around it, 20 at a time (not for a deleted file, or one that
  changed since the view loaded: refresh first).
- **Open** a file in its default app with the arrow button on its row.
- **Revert** a whole file with the button on its row, or one change inside an edited
  file with **Revert** on that change. Each asks first. In **Working tree**, a file goes
  back to its last commit (a new file is deleted); in the chat scopes, it goes back to
  how it was before the turn or chat (a file the chat created is deleted). A revert is
  refused when the file changed since the list was read, and while the chat is running.
- **Comment on lines.** Click a line (or its line number) to leave a comment on it;
  `Cmd+Enter` (`Ctrl+Enter`) saves and `Esc` cancels. Comments wait under their lines,
  can be edited or deleted, and stay while you switch scope, close the view or open
  another chat. A comment whose line no longer holds the code it was left on (a
  refresh moved or changed it), or that isn't in the current view, is listed below
  the diff instead, where it can still be edited, deleted, or sent. **Send N comments to the agent** sends them all as one message naming
  each file, line and the code on it; the chat shows it as "N review comments", with
  the full text one click away. **Discard** asks before dropping them.

### Shipping changes (desktop app)

When the working tree has changes, the bar above the composer and the Changes view
offer one button that fits the repository:

| Button | When |
| --- | --- |
| **Create PR** | it has commits and a GitHub remote (github.com, or a GitHub Enterprise host your `gh` is signed in to) |
| **Publish to GitHub** | it has no remote yet (commit, create the repository, push) |
| **Push first commit** | a remote exists but nothing is committed |
| **Commit & push** | the remote isn't on GitHub |

Each one hands the work to the agent as a normal turn, so every git and network step
goes through your approvals.

### Committing and pushing yourself (desktop app)

The Changes view also has a commit form, for when you'd rather not spend an agent turn:

- **Commit message**, with **Suggest message**, which asks the chat's model (or your
  default model in a new chat) to describe the uncommitted changes, the way a chat gets
  its title. The diff goes to that model's provider, with the contents of credential
  files (such as `.env` or a private key) left out and secret-looking values masked.
  Edit the suggestion as you like.
- **Commit** stages every change and commits it (`Cmd+Enter` / `Ctrl+Enter` in the
  message box). When the project folder is below the repository root (one package of
  a monorepo), only changes under that folder are staged and committed, the ones the
  Changes view lists. The message is kept as written, `#` lines included. The
  repository's own git hooks do not run. While a merge, rebase,
  cherry-pick, or revert is in progress, Commit is refused: resolve the conflicts and
  finish the operation in a terminal first.
- **Push** sends the branch's new commits to the branch of the same name on its
  remote; on a first push it reads **Publish branch** and sets the upstream on the
  repository's remote. A branch made from another one (`git switch -c feat
  origin/main`) is pushed as `feat`, never onto `main`, and its upstream becomes
  `origin/feat`. If ssh would need to ask something (an unknown host key, a key
  passphrase), the push fails instead of waiting. It pushes to network remotes only
  (https, ssh, git): a remote whose push URL is a folder on this computer, a
  `file://` URL, or an `ext::` / `fd::` transport is refused, since that push would
  run git in that folder with its hooks. Submodules are never pushed along with it.

Houston refuses to commit or push when the repository's own git config names a program
git would run for it (a signing program, an ssh command, a credential helper, an
include, a remote helper, or an alternate-refs command) or pushes submodules too, or
when that config can't be read in full: use a terminal there. It also won't commit in
a repository whose own config defines a git filter (as git-crypt, transcrypt, or
`git lfs install --local` set up), since Houston doesn't run it and the files would
be stored unfiltered, and won't push from a repository that uses Git LFS, whose upload
runs from a hook Houston doesn't run. Your global git config (identity, signing, credentials)
applies as usual. **Create PR** stays a hand-off to the agent.

**Pull request chip.** When the chat's branch has a pull request on GitHub, a chip at
the top of the message box shows its number, state (Open, Draft, Merged, Closed) and
checks (passed, running, failing); click it to open the PR in your browser. It needs
the GitHub CLI (`gh`) installed and signed in, and a GitHub remote. It refreshes when
the window regains focus, when a turn ends, and every few minutes.

### Committing, pushing, and pull requests in the terminal

The terminal has the same actions as commands, run by the same code with the same
refusals (no repository hooks, no repository config that runs a program, no commit
mid-merge, network remotes only):

| Command | Does |
| --- | --- |
| `/commit [message]` | lists the files, shows the message, asks `[y/N]`, then stages every change under the session's folder and commits it (the list says so when it leaves out untracked files the commit includes). With no message, the chat's model suggests one first (as **Suggest message** does); you still confirm it |
| `/push` | pushes the branch's new commits, or publishes the branch on a first push, as **Push** does |
| `/ship` | sends the agent the request the shipping button would (**Create PR**, **Publish to GitHub**, **Push first commit**, or **Commit & push**, whichever fits), shown as that action |
| `/pr` | the branch's pull request: number, state, link, and its checks, each listed with failures first. Needs `gh` signed in and a GitHub remote |

A command of your own with one of these names (in `.houston/commands`) runs instead of
the built-in.

### Prompts Houston writes for you

`/review`, `/init`, `/agent`, the shipping buttons, and a session another chat handed off
each send the agent a detailed prompt. The chat shows what you did (for example
"/review" or "Create PR") instead of that prompt. Open **Instructions sent to the
agent** under it to read the exact text. The terminal prints a one-line summary in
its place.

## Rewinding to an earlier message

Rewind takes a chat back to just before one of your earlier messages. You choose what
goes back:

| Choice | Messages | Files |
| --- | --- | --- |
| **Conversation and code** (default) | removes that message and everything after it | puts back the files the agent changed from that turn on |
| **Conversation only** | removed | stay as they are |
| **Code only** | the chat stays | put back |

### In the desktop app

- Hover one of your messages and click the rewind button for these choices, or
  right-click the message.
- Or press `Esc` twice in an empty composer (or type `/rewind`) to pick the message
  from a list.
- A confirmation shows how many messages and files are affected before anything
  changes.
- After a conversation rewind, the message you rewound to is back in the composer to
  send again or change.
- **Edit and resend** (same menu) puts a message in the composer for editing. Sending
  it rewinds to that message first (conversation and code by default, or conversation
  only), then sends the new text, so the agent re-runs from there.
- **Retry** on the last reply (its hover button, or right-click it) sends your last
  message again for a new reply, even after a turn that succeeded. The old reply is
  rewound out of the conversation first (conversation only: files the turn changed stay
  as they are), so the new reply replaces it.

### In the terminal

`/rewind` (or `Esc` twice on an empty composer) lists your messages by number, asks
which one and what to rewind, shows the same summary, and asks you to confirm.

`/rewind 3 code` skips the questions for message 3. The modes are `both`,
`conversation`, and `code`. After a conversation rewind, the message you rewound to
is back in the prompt to edit or send again.

The terminal's list also offers three more things to do from the message you picked:

- **Summarize from here** replaces that message and everything after it with a
  summary, and **Summarize up to here** replaces everything before it. It is the
  `/compact` summarizer, and it asks what the summary should keep in detail (Enter for
  nothing in particular). Files stay as they are, and `/rewind undo` brings the
  original messages back. `/rewind 3 summarize` and `/rewind 3 before` skip the list.
- **Fork from here** (`/rewind 3 fork`) is `/fork 3` (above): a new chat holding the
  conversation before that message, with the message back in the prompt to edit or
  send, as the desktop's **Fork from here** does. The chat you were in stays as it is.

### Things to know

- **Your edits are safe.** A file is put back only while it still holds what the agent
  wrote. A file you (or anything else) changed since is left as it is and listed.
- **Created and deleted files.** Files the rewound turns created are deleted, and
  files they deleted come back.
- **Shell commands aren't snapshotted.** A rewind can't undo what `run_shell` did:
  installed packages, generated files, git commits, deleted files.
- **Undo a rewind** with **Undo rewind** (desktop) or `/rewind undo` (terminal). It
  reverses the latest rewind, messages and files both, until you send another
  message.
- **Not mid-turn.** Rewind is unavailable while a turn is running; stop it first.
- **History depth.** Houston keeps snapshots for the most recent 200 turns across all
  chats. A turn older than that can't have its files put back, and the confirmation
  says so.

## Being told when it needs you

A long run can stop on an approval, a question, or a plan, and then it's just
waiting. The interactive terminal tells you, two ways:

- **The tab title** always shows the state: what it's doing, that it needs approval,
  or that it's idle, with the chat's title (from its first message, a generated one,
  `--name`, or `/rename`) and the project name so you can tell sessions apart. It's
  ambient, never interruptive.
- **Progress for the terminal itself.** While a turn runs, Houston tells the terminal
  so a tab, taskbar button or session list can show it: a busy indicator (OSC 9;4) on
  Windows Terminal, Ghostty, WezTerm, ConEmu and iTerm2 3.6 or later, and the
  working, waiting, done or error state (OSC 7501) to any terminal that reads it. A
  failed turn shows the error state. Not sent inside tmux or screen, nor in
  screen-reader mode. Set `/config progress` (or `"tuiProgress"` in settings.json) to
  `off` to stop it, or to `passthrough` to send it through tmux (with tmux's
  `allow-passthrough` on).
- **A bell and a notification** fire when a run needs you or finishes, but only when
  you've switched away from the terminal. (Houston asks the terminal to report focus.
  If your terminal doesn't, they fire either way rather than staying silent.)

**What rings:** needing approval, needing an answer, a plan awaiting a verdict, an
error, a finished turn, and a pull request opened or merged. Ordinary progress is
quiet, and stopping a run yourself never pings you (you're obviously there).

- **One reminder.** If a turn finishes while you're away and you still haven't typed
  anything a minute later, it sends one more: "Houston is waiting for your next
  message". Typing or coming back to the window cancels it, and it fires at most once
  per turn.
- Notifications use the terminal's own channel, so they need no extra tools. Not every
  terminal supports them; the bell works everywhere.

**Choosing the signals.** `/notify` shows the current mode, and `/notify <mode>`
changes it and remembers it. `/settings` shows it too.

| Mode | Sends |
| --- | --- |
| `auto` | the bell and the terminal's notification (the default) |
| `osc` | the terminal's notification only, no bell |
| `bell` | the bell only |
| `off` | neither; the window title still updates |

Until you pick a mode, turning off notifications in the desktop app's Settings means
`off` here too.

**In the desktop app**, a native notification fires for the same events while
Houston isn't the focused window, and clicking it opens that chat. Settings >
General > Notifications can also **play a sound**: a short rising chime when a turn
finishes (or fails), and a soft double knock when the agent needs your input (an
approval, a question, a plan to review, or a server's form). Sounds are off by
default, play only while Houston isn't the focused window, and work independently of
notifications. Turning the setting on plays the chime once so you know what to
expect.

The same page has **Send test notification**, which shows one right away even while
Houston is focused. On macOS the system asks once whether Houston may notify, the
first time it shows one, so this is a way to answer that while you're watching. On
macOS and Windows, **Open system notification settings** opens the system page where
Houston's notifications can be allowed, in case nothing appeared.

## How hard the model thinks (/reasoning)

| Command | Does |
| --- | --- |
| `/reasoning` | shows the current chat's thinking effort |
| `/reasoning high` (or `off`, `low`, `medium`, `xhigh`) | sets it for this chat |
| `/reasoning high --default` | also makes it the default for new chats |

- **Default: `high`**, since coding and long multi-step work gain the most from deeper
  thinking.
- **Turn it down** (`medium`, `low`, or `off`) for quick questions or to save money.
  More thinking costs more tokens and takes longer per step.
- **Every reasoning model.** It applies to every model that supports reasoning. When
  the model you're on doesn't, Houston says so plainly, since a setting that silently
  does nothing looks like a bug.
- **Desktop app:** the same setting is in the reasoning menu next to the model picker.
  Changing it while the agent works applies from its next step.

### One turn at full depth (ultrathink)

Type `ultrathink` anywhere in a message to run that one turn at the highest reasoning
level (`xhigh`, or `high` on a model without that tier), whatever the chat is set to.
Houston also tells the model you asked for deeper reasoning, so the request still
reaches a model with no higher level to move to.

- **One turn only.** The chat's own setting and your default are not changed, and the
  next message runs at the chat's level again.
- **While the agent works.** Sent mid-turn, it raises the rest of that turn.
- **Using the word, not mentioning it.** A quoted "ultrathink", the word in code, or
  the word inside a file name, path, or flag does nothing.
- **What you see.** While the word is in your draft, a line under it says what it will
  do: raise this turn, nothing new because the chat is already at the highest level,
  or nothing to raise because the model has no reasoning level. The word itself is
  also coloured, in the desktop app and the terminal, when it will raise the turn.
  On a model whose top level is `high`, a chat already at `high` counts as already at
  the highest level.
- **Cost.** A higher level uses more tokens and takes longer per step. With Claude
  models, changing the level for a turn also means that turn's request does not reuse
  the cached conversation.

## What a session cost (/cost)

`/cost` breaks the session down by model:

- tokens in and out
- how many input tokens were served from the prompt cache
- the dollar cost, with a total when more than one model billed

Subagents and reviews often run on a different (cheaper) model, so they're listed
separately rather than folded into the main one.

Under the model rows, `/cost` lists what each subagent in the chat spent (tokens and
cost, most expensive first, the first eight by name and the rest summed in one row).
Those tokens are already counted in their model's row; the list says which agent spent
them.

In the desktop app, the usage chip in the control bar shows how full the context is
(a small bar and "used/maximum") and the chat's cost so far (output tokens for a
model with no known price). Clicking it opens the same breakdown, which also lists
what each subagent spent (already counted in its model's row). The status bar at the
bottom shows the git branch the chat's folder has checked out and the approval mode.

**Watch the cached count** on a long session. Those tokens are real context, but they
bill far below the base input rate, so a big number there is why a long conversation
costs less than its token count suggests.

**A model with no known price** (most local models, and hosts that list none) shows
"cost unknown" in the terminal and headless output rather than $0.00, and "$1.23 +
unknown" when only part of the session was priced. Headless `--json` sets
`costUnknown: true` on the result line.

### Limiting what a turn costs

Two settings under Settings → *Agent Behavior* → *Loop control* cap spending per turn
(one run of the agent, subagents and provider-run searches included):

- **Cost reminder** (`costCeilingUsd`): once the estimate crosses it, the model is told
  once to wrap up. It can ignore that.
- **Cost limit** (`maxCostUsd`, or `--max-cost` for one headless run): once the estimate
  reaches it, the next step is the last. Tools are off for it, the model summarizes
  what it finished and what is left, and the turn stops with "Reached the cost limit".
  Send a message to continue. With no lower reminder set, the reminder fires at 80% of
  the limit. Cost is checked between steps, so the step that crosses the limit still
  finishes and a turn can end slightly above it.

Both use Houston's estimate, not the provider's bill. A model with no known price
counts as nothing toward either, so the limit can't hold it: Houston says so once per
turn when that happens.

### What fills the context (/context)

`/context` shows what the most recent request sent to the model was made of:

- **Houston's instructions:** the system prompt Houston writes
- **Tool definitions:** the built-in tools and any MCP server tools offered
- **Project instructions:** rules files such as `AGENTS.md`, and your own prompt addition
- **Memories:** the index of saved memories
- **Conversation:** your messages, the replies, tool calls and summaries
- **Tool results:** file contents, command output and search results

Each part is an estimate (about four characters per token), so treat the figures as
approximate. The total is the size the provider measured, when it reports one, against
the model's context window. In the desktop app, `/context` opens the panel behind the
usage chip under the message box, and clicking the chip opens it too. Large tool
results are usually what compaction trims first.

### Usage across chats (/usage)

In the desktop app, `/usage` (or **Show usage and spend** in the command palette)
opens a panel built from the chats saved on this computer. Nothing is sent anywhere.

- **Per day:** the last 30 days, with replies, tokens in and out, and estimated cost.
- **Per project:** every project folder (a worktree counts under its repository),
  all time, with its chats, tokens and cost.
- **Undated spend:** subagents, reviews, and chats saved before replies recorded
  their own usage count toward projects and the all-time total, but not toward a day.
  The panel says how much that is.
- **Cost reminder:** the same setting as Settings > Agent Behavior > Loop control.
  When one turn has cost more than the amount, Houston tells the agent to wrap up and
  summarize. It is a reminder, not a hard stop. 0 turns it off.

Costs are estimates from each model's list price.

In the terminal, `/usage` prints the same report as a compact table: the last 7 days
(one row a day, with cost, replies, and tokens in and out), the top 5 projects of all
time, and totals for the last 7 days, the last 30 days, and all time, plus the undated
spend. It ends with the rate limits each provider reported this session (requests and
tokens left, and when the window refills). The cost reminder is set with
`costCeilingUsd` in settings.json there.

### Loop scorecard (/scorecard)

The loop scorecard shows how each model has behaved across your chats. Houston works it
out on this computer from the chats saved here, and nothing is sent anywhere. To count
the failure signals below it reads the chats themselves, including their text and tool
results, but it only ever shows counts, never anything from a chat.

For each model:

- **Runs and averages:** the chats it ran in, average steps and tool calls per run,
  total and per-run estimated cost, output tokens, and the tools it used most. Each
  reply counts toward the model that actually wrote it, so a chat you switched models
  in is split between them.
- **Clean finish:** how often a chat's latest run finished on its own, rather than
  failing, being stopped, hitting a limit, or being cut off. A model you switched away
  from mid-chat may have no chat's latest run to rate, and then shows "–".
- **Stopped short:** every run that ended other than by finishing, by why: failed,
  stopped, step limit, output limit, stalled, or cost limit. These come from the record
  each run saves of why it stopped, so they are exact (chats from older versions of
  Houston may not have one).
- **Failure signals:** signs worth a look, found by reading the chats:
  - **no reply:** a run that ended before the model replied at all.
  - **malformed tool calls:** a tool call refused for invalid arguments or an empty edit.
  - **repeated errors:** the same tool failing the same way for the third time in a chat.
    For a command, that means the same command with the same output; a command that
    exits with an error code but prints nothing (a search with no match, say) isn't
    counted as failing.
  - **tool calls as text:** a reply that wrote a tool call out as text instead of making
    it. Code a reply quotes on purpose, such as an example of a call, isn't counted.
  - **silent ends:** a turn that ended on a tool result with no closing message. Chats
    saved by older versions of Houston, which didn't record every stop, are left out.
  - **question bursts:** a turn that asked you three or more questions before changing
    any file.
  - **unchecked todos:** a todo marked done whose check (tests, a build) never passed.
  - **loosened tests:** a turn that deleted, skipped, or weakened a test.

The signals are heuristics: use them to spot a trend or to find a chat worth opening,
not as a score. The chat's latest turn is left out of the turn-shape checks, since it may
still be running. Figures are approximate.

Every saved reply also records the version of Houston's own instructions that wrote
it, the reasoning effort it asked for, and the Houston version, so a change in
behavior can be traced to a prompt change, an effort change, or an upgrade. To compare
prompt versions, tick **Split each model by prompt version** in the desktop panel, or
run `/scorecard prompts` in the terminal: each model then gets a row per version
(replies saved before Houston recorded one share a "before prompt ids" row, and chats
with no reply yet share a "no reply yet" row).

In the desktop app the scorecard opens from Settings > Providers & Models > **Open
loop scorecard**; in the terminal, `/scorecard` prints it.

## Version and updates

- **See your version:** the interactive terminal shows it in the startup banner, and
  `houston -v` prints it.
- **Update notices:** once a day, Houston quietly checks for a newer release. If there
  is one, it prints a short notice the next time it draws a prompt, with the command
  that upgrades this copy, such as `brew update && brew upgrade houston`,
  `npm i -g @houston-code/cli@latest`, or re-running the install script (or the
  download link when it can't tell how Houston was installed).
- **One-shot runs:** a `-p` run prints the same notice on stderr after its answer, only
  when stderr is a terminal, and never in CI or with `--json`.
- **Never in the way:** the check never blocks startup or delays a run. A failed check
  (offline, timed out, rate limited) is silent, keeps the last known result, and is
  retried after an hour.
- **Turn it off:** set `HOUSTON_NO_UPDATE_CHECK=1` (or `NO_UPDATE_NOTIFIER`).
- **Check now:** `houston update` asks for the latest release right away (the daily
  limit and the setting above don't apply to it, since you asked) and prints the
  command that upgrades this copy. `houston update --yes` also runs that command for
  an npm, bun, or Homebrew install, and never with `sudo`: if the package manager
  needs more permissions, it says so and stops. Other installs (the install script,
  the AUR, a source checkout) get the command to run yourself.

The desktop app updates itself separately.

## Checking your setup (/doctor)

`/doctor` reports what Houston can see, in both the desktop app and the terminal:

- the version, and whether a newer one is out
- Node and the platform
- the active model (in the terminal, the one this session runs on, however it was
  chosen) and every provider's key status
- whether the shell sandbox is actually enforced on this host
- in the terminal, how this copy was installed (npm, Homebrew, the install script, ...)
  and the command that upgrades it
- which external tools (`git`, `gh`, `rg`) are on `PATH`
- which language servers are installed, and whether servers are off on this host
- each MCP server's connection state
- in the terminal, the terminal's size and color support
- in the terminal, that looking at the running app (`view_localhost`) and rendering
  mockups are desktop app only: a terminal session leaves those tools out

Each row is marked healthy, worth knowing, or broken, and anything not healthy comes
with what to do about it. The fixes fit where you are: the terminal names its slash
commands (`/login`, `/model`), the desktop app names its own Settings pages and the
model menu.

**From a shell:** `houston doctor` prints the same report without starting a session
(after connecting each switched-on MCP server, so its row says whether it really
connects) and exits 1 when a check is broken, 0 otherwise. `houston doctor --json`
prints it as one JSON object for a script or a bug report: `schemaVersion`, `version`,
`ok`, `counts` of each status, and the `groups` of checks, each with a `label`,
`status` (`ok`, `warn`, or `fail`), `detail`, and `fix` where there is one. The shape
is documented in `docs/schemas/doctor.schema.json`. Keys never appear in either form,
only whether each provider has one.

**Questions it answers:** "is my shell really sandboxed here?" and, in the terminal,
"why did setting my API key change nothing?" (an environment variable silently
outranks a stored key, and `/doctor` names it; the desktop app never reads keys from
the environment, so it doesn't warn about them).

## Running your own commands (!)

Type `!` and a command to run it in your own shell without leaving the session:
`!git status`, `!npm test`. Output streams as it happens: inline in the terminal app,
and in a new terminal tab below the chat in the desktop app.

- **The agent sees it too.** What you ran and what it printed is added to the
  conversation, so you can follow up with "now fix those failures" with nothing to
  paste back. Long output is trimmed to its last lines, where errors usually are.
- **It's your shell, not the agent's.** It runs unsandboxed, in your project folder,
  with your environment, exactly as if you'd typed it in another window. The sandbox
  exists to confine the agent, which can be steered by instructions hidden in what it
  reads; a command you typed yourself is your own decision.
- **In the desktop app** the command gets a terminal tab of its own, which keeps its
  output after the command ends. The chat shows the command you typed and how it ended;
  click it to see exactly what the agent was given. A command that finishes while the
  agent is working is kept, and joins the chat once that turn ends.
- **Typed while the agent works,** a `!` line is never sent to the model as text. In
  the desktop app it runs right away in its own tab. In the terminal it waits, like a
  `/command`, and runs once the turn ends.
- **`Ctrl-C` stops the command** in the terminal app, as it would in your shell, and
  leaves Houston running.
- `!` alone, or `!` in the middle of a line, is ordinary text. So is a `!` line sent
  with an image or attached context.

## Approval modes and permissions

Approval is layered: a mode for the chat, permission rules that refine it, and
guardrails that projects and administrators can add.

### The four modes

From most to least restrictive:

| Mode | Edits | Shell commands |
| --- | --- | --- |
| **Plan mode** | blocked | blocked (read-only research) |
| **Ask every time** | ask | ask |
| **Auto-approve edits** | automatic | ask |
| **Full auto** | automatic | automatic (sandboxed), with the guardrails below |

### Plan mode

The agent researches and proposes a plan; writes and shell commands are blocked. You
accept the plan, request changes, or reject it.

- **In the terminal**, you can also edit the plan in your editor (`$EDITOR`) before it
  runs, with edits applied automatically or approving each one. With no editor set, or
  if you save an empty plan, nothing is accepted and the choices come back; an empty
  "Suggest changes" note brings them back too, rather than rejecting the plan.
- **Answering a question in the terminal**: Enter with nothing typed asks again rather
  than sending an empty answer, and on a list where you tick several options, Enter
  with nothing ticked says to tick one first (space ticks). Ctrl-D dismisses the
  question, and the agent is told you did. Answers, notes, and edited plans are capped
  at the same length as in the app.

- **Checks it can run.** The plan lists the checks it will run, and under them Houston
  shows whether they can run on this machine: whether the runtimes and dependencies
  are installed, and whether shell commands can reach the network to install them
  (Houston asks once per chat, the first time a command fails without network).
- Houston works this out from the machine without running anything, and tells the
  agent about any problem when you accept, so it can say a check couldn't run instead
  of claiming it did.
- **Switching is immediate.** Turning Plan mode on or off takes effect at once, even
  mid-turn, and Houston tells the agent before its next step.

### Guardrails in full auto

The sandbox can read your whole filesystem, so a few controls hold even in full auto:

- **Network, per destination.** Approving a fetch to one host doesn't open egress to
  another. See "Network calls in full auto" below.
- **Shell network stays on the allowlist.** Shell commands reach package registries
  and code hosts (plus any domains you add) through the egress allowlist. When one
  tries a host that isn't on it, the connection is refused and Houston asks whether to
  allow that host for this chat. When you allow it, the agent retries the command if
  that's safe. Blanket outbound access is never automatic: with egress set to "All
  domains", shell commands start offline and Houston asks once, the first time one
  fails for lack of network (the **shell-network consent**).
- **Shell reads of a credential store.** Under the OS sandbox (macOS, Linux) with the
  egress allowlist on (the default), a shell command asks first when it names a
  credential file (a `.env`, a private key, `~/.aws/credentials`), shell history, anything
  inside a credential, keychain, or browser folder (`~/.ssh`, `~/.aws`, `~/.gnupg`,
  `~/.config/gh`, `~/Library/Keychains`, a browser profile), or a folder that holds one (`~`, `~/.config`, `~/Library/Application
  Support`), quoted or not, and every command asks while the shell's working
  directory, which carries over between commands, is such a folder. A symlink counts
  by where it leads. Other paths outside the project don't ask: the sandbox already
  refuses writes outside the project and network off the allowlist, so sourcing
  `~/.nvm/nvm.sh` or reading another checkout runs. An `allow` rule skips this only
  when it names that path itself, or is exact for the command; "Allow for this chat"
  doesn't. With egress set to all domains, where a read could leave for any host, any
  path outside the project asks instead. Without an OS sandbox (Windows, or Linux
  without bubblewrap) every shell command asks until you allow shell for the chat, and
  the prompt says when a command names a path outside the project.
- **Reading a credential file** (a `.env`, a private key, `.aws/credentials`, and the
  like) asks, even though reads otherwise never do. "Allow for this chat" on that prompt
  stops it asking about credential reads for the rest of the conversation, and an
  `allow` permission rule opts a path in permanently. A file reached through a symlink
  counts by where the link leads, so reading `notes.txt` that points at `.env` asks too.
- **Changing a credential file** asks too: a file edit that writes one, or a shell
  command that redirects into, copies over, edits in place, or removes one
  (`> .env`, `cp .env.example .env`, `sed -i … .env`, `rm .env`). Templates such as
  `.env.example` don't count.
- **Changing a project control file** asks every time: anything under `.houston/`,
  `.vscode/`, `.idea/`, `.husky/`, `.devcontainer/`, `.github/workflows/`, or
  `.github/actions/`, and any `.envrc` or `.mcp.json`. These run code outside the
  sandbox later (an editor task, a direnv script, a git hook, a Houston plugin, a CI
  job) or change Houston's own settings for the folder. A file edit or a shell command
  that writes one (`echo x > .envrc`, `cp t.json .vscode/tasks.json`) asks in every
  mode, and "Allow for this chat" doesn't cover it. Only an `allow` rule for that path skips
  the prompt ("Always allow" on the prompt saves one for the exact file). A command
  that writes one without naming it is checked after it runs; see "Control files a
  command writes" below.
- **Git hooks and settings that run programs.** See "Git hooks and settings" below.

### Git hooks and settings

Shell commands can write anywhere in the project, `.git` included, so everyday git
keeps working in full auto: commits, `git config`, `git push -u`, hook installers,
submodules. A few things in `.git` are programs that git runs by itself, though: hooks,
and settings such as `core.fsmonitor` or a filter driver. Your own terminal's git (or a
shell prompt that runs `git status`) would run them outside the sandbox, and neither
`git status` nor a diff shows them.

So after each shell command (and each verification command it runs when the agent
stops) Houston checks for those and nothing else:

- **Nothing to see for ordinary git.** Your name and email, remotes, and upstream
  branches never count, and a command that doesn't touch `.git` costs a few file checks.
- **Husky's setup is noted, not asked about.** Its hooks folder (`.husky`) is checked
  in, so you can read what it runs.
- **Anything else pauses once** and lists what changed: a new or changed hook, a
  setting that names a program, a nested repository registered as a submodule that
  carries one, or a file that points git at another folder's settings. **Undo** puts
  back only those items (other changes the same command made stay), and **Keep** leaves
  them, for example a hook tool you meant to install. If you keep something, the reply
  says how to remove it by hand later.
- **Headless runs and runs nobody is watching** undo the change and say so, since
  nobody can approve it.
- **File edits** to `.git/hooks/…`, `.git/config`, or similar ask every time, like
  project control files do: full auto and "Allow for this chat" don't cover them, only
  an `allow` rule for the path. That holds through a symlink too, so editing `g/config`
  where `g` points at `.git` asks. A file edit that lands in `.git` (by that path, or
  through a link that leads there) is also checked afterwards the same way as a shell
  command. What an edit you approved wrote isn't asked about a second time, but anything
  else that changed in `.git` meanwhile is.
- **Undo puts back only what it listed.** Anything that appears while the question is
  open (from a background command, say) is asked about at the next check.

The check runs after the command, so a program that a shell prompt ran in the moment
between the command finishing and the question appearing has already run. A background
command is checked when its output is read, when the agent waits for it, when it is
stopped, and when you move a running command to the background.

### Control files a command writes

A command can also write a project control file without naming it: a dependency's
install script that adds `.vscode/tasks.json` with a task that runs when you open the
folder, say, or a generator that writes `.envrc`. Nothing asks before such a command,
so Houston checks afterwards, the same way and at the same moments as for git:

- **A new, changed, or removed control file pauses once** and lists it (with its first
  lines): anything under `.vscode/`, `.idea/`, `.husky/`, `.devcontainer/`,
  `.github/workflows/`, `.github/actions/`, or `.houston/`, and `.envrc` or `.mcp.json`,
  at the top of the project. **Undo** removes what's new and puts back what changed or
  was removed; **Keep** leaves it, and the reply says how to remove it by hand later.
  A change to git settings from the same command is in the same question.
- **Headless runs and runs nobody is watching** undo it and say so.
- **Not asked about:** the shims husky generates in `.husky/_/` when you install
  dependencies (noted in the reply instead), files a `git checkout`, `git switch`, or
  `git reset` brings back from history that existed before the run, and a file an edit
  or command you just approved wrote. JetBrains' own files that change while the IDE is
  open (`.idea/workspace.xml` and similar) aren't watched.
- **Only the top of the project.** A `.vscode/` folder or `.envrc` in a subfolder isn't
  checked after commands (editing one still asks).
- **Your own edits count too.** If you save `.vscode/settings.json` in your editor while
  the agent works, Houston asks about it after the agent's next command; choose Keep.

### Network calls in full auto

GitHub reads run without asking: `gh_pr_list`, `gh_pr_view`, `gh_pr_checks`,
`gh_issue_list`, `gh_issue_view`, `gh_run_list`, `gh_run_view`.

Everything else asks once per destination, and "Allow for this chat" covers only that
destination (the prompt says which):

- **`web_fetch`** asks once per site, and **`web_search`** once per chat. Settings →
  Permissions → **Web reads in full auto** can let these run without asking. Either
  way, a URL or query carrying a credential is refused.
- **`view_localhost`** asks once per host, since a page can load from the internet. A
  call that clicks or types (`steps`) asks once more per host. **`browser_session`**
  shares those grants: opening or reading a page asks once per host, and `act` asks
  once more, for the host the session is on.
- **GitHub writes** (open a PR or issue, comment, review, reopen, mark ready or draft)
  share one grant per repository, so allowing a comment on one repository never allows
  anything on another. The repository is the one `gh` would pick (your
  `gh repo set-default` choice included), and every call is told to use exactly that
  one, so pointing the remotes or the default repository elsewhere asks again.
- **Merging a PR, closing a PR or issue, checking out a PR, and creating a repository**
  each ask on their own: allowing a comment never allows a merge.

### Throwing away work always asks

These ask in every mode, full auto included. The sandbox keeps commands inside the
project, but the project is exactly what these destroy, and undo doesn't cover shell
commands.

- `git reset --hard`, a forced `git clean`, `git checkout -- .`, `git checkout HEAD
  src` or `git checkout <file>`, or `git restore` of your changes
- `rm -r` of anything but build output and dependencies (`node_modules`, `dist`,
  `build`, `target`, `__pycache__`, and the like are fine)
- `find … -delete`
- deleting a branch or a stash (`git branch -D`, `git update-ref -d`), rewriting
  history
- a forced or deleting `git push`
- wiping a database: `prisma migrate reset`, `rails db:drop` or `db:reset`,
  `manage.py flush`, `artisan migrate:fresh`, `dropdb`, and `DROP`, `TRUNCATE`, or an
  unfiltered `DELETE FROM` handed to `psql`, `mysql`, or `sqlite3` (also `FLUSHALL` in
  `redis-cli`)
- removing Docker volumes (`docker volume rm`, `docker compose down -v`) and tearing
  down infrastructure (`terraform destroy`, `kubectl delete namespace`)

Quoting a word, splitting it across lines, or running it through `bash -c` doesn't
hide one. "Allow for this chat" doesn't stop these asking, so the prompt doesn't offer
it, and allowing takes a deliberate second step: in the terminal you type `yes`, in the
desktop app you click the allow button a second time (or press `Y` twice). An `allow`
permission rule skips the prompt only when it is exact for the command, or its pattern
names the destructive part (`git push --force*`): a prefix like `git push` doesn't. The
"Always allow" choice on the prompt saves an exact rule for that command.

The prompt says when this is why it is asking, and likewise when a command reads a
credential file or folder (which also asks in every mode), in the app, the terminal,
and an editor. An unattended `houston -p` run names the reason on the line where it
denies the command.

### Which mode a new install starts in

- **Full auto** where the sandbox confines shell commands: macOS, and Linux where
  bubblewrap works.
- **Ask every time** where it can't (Windows, or Linux where bubblewrap is missing or
  blocked, such as a stock Ubuntu 24.04), since
  every command would run unconfined.

An existing install keeps the mode it last used. The desktop app and the terminal
start in the same saved mode. `--approval` or `--full-auto` overrides it for one
terminal session (`--approval` takes `plan`, `ask`, `auto-edit`, or `full-auto`; any
other value stops with a usage error), and a headless run starts in plan unless told
otherwise.

### Approving a call

On any single tool call you can:

- **allow once:** run this one call
- **deny:** refuse this one call
- **allow for this chat:** auto-approve that kind of tool for the rest of this chat,
  in this turn and later ones (for a network call, just that one destination, which
  the prompt names). A few calls get a grant of their own, because each starts work
  that keeps going without you: `schedule_run`, `spawn_session`, and
  `dispatch_writable_agent` are each covered only by "Allow for this chat" on that
  same tool, never by one on a file edit (or on each other). An MCP grant covers that
  one server's tools, not every server's. The grant is kept in memory only: quitting
  Houston (the app, or that terminal session) ends it, and deleting the chat forgets
  it. On a shell command it never grants network: commands still run offline until
  you answer the separate network question. A few prompts keep asking anyway: a command that reads a credential
  store or can throw away work, a memory save after the chat took in outside text,
  and anything a permission `ask` rule covers.
- **always allow / always deny:** save a permission rule so the choice persists
  across chats and restarts

**Keys in the desktop app.** A waiting approval answers to `Y` (allow once), `A` (allow
for this chat) and `N` (deny, with any reason typed in the box below), shown on the
buttons. When several prompts wait at once (subagents working in parallel), each says
which it is, "Approval 2 of 5", oldest first; the terminal shows the same count.
The keys work whenever you are not typing in a text box. When the prompt appears and
the message box is empty and idle, the prompt takes the keyboard, and gives it back
once answered. With several prompts waiting, the keys answer the first. The two
"always" choices have no key, so a stray key press never saves a rule.

**What was saved.** After "Always allow" or "Always deny", a note at the bottom of the
window names each rule exactly as it was saved (a shell command is saved as its
command prefixes, a web fetch as the site), with **Undo** to remove it again and
**Permissions** to open Settings > Permissions. Undo removes the rule from your saved
rules; the run already under way keeps using it until it ends. If an existing rule
already covered the call, the note says so and nothing new is saved. In the terminal,
the answered prompt reads "Always allowed (rule saved)" or "Always denied (rule
saved)"; `/permissions` lists the rule and `/permissions remove <n>` removes it.

**What you approve is what runs.** A shell command is shown in full under the prompt,
never cut to fit, and a memory about to be saved shows its description and body. A new
session, a scheduled run, or a writable subagent shows the prompt it will start from
(and a scheduled run, when it runs), and an MCP tool call shows the arguments it sends.
A prompt or argument list longer than 10,000 characters ends with a line saying how many
more characters there are. Characters that don't display on their own (a carriage return, a terminal escape, a
right-to-left override, a zero-width space) are shown as their code, like `<U+202E>`,
so a command can't pass for something else. In the terminal, a multi-line command has
numbered lines, a run of blank lines folds to one "(N blank lines)" row, and a command
too tall for the screen repeats its first line next to the choices. The rest of what
the terminal prints (replies, tool output, server messages, titles) can't drive it
either: its control characters are shown the same way.

**Reading the diff.** A file edit shows a real diff before you approve it: the changed
part with a few lines of context (long untouched stretches are folded away with a
note saying how many), line numbers in the gutter, the changed words picked out inside
a modified line, and syntax colouring.

**Denying with a reason.** A refusal can carry guidance, and the agent is told what it
says, so "no, and here's what to do instead" lands in the same step.

- **Desktop app:** type it in the box under the approval buttons. `Enter` denies with
  that reason.
- **Terminal:** pick "Deny with a reason…", or just type the reason at the approval
  prompt. Anything that isn't a shortcut key is read as a denial plus that
  explanation.

**Allowing with a note.** An approval can carry guidance too ("go ahead, but keep the
old build"): the call runs and the agent gets your note with its result.

- **Desktop app:** click **Allow with a note…**, type it, then **Allow once** or
  **Allow for this chat** (`Enter` in the note box allows once).
- **Terminal:** pick "Allow with a note…" (or type `c`), type the note, then choose
  once or for this chat.

Headless runs and editors over ACP send no note.

**Recently denied.** Settings > Permissions and the terminal's `/permissions` list the
calls you denied this session, so one you denied by mistake, or keep being asked about,
can become an allow rule: **Allow this** (or `/permissions allow <n>`) saves the rule
"Always allow" would have saved for it. A deny rule that still matches wins over it, and
the list says so. The list lives in memory and is gone when Houston quits.

**Terminal approval keys:** `y` allow once, `a` allow for this chat, `c` allow with a
note, `!` always allow (saves a rule), `n` deny, `x` always deny (saves a rule).

Stopping a run while an approval is waiting is recorded as an interruption, not a
refusal, so the agent isn't told you rejected something you never answered.

### Switching mode

- **Desktop app:** the **Approval mode** control under the message box picks one.
  `Shift+Tab` in the message box (or anywhere outside a text field) steps to the next,
  and `/plan`, `/ask`, `/auto`, `/full` or `/approval <mode>` set one directly.
- **Terminal:** `Shift-Tab` steps through the modes, from most restrictive to least and
  back around to plan. `/approval <mode>` sets one directly.
- **Works mid-turn.** It applies to the run in progress: if a turn stops for an
  approval you'd rather not keep answering, loosen the mode and the same turn carries
  on under it.
- **Where it's shown:** next to the spinner while a turn runs, and on the status line
  above the composer the rest of the time.
- **Per chat.** The mode belongs to the chat, like its model (see "Each chat keeps its
  own settings"). New chats start in the mode chosen in Settings > **Permissions** >
  **Approval mode**.

### Permission rules

Rules (in Settings) are finer-grained than the mode: `allow`, `deny`, or `ask`,
matched on the tool plus a glob over its target. For example:

- allow `run_shell` matching `git *`
- deny anything matching `*rm -rf*`
- always ask before `write_file` under `src/secret/**`

**A deny always wins.** Rules are checked before the mode. A matching `deny` refuses
the call wherever it sits in the list, so a later "Always allow" never overrides a deny
you wrote. Otherwise the first matching `allow` or `ask` decides, so their order
matters. Settings lists rules numbered in the order they're checked; drag a rule or use
its arrows to move it. **By tool** groups the list per tool instead.

**File edits share deny and ask rules.** A `deny` or `ask` on any of `write_file`,
`edit_file`, `multi_edit`, `apply_patch`, or `notebook_edit` applies to all five, so a
deny on `write_file` under `src/secret/**` also stops an `edit_file` or a patch there.
An `allow` covers only the tool it names.

**Settings flags problems:** a rule that can never apply because another one already
matches everything it would (a `*` pattern for the same tool, or the same pattern) and
wins (a deny anywhere, or an earlier allow or ask), an empty pattern (it matches
nothing), and an allow of `*`.

**History.** Each rule notes when it was added (and whether from an approval prompt or
by hand) and when it last decided a call, which helps you prune rules you no longer
need.

**Test a call** takes a tool and a command, path, URL, or query, and shows what the
rules decide and which rule decides it. It uses your unsaved edits and the
administrator and project rules. It covers rules only, so a write outside the project
or to a sensitive file can still ask.

**Edit as text** shows the rules as JSON, one per line, in the same shape as
`permissionRules` in settings.json, for bulk edits or moving rules between machines.
It checks the text as you type (a misspelt field is an error, not ignored), flags
rules that could never apply, says what applying would add, remove, or reorder, and
keeps each surviving rule's history.

#### Rules can't be dodged by respelling

Matching normalizes the target first:

- **File rules** are resolved and anchored to the workspace. `src/*` covers the same
  file written as an absolute path, and a climb like `src/../../etc/passwd` doesn't
  slip past it.
- **URL rules** read the server the way a fetch does: scheme and host are
  case-insensitive, and a user name (`https://u@host/`), the default port
  (`https://host:443/`), or a trailing dot on the host (`https://host./`) doesn't make
  it a different site.
- **Shell rules** see through quoting, backslash escapes, and bash's `$'...'` escapes,
  so `deny *rm -rf*` still fires on `"rm" -rf`, `r\m -rf`, or `$'\x72m' -rf`.
- **Line continuations.** A line ending in a backslash continues onto the next, as in
  bash, so a deny fires on `rm` split across two lines, and an allow must cover the
  joined command.

**Allow rules only see through quoting where it changes nothing.** `"git" status` is
`git status`, but a quoted or escaped `*`, `~`, `$`, space, or `>` isn't the bare one,
since the shell treats them differently:

- allowing `rm '*'` (one file named `*`) never allows `rm *`
- allowing `rm -rf '~'` (or `rm -rf $'\x7e'`) never allows `rm -rf ~`
- an empty quoted argument counts as one: allowing `'' rm -rf /` (which runs nothing)
  never allows `rm -rf /`
- quoted or escaped whitespace is part of an argument, as in bash: allowing
  `rm 'my  file'` (two spaces) never allows `rm 'my file'`, and allowing
  `find . -delete \ ` (find gets a lone space and stops) never allows `find . -delete`

Spacing outside quotes doesn't matter. A rule an earlier version of Houston saved with
that whitespace collapsed allows what its text says. One that ends in a lone backslash
matches nothing, and **Clean up rules** removes it.

#### Patches

An `apply_patch` call is checked against every file it adds, changes, deletes, or
moves to:

- one denied file denies the whole patch
- one `ask` file asks
- an `allow` covers it only when every file is allowed

"Always allow" or "Always deny" on a patch saves one rule per file.

#### Exact rules and what "Always allow" saves

A rule marked **Exact** matches only its one target: `*` is an ordinary character,
and a folder doesn't cover the files inside it.

| "Always allow" on | Saves |
| --- | --- |
| a file | an exact rule, so approving a write to a file named `*`, or to a folder path, allows that path and nothing else |
| a `web_fetch` | the site (`https://example.com`, covering every page there) |
| a `web_search` | every search |
| a shell command | a command prefix, such as `npm install` |

- A shell command it can't shorten to a prefix is saved whole, and exact when it holds
  `*`, so approving `rm *` never allows `rm -rf ~`.
- A command that asks in every mode (it reads a credential store, or throws away work)
  is saved whole and exact, so approving `git push --force origin x` allows
  that one push. A prefix rule such as `git push` or `git diff` never covers those:
  `git push --force` or `git diff --no-index /dev/null ~/.ssh/id_rsa` still asks.
- A command that runs whatever follows it is saved whole and exact too: a shell
  (`bash script.sh`), `eval`, `ssh`, `watch`, `docker run` or `exec`, and `kubectl
  exec`, `run`, or `debug`. Approving `ssh myhost uptime` never allows
  `ssh myhost 'anything'`.
- A `cd` into the project needs no rule (an allowed `npm install` also covers
  `cd src && npm install`), so it's left out. Any other change of directory, such as
  `cd -`, `popd`, `cd $DIR`, or a `cd` out of the project, still asks, and is saved
  whole and exact.
- A shell rule like `rm *` saved by an earlier version is still a pattern. Tick
  **Exact** on it to narrow it.
- **Always deny** saves a regular pattern, which can only be broader than the call it
  blocked.

### Project guardrails

A repo can ship a `.houston/settings.json` with its own `deny` / `ask` rules, checked
before your global rules. They always apply and can only *tighten*, so cloning an
untrusted repo can never auto-approve anything.

### Trusted folders

The same project file can also define `allow` rules, `hooks`, and `mcpServers`, and the
project can ship plugin files in `.houston/plugins/`. Those *elevate* (they auto-approve
matching actions or run code as you), so Houston ignores them until you explicitly
trust the folder. A project command in `.houston/commands` that pre-approves tools
(`allowed-tools`) or runs shell commands in its template (`` !`command` ``) elevates
the same way, and counts toward the same decision.

- **How you're asked:** the desktop app shows a banner above the composer, and the
  interactive terminal asks at session start (Trust / Not now / Never).
- **Re-asked on change.** Your decision is bound to a fingerprint of that elevating
  config, including each command's `allowed-tools` and template shell commands, and
  the name and contents of every plugin file. If it changes (say a pull adds a hook,
  widens a command's `allowed-tools`, changes a template's `` !`command` ``, or adds
  or edits a plugin file), the folder drops back to
  untrusted and Houston asks again. The prompt names each plugin file it covers.
  Both the app and the terminal check again after every turn, so config a turn adds
  is asked about right away; the terminal asks once per configuration in a session.
- **Headless runs** never prompt; they note when an untrusted folder's extra config is
  being ignored.
- **Once trusted:** project `allow` rules sit *below* your own rules (they fill gaps,
  never override you), project hooks run after yours, project MCP servers appear
  namespaced as `mcp__proj-<id>__<tool>` (a local one starts in the project folder,
  or in its `cwd` resolved against that folder), and project plugins run if you have also
  turned on `projectPlugins` (see "Plugins").

**Reviewing decisions.** Settings > *Permissions* > *Trusted folders* lists every
folder you answered for (trusted or never), with a Forget button. In the terminal,
`/trust` shows the current folder's state, and `/trust forget` clears the decision and
asks again on the spot. `/trust list` numbers every folder you decided on, and
`/trust forget <n>` clears one of them (it asks again the next time it's open). Forgetting is how you reverse a "Never" or retire a stale
"Trust".

### Managed policy

On a managed device, an administrator can ship a machine-wide `managed-settings.json`
with `deny` / `ask` rules that outrank both project guardrails and every user's own
rules. It too can only tighten, and it lives in a root-owned location the user can't
edit.

### How the tiers stack

Settings > Permissions > **All sources** lists every tier in the order it's checked:

1. the administrator's policy
2. the open project's guardrails
3. your own rules
4. the project's allow rules (with whether they're in effect)
5. the chat's approval mode

The project's hooks and MCP servers show read-only on the Hooks and MCP Servers pages;
edit them in `.houston/settings.json`.

## Skills

A skill is a reusable bundle of instructions the agent loads only when a task needs
it.

**Create one** at `.houston/skills/<name>/SKILL.md`, with frontmatter `name` and
`description`, and a body of instructions. Put it in `~/.houston/skills/<name>/` to
have it in every project.

**The Agent Skills format.** Houston also reads skills written to the open Agent
Skills format (agentskills.io) from `.agents/skills/<name>/SKILL.md` in the project
and from `~/.agents/skills/`. When two skills share a name, a project's wins over
yours, and `.houston/skills` wins over `.agents/skills` in the same place. Skills
in `.claude/skills` aren't read directly; import them in Settings instead.

| Frontmatter | Effect |
| --- | --- |
| `name` | up to 64 lowercase letters, digits and single hyphens, matching the folder name |
| `description` | what the skill does and when to use it (required, up to 1024 characters) |
| `license` | the skill's license, shown in Settings |
| `compatibility` | what the skill needs (tools, network, a platform), up to 500 characters; shown with the instructions |
| `metadata` | a map of extra keys and values, kept as written |
| `allowed-tools` | space-separated tools; once the agent loads the skill, only these run for the rest of that turn |
| `paths` | file globs (a list, or comma-separated); when the agent works on a matching file, it is told about the skill once |
| `disabled: true` | switches it off without deleting it |

- **Checked against the format.** A skill in `.agents/skills` whose name breaks the
  rules, doesn't match its folder, or has no description isn't loaded. Older skills
  in `.houston/skills` keep loading, and Settings > Customize shows what to fix.
- **`allowed-tools` only narrows.** It can never give the agent a tool or a permission
  it doesn't already have, and with two such skills loaded a tool must be on both
  lists. Houston tool names work (`read_file`, `run_shell`), as do the format's
  generic names (`Read`, `Bash`, `Grep`) and a trailing `*` (`mcp__github__*`). A
  scope like `Bash(git:*)` covers the whole tool. Asking you, the task list, plan
  presentation and loading another skill are always allowed.
- **`paths` triggers.** `paths: ["**/*.pdf", "docs/*.md"]` names the skill to the
  agent the first time it reads or edits a matching file in the conversation. A
  pattern without a `/` matches the file name in any folder.

**Run one yourself** with `/<skill-name>` in the desktop app, the terminal or an
editor, followed by anything you want to add (`/pdf-tools split report.pdf`). It asks
the agent to load that skill and apply it. Skills are listed under their own heading
in the slash menu, after your own commands. A custom command or a built-in with the
same name wins. Frontmatter `user-invocable: false` keeps a skill out of the menu; the
agent can still load it.

**How it's loaded (progressive disclosure):**

1. The agent sees only each skill's name and description up front, which is cheap.
2. When a task matches, it loads the full body by calling the `skill` tool.
3. Any other files in the skill's folder (a `references/` folder, a template, a helper
   script) are listed at the end of the `skill` response. The agent reads one through
   the `skill` tool itself (its `file` argument), and runs scripts when the instructions
   say to, only when a task needs them. That read works for skills in your home folder
   too, though they sit outside the project. It is held to the skill's own folder: no
   path or symlink out of it, text files up to 256 KB, and files that look like
   credentials are refused.

**Built-in skills:**

- `houston-guide`: this guide.
- `render-ui` (desktop app): what the agent follows when you ask to see how something
  looks or will look, using screenshots of the running app or a mockup, shown with
  `show_images`.

## Custom subagents

A subagent works on a task in its own fresh context and reports back, keeping the
main conversation clean.

**Define one** with a Markdown file at `.houston/agents/<name>.md`: frontmatter
`description` plus a system-prompt body. The main agent dispatches it by name with
`dispatch_agent`. One in `~/.houston/agents/` is available in every project; a
project's agent wins if both use the same name.

### Frontmatter options

| Key | Effect |
| --- | --- |
| `description` | what the agent is for (required) |
| `tools:` | narrows which tools it may use |
| `model:` | pins it to a (usually cheaper) sibling model from the current provider; unknown ids fall back to the chat's model |
| `max_turns:` | a hard limit on its steps (a whole number up to 500) that never extends |
| `write: true` | gives it the writable tier (see below) |
| `disabled: true` | switches it off without deleting it (also works for skills and commands) |

### Read-only and writable

- **Read-only by default.** A subagent can't edit files or run commands.
- **Writable** (`write: true`) subagents are dispatched with `dispatch_writable_agent`,
  which asks for approval because it grants write access. One approval covers the
  whole delegated task's local actions, confined to the project. Since that includes
  running shell commands, it asks wherever shell commands ask: in every mode except
  full auto, auto-approve edits included. "Allow for this chat" on it, or an allow rule,
  stops the asking.
- **Its report comes with evidence.** A writable subagent works under the same rules
  as the main agent about tests: it never deletes, skips, or weakens one to pass, and
  never calls unchecked work tested. Its report reaches the main agent followed by
  what its tools actually ran and changed (each command with its exit code, and the
  files it edited), so a claim like "all tests pass" can be checked against the
  commands behind it.

### Permissions still apply

Inside either tier, your permission rules work exactly as for the main agent:

- a `deny` rule (including a managed-policy or project guardrail one) refuses the
  subagent's call outright
- an `ask` rule, a credential-file read (a `.env`, a private key), or a shell command
  that reads a credential store (`~/.aws`, `~/.ssh`, the home folder as a whole) asks
  you first

**Network.** Either tier can use `web_fetch` and `web_search`, and every network
request asks you for approval per destination, like the main agent's own calls. A
denial comes back to the subagent as its tool result. A subagent's shell commands
never get network access.

**Unsandboxed hosts.** On a host without an OS-enforced sandbox (such as Windows),
each shell command a writable subagent runs would run unconfined, so each asks for its
own approval too.

**Cost.** Tokens a subagent spends roll into the conversation's usage meter, priced
at the model it actually ran on, one request at a time like the main agent's. They
count toward the run's cost reminder and cost limit (`--max-cost`) as they're spent, so
a subagent working when the run reaches one is told to wrap up too, and at the limit its
next step is its last.

### Seeing what a subagent did

**While it works,** its row in the desktop app lists each step as it happens (what it
read, searched, edited, or ran, with the outcome: lines read, matches found, a
command's exit code, an edit's line counts) and shows its model, step count, time,
and tokens. A nested agent gets its own indented block.

**When it finishes,** the row collapses to a summary: model, steps, time, cost, and
its id (like `ag1`). A check means it finished with a whole report. A warning (`!`)
means its report is partial or missing: it stopped at its step limit or `max_turns`,
stopped after repeating itself, was cut off at the model's output limit, or ended
without writing a report. The main agent is told the same in the result it gets back.
Expand it for three tabs:

- **Report:** the agent's report, rendered.
- **Steps:** each step expands to its result, or an edit's real diff.
- **Prompt & setup:** the exact task the main agent wrote, which agent and model ran
  it and who chose the model, its tools, step budget, usage, and system prompt.

**Open transcript** shows the whole run in order in a side panel, with a Copy as
Markdown button. A review's row links to the same view for each of its reviewers.

**Saved with the chat,** so it's there after a restart. Settings > Agent Behavior >
Loop control sets how much a chat keeps (4 MB by default). Past that, the oldest
subagents keep their task, steps, and report but drop step results and diffs.

**In the terminal,** a start line is printed under the dispatch, then an end line
marked the same way (a check, or `!` for a partial or missing report), then the report.
While agents run, a live panel under the activity line shows each one: its name, how
many steps it has taken, how long it has run, and the step it is on, updated in place.
Press Enter on an empty line to watch their steps live, full screen (`q` closes it; it
also closes by itself when an approval or question needs you). The steps themselves are
printed as lines only under `/verbose` (a review's reviewers only then) and in
screen-reader mode, which has no panel. `--json` emits `subagent_start`,
`subagent_step`, and `subagent_end` (whose `outcome` is `done`, `limit`, `empty`, or
`error`).

### Step budget

A subagent works under the same step budget as the main agent:

- the "Steps per turn" setting, extended in the same chunks while it's still finding
  things out or making edits, up to the same hard limit, with the same loop detection
- near the end it's told to wrap up, and its last step can't run tools, so it always
  ends with a report of what it has
- loop detection sees what the main agent's does: the same file read again with
  nothing changed, and a file edited back and forth between the same versions
- a custom agent's `max_turns` replaces all of this with a fixed limit
- a review's agents keep the base budget without extending, since a review runs many
  at once
- if its history grows too large for the model's context window, older tool output is
  trimmed and the step retried; if it still doesn't fit (or the model fails partway),
  it returns what it had found so far, marked as cut off, and can still be resumed

### Follow-ups and nesting

- **Resume.** The main agent can pass a subagent's id back as `resume` to send a
  follow-up into that subagent's context instead of starting over. Ids last for the
  app session; the saved record doesn't make an agent resumable after a restart.
- **Cheaper legwork.** A dispatch can pass `model` to run one-off work on a cheaper
  sibling model.
- **One level of nesting.** A dispatched agent may dispatch its own nested read-only
  researchers (never writable, and no deeper). They run one at a time.

### Background agents

A dispatch can pass `background: true` to run the agent while the main agent keeps
working, instead of waiting for its report.

- **It returns at once** with an id (like `bg1`). The agent's report arrives as a
  Houston note at the main agent's next step, or the main agent can wait for it with
  `wait_for`.
- **Same rules as any dispatch.** A writable one still asks for approval when it is
  dispatched, its permission rules and consent prompts work the same, and it counts
  toward the run's cost limit. At most 4 work at once; it can't be combined with
  `resume`.
- **You see it live.** Its row streams its steps as usual, in every client, and the
  finished record is saved with the chat.
- **It never outlives the turn.** If the main agent finishes while one is still
  working, Houston waits for it (a notice says so) and hands over its report before
  the turn ends. **Stop** stops it along with the turn. In the terminal,
  `/tasks kill <n>` stops just that agent: the main agent gets what it had, marked as
  stopped by you.

### Running one yourself

`/agent <name> <task>` hands a job to one of your agents directly, instead of
describing it and hoping the right one gets picked. It works in the desktop app and
the terminal. `/agent` alone (or `/agents`) lists them.

## Customize page

**Settings > Customize** gathers what you can add to Houston without code:

- **Skills, commands and agents.** Every skill, custom command, and custom agent from
  the project's `.houston/` folder and your own `~/.houston/`, each marked **This
  project** or **All projects**. When both have one with the same name, the project's
  is used, and yours says so.
  - **Create** one from a starter template: type a name (letters, digits, `-` or
    `_`), choose where it goes, and it opens in your editor. Nothing is overwritten.
  - **Open** opens its file in your default app for that file type.
  - The checkbox switches it **off** or on. Off adds `disabled: true` to the file's
    frontmatter (on removes it), so it stays on disk but isn't offered in any client.
  - **Delete** asks first, then moves the file (or a skill's whole folder) to the
    system trash.
- **Instruction files.** The rules files Houston reads at the start of each run, in
  load order: `~/.houston/AGENTS.md`, the project's `AGENTS.md` and `CLAUDE.md`, and
  nested ones in subfolders. One shortened to fit the rules budget is marked. **Open**
  opens it in your default app.

A project file that links outside the project can't be switched, opened, or deleted
from here. **Open** only opens a Markdown file: one that links to another kind of file
or is marked executable is refused.

## Background work wakes the chat

The agent runs open-ended commands (dev servers, watchers, long builds) with
`run_shell` and `background: true`. Two limits keep these from piling up:

- **No duplicates.** Starting a command that the chat already has running in the same
  folder doesn't start a second copy: the agent is pointed at the running one, to read
  its output or stop it and start again.
- **At most 8 at once per chat.** A ninth is refused with the list of the ones still
  running, so the agent stops one it no longer needs first.

Something a regular (foreground) command leaves running on its own, such as
`docker compose up -d`, `docker run -d`, `pm2 start`, a detached `tmux` or `screen`
session, `brew services start`, `systemctl start`, or a process sent to the
background with `&`, isn't one of Houston's background commands, so Stop and quitting
Houston don't stop it. The agent is told so, along with the command that stops it
(for example `docker compose down` or `pm2 delete`).

The agent doesn't have to keep checking on its background commands:

- **When a background command exits,** the agent is told, with its exit code and the
  last lines it printed.
- **Watched lines.** Started with `notify_on` (up to five plain phrases, such as
  `"error"` or `"compiled successfully"`), each output line containing one is
  reported as it prints. Matching ignores case; phrases are text, not regular
  expressions. After 50 matching lines, that command stops being watched.
- **While the agent works,** the news arrives at its next step. **While the chat is
  idle,** it continues on its own in a new turn that opens with a Houston note (it
  shows as a notice, not as a message from you). Spawned sessions that finish wake
  their parent chat the same way.
- **Waiting on purpose.** When the agent has nothing to do until a background command,
  a background agent, or a session it spawned finishes, it can wait for it with
  `wait_for` instead of checking again and again. A wait lasts at most 10 minutes (5 by
  default); if the work is still going, the agent is told and can wait again or move
  on. **Stop** ends the wait. What a wait returns isn't repeated as a note at the next
  step.

What doesn't wake a chat:

- A command the agent stopped itself, or one stopped because Houston quit.
- A command you stopped from Background tasks, or one that ended because you stopped
  the turn. The agent hears about these with your next message.
- A chat whose last turn you stopped or that failed, until you send a message.
- More than 8 turns in a row that started on their own: news then waits for your next
  message.

A turn that starts on its own uses the chat's own model and approval mode, so anything
needing approval still asks you. To turn waking off, clear **Continue a chat on its
own when background work finishes** under Settings, Notifications: the agent then
hears the news with your next message. In the terminal, a session continues only
while the composer is empty; once you've started typing, your message goes first and
carries the news with it.

## Spawn separate sessions

A subagent reports back into the current turn. `spawn_session` instead spins off a
*separate* chat that runs in the background.

- **What it gets:** the agent hands it a task. It starts fresh with its prompt or,
  with context "fork", with a copy of the spawning chat so far.
- **Its own checkout.** In a git repository it runs on a new branch and worktree by
  default (named after its title, like `houston/docs-pass-1a2b3c`), branched from
  what the spawning chat has checked out, so two sessions never edit one folder. The
  agent can name the branch and base, or keep the session in the same folder when you
  ask for that. A repository with no commits yet has nothing to branch from, so the
  session shares the folder.
- **Never more permissive.** It inherits the current approval policy.
- **After outside text, it asks.** Once the chat has read anything from outside (see
  "Untrusted content" under "Memory across sessions"), `spawn_session` and
  `schedule_run` ask you first in every mode, past an allow rule and "Allow for this chat":
  the agent writes the new session's first message, which that session reads as yours.
  A session started from such a chat (including a proposal you start) is marked, so
  its own memory saves ask too. A chat that spawned a session counts as having read
  outside text once that session can report back.
- **When it ends,** the chat that started it gets a short report (title, how it ended,
  the start of its answer) as a Houston note, and you see a notice in the transcript.
  The report says whether it finished, failed, was stopped, or hit a limit (the step
  limit, the model's output limit, or a stall), so unfinished work isn't reported as
  done. A chat that is working hears it at its next step; an idle one continues on its
  own (see "Background work wakes the chat").

### In the desktop app

- It appears in the sidebar with a live indicator, under the chat that started it,
  seeded with the handed-off context.
- The arrow beside the parent folds them away. A folded parent shows the most urgent
  state among them, such as "1 needs input" or "2 running", and Houston remembers what
  you folded across restarts.
- A session you pin or move into a group stays where you put it.
- Its "Handoff from …" banner links back to the parent chat.

### In the terminal and headless

Spawned sessions run here too:

- they run non-interactively, and anything needing an approval is declined
  automatically
- they're saved as ordinary conversations you can open later with `/resume` or
  `--resume <id>`
- when one ends, a line says how (finished, failed, was stopped, or hit a limit), and
  `/sessions` lists each one the same way
- a one-shot headless run waits for its spawned sessions before exiting

## Proposed sessions

When the agent spots parallel work you didn't ask for (a fix noticed in passing, the
natural follow-up), it *proposes* it with `propose_session` instead of starting it.
Nothing runs until you choose.

**In the desktop app,** a card offers:

- **Start session:** runs it as its own chat, on its own git worktree when the project
  is a repository, under your current approval policy.
- **Do it here:** asks for it in this chat instead (queued if a turn is running).
- **Dismiss:** declines it.

**In the terminal,** `/proposals` lists the chat's proposals, and
`/proposals start <n>`, `/proposals here <n>`, and `/proposals dismiss <n>` act on
one.

**Limits:** a turn can propose at most three sessions, and never the same title twice
in one chat.

## Side chat (/btw)

The side chat answers a quick question about the open chat without adding anything
to it.

- **Open it** from the titlebar (or the command palette). In the terminal,
  `/btw <question>` asks the same side chat (shared with the desktop panel), and
  `/btw clear` starts it over. `/btw` alone shows its latest answers and asks for
  the question. Ctrl-C or Esc stops an answer you no longer want to
  wait for.
- **What it can do:** it sees the chat so far and can read the project, but it can't
  edit files, run commands, or reach the network.
- **Works mid-turn.** You can use it while the main chat's turn is still running.
- **Cost:** its tokens count toward the chat's cost.

**Moving an answer over:**

- **Send to main** puts an exchange into the main chat as a message (queued if a turn
  is running).
- **Continue in new chat** forks the chat with the exchange as a draft.

**It keeps its place.** Each chat has one side chat, kept with the chat. Closing the
panel, switching chats, or restarting Houston never loses it, and an answer still coming in keeps going and shows up when you come
back. Before each follow-up it catches up on what the main chat said since its last
answer. **New side chat** (the + in its header) clears it and starts over.

## Watching work you sent off (/spawned)

When the agent hands a task to a separate session (see "Spawn separate sessions"),
it runs in the background, often on its own branch and worktree.

`/spawned` lists what this chat started: which are still running, which finished, and
what branch each one is on. Pick a number to open one.

- **Opening doesn't interrupt.** You see a running session's work so far while it
  keeps going. A message you send to it while it runs is not sent (it stays in the
  prompt): send it once the session finishes, and it continues from everything the
  session saved.
- **Its folder is its own.** A session working in its own worktree can be read from
  here, but a message to it is sent only from that folder: `/cd` there, or open it
  there with the command Houston prints.
- **Not the same as `/resume`,** which reopens any saved chat in this folder, whether
  or not this session started it.

## Background tasks in the terminal (/tasks)

`/tasks` (or `/bashes`) lists this chat's background work, numbered oldest first: the
background commands the agent started (`run_shell` with `background: true`) and the
subagents it dispatched, including background agents (`agent (background)`), which keep
working while the turn goes on. Each row shows what it is (the command, or the agent's name and
task), its state (running, exited with its code, killed, done, failed, stopped, or cut
short), how long it has run, and, for a command, the last line it printed.

- `/tasks <n>` shows one: a command's last 40 lines of output, or a subagent's task, its
  recent steps, and its report once it ends. Reading never hides output from the agent.
- `/tasks kill <n>` stops one. A command gets the same stop as the desktop's Stop
  button: SIGTERM, then SIGKILL after a few seconds, and the agent hears of it with your
  next message. A subagent ends at its next step and the turn goes on without it; the
  agent is told you stopped it. Reviewers inside `/review` only stop with the turn.
- On a terminal, a bare `/tasks` opens a picker: arrow keys to move, Enter to show the
  task, `x` to stop it, Esc to close.
- **It works while a turn runs.** Type `/tasks`, `/tasks <n>`, or `/tasks kill <n>` and
  press Enter: it runs at once instead of waiting for the turn, prints the plain list
  (no picker), and the turn keeps going.
- **`Ctrl-B` moves a running command here.** While the agent waits on a shell command
  (a slow build, a server started without `background: true`), `Ctrl-B` moves it to the
  background: it keeps running as a background command, the agent gets its id and what
  it printed so far at once and carries on (reading the rest with `read_shell_output`
  or `wait_for`), and `/tasks` lists it. A `cd` or `export` it makes no longer carries
  over to the agent's later commands. Stopping the turn still stops it.

The desktop app shows background commands in the **Background tasks** list of the
right-hand dock, and each subagent under the tool call that started it.

## Scheduled runs

Ask the agent for a recurring (or one-time) background run, such as "every morning
at 9, run the tests and summarize failures", and it stores a schedule with
`schedule_run`. At each occurrence, a fresh session starts with the stored prompt,
under the approval policy of the chat that created it, capped at your default approval
mode at the time it runs (Settings > Permissions > Approval mode). So a schedule made in
a full-auto chat runs in auto-edit once your default is auto-edit, and lowering your
default lowers every schedule's next run. A schedule made from a chat in one of
Houston's worktrees runs in the main checkout instead, since that worktree goes away
with its chat.

You can schedule one yourself with `/loop [interval] <prompt>`: `/loop 10m check CI`
runs "check CI" every 10 minutes as a background session in this chat's folder, on this
chat's model and approval mode. The interval is `10m`, `2h` or `1d`, or any form below
except `once` (`/loop daily at 09:00 summarize new issues`); without one it runs every
10 minutes. The run it makes is an ordinary scheduled run: the terminal's `/schedule`
(below) and the desktop's Settings > Scheduled runs list it, pause it, or delete it.

### Schedule formats

All times are local.

- `every <N>m|h|d` (minimum 5 minutes)
- `daily at HH:MM`
- `weekdays at HH:MM`
- `weekly on <day> at HH:MM`
- `once at YYYY-MM-DD HH:MM`

### Managing schedules

**Settings > Scheduled Runs** (desktop) lists every schedule with its recurrence, folder,
model, approval mode, next run, and how the last run went: still running, finished,
failed (with the error), stopped at a limit, or stopped before it finished. A run that
couldn't start says so, and one that was still going when Houston closed is shown as
failed rather than left running. Each has:

- **Pause** / **Resume**: a paused schedule is kept but never runs. Resuming picks up
  from now, so the runs it missed while paused don't all start at once.
- **Run now**: starts one run immediately as a background chat, without moving the next
  planned run.
- **Delete**, after you confirm.

**New scheduled run** opens a form: the task each run starts with, an optional name, when
it runs (checked as you type, showing the first run time), the folder, the model, and the
approval mode (Plan mode by default). A run that needs your approval waits in its chat
until you answer. As with schedules the agent creates, a run never uses a looser mode
than your default at the time it runs.

**In the terminal,** `/schedule` (or `/schedules`) shows the same list, numbered, with
each run's schedule, next run, folder, model, approval mode, and how its last run went.
`/schedule pause <n>`, `resume <n>`, `run <n>` (run now), and `delete <n>` (asks first) act
on one, and `show <n>` prints its whole task. `/schedule add` asks the same questions as
the form, one at a time, with the same defaults (this folder, this chat's model, Plan
mode) and the same checks, re-asking a schedule it can't read, and confirms before
saving. Full auto gets a warning first, since no one is there to approve.

The agent manages the same list:

- `list_scheduled_runs` shows what's configured, with next and last fire times (or
  "paused") and how the last run went.
- `cancel_scheduled_run` removes one.
- Creating or cancelling a schedule is a change like a file edit: it asks in ask mode
  and runs without asking in auto-edit and full auto. Creating one always asks, in
  every mode, once the chat has read text from outside (a web page, a GitHub body, an
  MCP result).

**When they fire.** Schedules survive restarts and fire while Houston (the desktop
app or the terminal) is running. An occurrence missed while Houston was closed fires
once at the next launch, unless the schedule daemon below is on. If a schedule's folder
has been deleted or moved, each occurrence is recorded as its last run ("the folder ...
no longer exists") without starting a chat; the schedule keeps its place until you
delete it.

### When Houston is closed

Turn on **Run scheduled runs when Houston is closed** under Settings > Scheduled runs
to have them fire on time anyway.

- **What it sets up.** A small background process starts when you log in (a
  LaunchAgent on macOS, a systemd user service on Linux, an entry in your user's Run
  key on Windows), for your user only and without admin rights. It runs the Houston app with
  no window, so it uses the keys you saved in the app.
- **How its runs behave.** Each fires as a background chat, like one started from the
  terminal: anything that needs your approval is declined, and ask_user gets "use your
  best judgment". Open the chat afterwards to see what it did.
- **Opening Houston while it runs.** On macOS the daemon is the app itself, so the Dock,
  Finder, Spotlight and `houston://` links reach it first; it passes each one on to the
  app, which opens (or comes forward) as usual.
- **While Houston is open,** the app fires scheduled runs itself and the daemon waits.
  An occurrence is only ever fired once, whichever of them gets to it.
- **Turning it off** stops the process and removes it from login. After an update
  moves the app, Houston points the login item at the new copy the next time it opens.

From the terminal, the daemon reads keys from `cli-credentials.json`. It starts at
login without your shell, so a key you only export there (`ANTHROPIC_API_KEY`,
`HOUSTON_API_KEY_<ID>`, ...) never reaches it. `install` refuses while a provider your
saved schedules use, or your default model's provider, has its key only there, and
names the `houston providers set-key <id>` command that stores it; for any other
provider it only warns. A key is never copied into the login item itself.

| Command | Does |
| --- | --- |
| `houston schedule-daemon` | runs it in the foreground until Ctrl-C |
| `houston schedule-daemon install` | starts it at login, and now |
| `houston schedule-daemon uninstall` | stops it and removes it from login |
| `houston schedule-daemon status` | says whether it is installed and running |

One daemon runs per profile; a second one exits at once. The app and the terminal use
the same login item, so neither replaces the other's: `install` refuses while the app's
is on, and the app leaves one the terminal installed alone. On Windows, `install`
refuses a profile moved with `HOUSTON_DATA_DIR`, which a login entry there can't keep.

## Review and multi-step tools

| Tool | Does |
| --- | --- |
| `review_changes` (or `/review`) | an adversarial review of uncommitted changes |
| `todo_write` | keeps a task list for multi-step work, rendered live in the transcript and, in the desktop app, pinned above the message box while a turn runs or items are left |
| `pr_sweep` | tracks batch pull-request work (author new PRs from a task list, or process a batch of existing open PRs) |
| `show_images` | shows you image files the agent produced |
| `render_mockup` | screenshots an HTML mockup without a dev server (desktop app) |
| `view_localhost` | loads and tests a page from your local dev server (desktop app) |
| `browser_session` | keeps a page from your local dev server open across calls, to test a flow step by step (desktop app) |

### Reviewing changes

`review_changes` (or `/review`) reviews uncommitted changes for correctness, security,
and quality. `/review` takes what to review:

- `/review main` reviews everything since this branch split from `main`, committed and
  uncommitted (`review_changes` with base `main...`).
- `/review #12` (or `12`, or the pull request's URL) reads that pull request with
  `gh_pr_view`. When its branch is checked out here, it is reviewed against its base
  branch and confirmed issues are fixed; otherwise the findings are reported without
  changing files.
- `/review src/api` (or `./src`, `src/`) limits the review to those paths. A word that
  could be a branch or a path is reviewed as a branch when one by that name exists, and
  as a path otherwise; words after the first are always paths (`/review main src/`).

1. An independent read-only reviewer runs per dimension, each in a fresh context.
2. A skeptical verifier re-checks every candidate against the real code and drops
   false positives.
3. You get the confirmed findings.

- **Live.** Findings appear under the review as each reviewer reports them, marked
  unverified, and update in place as the verifier confirms or rejects them. Once the
  review ends, rejected findings fold into a "dropped as false positives" line you can
  expand.
- **Click a finding** to see why it matters and the suggested fix.
- **Options:** scope it to a `base` branch or specific `paths`; raise `effort` to
  `high` to verify each finding with several independent skeptics; pass `model` to run
  the reviewers and verifiers on a cheaper sibling model; pass `context` to state
  decisions you already settled, so the reviewers treat them as intentional.
- **Repeat reviews.** A later review in the same run tells its reviewers what the
  earlier ones confirmed or rejected, so they don't raise those again. After two
  reviews, the same unchanged diff isn't reviewed a third time, and a run gets at most
  four reviews.

### Showing images

`show_images` shows image files the agent produced, such as screenshots of an app or
rendered mockups.

- **Desktop app:** a captioned gallery. Click any image to open it full size, step
  through the set with the arrow keys, compare it with a "before" image using a slider
  when the agent paired one, copy it, save it, show it in the Files panel, or open it
  in its default app.
- **Terminal:** each image is a clickable link to its file.
- **No approval needed.** It only reads image files (PNG, JPEG, GIF, or WebP, up to
  5 MB each, 12 per gallery) inside the project.
- Images go to the model scaled down to at most 1568 pixels on their long side; the
  chat keeps the full-size originals.

### Rendering a mockup

`render_mockup` (desktop app) turns an HTML mockup file in the project into
screenshots without a dev server, shown as a gallery marked "Mockup from code".

- **Sizes and themes:** desktop, tablet, or mobile; light or dark; or a custom size.
- **Locked down.** The page runs in a hidden browser that can load its own files from
  the project folder, but nothing from the network or elsewhere on your computer.
- **No approval needed.** It writes nothing.

### Viewing your running app

`view_localhost` (desktop app) loads a page from a dev server on your computer in a
hidden browser, and shows the agent a screenshot plus the page's visible text and
console output.

- **Steps.** It can run steps first: fill a field, click or double-click, press a key
  such as Enter or Escape, wait for an element, check that some text is or isn't
  shown. So the agent can try a flow such as logging in or submitting a form, and get
  a pass or fail for each step.
- **Several views at once.** It can capture the page in several viewports or color
  schemes in one call (desktop, tablet, or mobile; light or dark; or the full page
  height), shown as a gallery marked "Running app". Steps then run with only one of
  them.
- **One call, one flow.** Each call starts from a fresh page load, so a flow runs
  within one call.

**Safety:**

- Each host asks once per chat, since a page can load from the internet. A call with
  steps asks once more per host, and that approval lists each step (never the text
  being typed).
- Text typed into a password field is never shown back to the agent.
- Steps can't download or upload files, or use your camera, microphone, or location.
- The page itself can't navigate away from localhost. What it loads (images, scripts,
  fonts) may still come from public hosts, so pages render as they do in your browser;
  private network addresses are blocked.

### Testing a flow step by step

`browser_session` (desktop app) keeps one page from your local dev server open for the
rest of a turn, so the agent can test a flow across several calls instead of fitting
it into one. Cookies, storage, and what's on the page (a login, a half-filled form)
carry over between calls. Its actions:

- **open** loads a localhost URL, in the page already open when there is one.
- **act** runs the same steps as `view_localhost` on the current page. A step can name
  an element by its ref from the last snapshot (like `e12`) instead of a CSS selector.
- **snapshot** returns the page's accessibility tree (roles, names, states, and a ref
  for each element) with a screenshot.
- **console** and **network** return the page's recent console messages, and its recent
  requests with method, URL, status, and timing.
- **close** ends the session. It also closes on its own when the turn ends.

**Safety** is the same as `view_localhost`: the same hidden, locked-down browser, only
localhost pages, the same blocks on private network addresses, downloads, uploads, and
device permissions, and the same approvals (see Network calls in full auto). Each session has
its own cookies, never shared with another chat, `view_localhost`, or the app, and
cleared when it closes. Snapshot elements are marked with a `data-houston-ref`
attribute so their refs stay stable.

## Hooks

Hooks (Settings, *Hooks*) run your own shell commands at set points in the agent loop.
Each hook names an event and, for tool events, a matcher glob on the tool name. A
Notification hook's matcher globs the kind of wait instead (`tool_approval`,
`tool_question`, `plan_ready`, `elicitation`), and a SubagentStart or SubagentStop
hook's globs the agent's name (a custom agent's name, else `research` or `writable`). The other events match only an empty or
`*` matcher.

### Events

| Event | When | What it can do |
| --- | --- | --- |
| **PreToolUse** | before a tool call runs | block the call, approve it (skipping the approval prompt), or rewrite its arguments |
| **PostToolUse** | after a tool call | append output to the tool result so the agent sees it (auto-format after every edit, run tests after a write) |
| **UserPromptSubmit** | when you submit a message, before the turn runs | block the prompt or inject extra context |
| **SessionStart** | once when a run begins | add context to the system prompt |
| **Stop** | when the agent would end its turn | force another turn with the reason fed back ("run the tests before you stop"), bounded so a hook can't keep the agent going forever. On the turn's last step there is no step left: the reply stays the answer, the reason is shown as a notice, and the turn ends at its step limit |
| **PreCompact** | before the conversation is compacted (automatically, by `/compact`, or by **Summarize from here** or **up to here**) | fold context into the material being summarized, so it survives compaction |
| **Notification** | when the agent stops to wait for you: an approval, a question, a plan to review, or an MCP server asking for input | observe only, e.g. play a sound or send yourself a desktop alert. It runs alongside the wait and can't answer it |
| **SessionEnd** | once when a run ends, however it ended | observe only, e.g. log the session or clean up. Its `reason` is `completed`, `aborted`, `error`, or `limit` |

| **SubagentStart** | when a dispatched subagent starts | add context to the subagent's task |
| **SubagentStop** | when a dispatched subagent ends, however it ended (a report, a limit, a stop, an error) | add context to the report the agent gets back |
| **PostCompact** | after a compaction lands (any of the three) | add context to the new summary, so it carries into the rest of the run |

SubagentStart, SubagentStop, and PostCompact hooks can add context and show a
`systemMessage`, but they can't block, approve, or rewrite anything, and a non-zero exit
changes nothing.

Notification and SessionEnd hooks only observe. Their exit code and any JSON they print
change nothing: they can't block, approve, rewrite, or add context.

### The exit-code contract

The simplest way to write a hook:

- a non-zero exit blocks the blocking events (PreToolUse, UserPromptSubmit, Stop)
- plain stdout and stderr are fed back to the agent

### JSON output

For finer control, a hook prints a single JSON object on stdout:

| Field | Effect |
| --- | --- |
| `decision` | `"block"` vetoes the action even on a zero exit; `"approve"` (PreToolUse only) skips the prompt your approval mode or one of your own `ask` rules would show (see below). A block always wins over an approve. |
| `reason` | a human-readable explanation, fed back to the agent (and shown with a block) |
| `additionalContext` | extra context added where the event fires: the tool result (PreToolUse), your message (UserPromptSubmit), the system prompt (SessionStart), or the material being summarized (PreCompact) |
| `updatedInput` | (PreToolUse only) replacement arguments the tool runs with |
| `systemMessage` | a note for you, never added to the model's context |

**Rewrites are re-checked.** A rewrite that fails the tool's schema fails the call
rather than falling back to the original arguments. Rewritten arguments are matched
against your permission rules again, so the approval decision is made on what will
actually run: a rewrite that lands on a deny rule is refused outright, even if the
hook also approved. A hook can tighten policy, but it can never loosen a managed or
project deny.

**What an approve can skip.** Only your own hooks (Settings) can approve; an `approve`
from a project's `.houston/settings.json` hook is ignored, even in a trusted folder.
And it skips only the ordinary prompt: the one your mode shows, or one from your own
`ask` rule. The checks that ask in every mode still ask: a managed or project `ask`
rule, a shell command that reads a credential store or can throw away work, reading
or changing a credential file, a memory save or session launch after the chat has read
outside text, and, on a host without a sandbox, running shell unconfined before you
have chosen "Allow for this chat" on such a prompt.

### How hooks run

- **Several matches** run in order. Any block wins, and the last rewrite wins.
- **Each hook gets 60 seconds** unless it sets its own `timeout` in seconds (1 to 600),
  for example `{ "event": "Stop", "matcher": "*", "command": "npm test", "timeout": 300 }`.
  The Hooks page, `/hooks add`, and `/hooks edit <n>` ask for it too. In the terminal,
  `/hooks` lists your hooks, numbered, then this project's own hooks read-only, saying
  whether the folder's trust lets them run; `/hooks edit <n>` keeps each field you
  answer with Enter, and `/hooks remove <n>` deletes one. One still running then is stopped and
  its output ignored. A PreToolUse or UserPromptSubmit hook that times out still blocks, with a
  message saying it timed out; a Stop hook that times out lets the turn end.
- **Sandboxed:** hooks run in the same project sandbox as `run_shell`, with no
  network.
- **Failing safe:** a hook that can't be started counts as failed, so a PreToolUse or
  UserPromptSubmit hook that can't run blocks rather than lets the action through.

### Environment variables

| Variable | Holds |
| --- | --- |
| `$HOUSTON_HOOK_EVENT` | the event name |
| `$HOUSTON_TOOL_NAME` | the tool name for tool events; for Notification, what Houston is waiting on (such as `tool_approval`); for SubagentStart and SubagentStop, the subagent's name; for the other events, the event name |
| `$HOUSTON_TOOL_INPUT` | the tool's arguments |
| `$HOUSTON_TOOL_RESULT` | the tool result (PostToolUse) |
| `$HOUSTON_USER_PROMPT` | your message (UserPromptSubmit), or the subagent's task (SubagentStart) |

**Large payloads.** A payload over 16 KB (a large write, a long tool output, a long
pasted prompt) is too big for an environment variable, so it's written to a private
temp file instead. The variable is left unset, and `$HOUSTON_TOOL_INPUT_FILE`,
`$HOUSTON_TOOL_RESULT_FILE`, or `$HOUSTON_USER_PROMPT_FILE` holds the file's path. A
hook that may see large payloads should read whichever of the two is set. The file is
removed once the hooks finish.

### JSON on stdin

Every hook also gets the same context as one JSON object on stdin, with payloads inline
whatever their size, so a script can read it with `jq` or any JSON parser instead of the
variables:

| Field | Holds |
| --- | --- |
| `hook_event_name` | the event name |
| `session_id` | the conversation's id |
| `transcript_path` | the conversation's saved transcript file, when it has one |
| `cwd` | the project folder |
| `tool_name`, `tool_input` | the tool call (PreToolUse, PostToolUse, and a Notification about an approval) |
| `tool_response` | the tool result (PostToolUse) |
| `prompt` | your message (UserPromptSubmit) |
| `notification_type`, `message` | the kind of wait and a one-line description (Notification) |
| `reason` | how the run ended (SessionEnd) |
| `agent_name` | the subagent's name (SubagentStart, SubagentStop) |
| `prompt` | the subagent's task (SubagentStart) |
| `agent_status`, `agent_report` | how the subagent ended (`done`, `error`, `aborted`, `step-limit`, `stalled`) and the report it returned (SubagentStop) |
| `summary` | the new summary (PostCompact) |

Fields that don't apply to the event are left out. A hook that doesn't read stdin can
ignore it.

## Plugins

Drop a JS file in `.houston/plugins/` to register *observational* lifecycle hooks for
logging, metrics, or notifications:

`houston.on('onToolStart' | 'onToolResult' | 'onUserMessage', fn)`

- **Opt-in, twice.** A plugin runs only when both hold: `"projectPlugins": true` is
  set in your settings.json (off by default), and you trusted this folder (see
  "Trusted folders") while its plugin files were exactly what is on disk now. The
  setting alone never runs anything: a folder you haven't trusted, including a fresh
  clone, never runs its plugins. Adding or editing a plugin file turns the folder's
  trust off until you trust it again, and the agent changing one always asks first.
  Settings lists the open project's plugins on the Hooks page.
- **Not a sandbox.** A plugin is ordinary code that runs with your permissions and
  network. Its separate context only guards against accidents, not a hostile plugin,
  which is why it needs both the setting and folder trust.
- **Observe only.** A plugin can't block or change a call; use a PreToolUse shell hook
  for that.
- **Can't break a run.** A plugin that throws or runs slowly is caught and ignored.
  Each hook call gets 1 second: synchronous code still running then (a busy loop, a
  runaway regex) is stopped, so a stuck plugin can't freeze the app or the terminal.
- **Failures are reported, not printed.** A plugin error is written to `houston.log`
  and shown once as a notice in the chat.

## MCP servers

Connect Model Context Protocol servers in Settings: a local **stdio** process, or a
remote **HTTP** (streamable) or **SSE** endpoint.

- **Naming.** Their tools are offered to the agent as `mcp__<id>__<tool>`.
- **Approval.** MCP tools always require approval.
- **Results.** Text in a tool's result reaches the agent fenced as untrusted content.
  Images are attached for the agent to see (up to 8 per result, 5 MB each) when the
  current model accepts images; otherwise the result says an image was left out and
  why. An embedded resource's text is included (up to 20,000 characters), and a
  resource link shows as its name, address and type.
- **Many tools, loaded lazily.** With more than 15 MCP tools connected, Houston loads
  their schemas on demand: they join the `find_tools` catalog (see "Tools loaded on
  demand" under "Context, worktrees, and history"), and the agent pulls in only the
  tool definitions it needs instead of sending every schema on every request.

### Adding a server

Under the server list in Settings > MCP Servers:

- **+ Add MCP server** adds an empty entry to fill in by hand.
- **Recommended** lists a few well-known servers: the protocol's reference
  servers (Filesystem, Git, Fetch, Memory, Sequential thinking, Time), GitHub's hosted
  server, and Playwright. **Review** opens one with its command and arguments (one per
  line) filled in, the open project's folder where it needs one, for you to check and
  edit. **Add server** saves it switched off unless you tick **Switch it on now**. This
  list ships with Houston; nothing is downloaded to show it. Each entry names an
  exact package version (`@modelcontextprotocol/server-memory@2.1.1`), so `npx` or
  `uvx` runs that release rather than whatever was published last; edit the version
  to upgrade.
- **Browse registry** searches the official MCP Registry
  (registry.modelcontextprotocol.io) by name, or lists everything with an empty search.
  Each result shows its description, version, how it is delivered (npm, PyPI or Docker
  package, or a remote address) and its repository. **Review** opens the same form as
  above: npm packages run with `npx`, PyPI packages with `uvx` and Docker images with
  `docker run`, each pinned to the exact version listed; remote servers connect over
  HTTP (streamable) or SSE. Variables and headers the entry asks for get one field each,
  stored encrypted like any other. Houston chooses the command itself and leaves out the
  publisher's own `npx`, `uvx` or `docker` options, saying which ones so you can add
  any you need. A package with no exact version, or one that runs as a local web server,
  can't be added from here. Registry text is written by each publisher: Houston only
  shows it, never runs it or passes it to the agent. Searching sends only your search
  words to the registry.
- In the terminal, `/mcp search <query>` lists registry results, and
  `/mcp add-from-registry <name>` (the full name the search shows) walks through the
  same conversion for a local package, asks for its variables, and adds it switched off
  on a yes. Remote registry servers are added in the desktop app.
- **Paste JSON** takes the `{ "mcpServers": { "<name>": { ... } } }` object that server
  instructions usually give (a `servers` map or Houston's own list works too). **Read
  it** shows each server it found and anything it couldn't read; adding them saves them
  switched off, skipping any id you already have.

Nothing runs until a server is saved and switched on; `npx` and `uvx` servers then
download their package the first time they start.

In the terminal, `/mcp` lists the servers, numbered, and edits them:

- `/mcp add` asks for a local (stdio) server's name, command, arguments, working
  directory, and environment.
- `/mcp add --url <url> [name]` adds a remote streamable HTTP server (add `--sse` for
  the older HTTP+SSE transport), switched on, after you confirm it. Without a name, it
  is named after the URL's host. It carries no headers: if the server asks you to sign
  in, run `/mcp login <n>`; one that needs a token header is set up in the desktop app.
- `/mcp enable <n>` and `/mcp disable <n>` switch a server on or off, the same switch
  as the checkbox in Settings, and it is saved. A disabled server isn't started and its
  tools are off from your next message.
- `/mcp reconnect <n>` (or `/mcp reconnect all`) restarts a server's connection now and
  says whether it came back, without waiting for the 30 seconds Houston otherwise
  leaves a failed server alone.
- `/mcp edit <n>` changes what a local server runs (command, arguments, working
  folder) or a remote server's URL, with today's values as the Enter answers, and saves
  on a yes. Environment and header values stay as they are and are never shown.
- `/mcp catalog` lists the recommended servers Settings offers, and
  `/mcp add-from-catalog <n>` (or its id) reviews a local one, with this folder filled
  in where the entry asks for the project, and adds it switched off on a yes. A
  recommended remote server that needs a token header is added in the desktop app.
- `/mcp remove <n>` deletes one.

From a shell, without a session, `houston mcp` does the same with server names instead
of numbers:

| Command | What it does |
|---|---|
| `houston mcp` (or `houston mcp list`) | lists the servers, connecting each switched-on one to say whether it works; exits 1 when one fails to connect |
| `houston mcp add <name> -- <command> [args...]` | adds a local (stdio) server, switched on; everything after `--` is the command and its arguments, as typed |
| `houston mcp add --url <url> [name] [--sse]` | adds a remote server, switched on (`--sse` for the older transport); http(s) only, with no user name or password in the URL |
| `houston mcp remove <name>` | deletes one |
| `houston mcp login <name>` / `houston mcp logout <name>` | signs in to (or out of) a remote server, the same way as `/mcp login` |

Changes are saved to the same settings the desktop app and every session read, and
apply from the next message.

### Signing in

Remote servers take custom headers (such as a static `Authorization: Bearer` token),
or **OAuth** for servers that need a sign-in:

- **Sign in:** click *Sign in (OAuth)* on the server in Settings (desktop), or run
  `/mcp login <n>` (terminal) or `houston mcp login <name>` (a shell). Houston
  discovers the server's authorization server, registers itself as an OAuth client
  automatically, and opens the browser to authorize. In the terminal it also prints
  the sign-in address, for when no browser opens: open it in a browser on the same
  machine, since the sign-in finishes at a local address there.
- **Tokens** are stored encrypted, sent as the bearer on every connection, and
  refreshed automatically when they expire. If the server rejects a token in the
  middle of a session, Houston refreshes it and reconnects, and the agent retries the
  call; when the refresh fails too, the server shows as needing sign-in.
- **Sign out** (or `/mcp logout <n>`) forgets them.
- An explicit Authorization header, when set, takes precedence over OAuth tokens.

### Local (stdio) servers

- Give them a working directory and environment variables in Settings, or through the
  `/mcp add` prompts.
- The spawned process gets a base environment with credentials stripped, so a token
  the server needs must be listed explicitly.
- Environment values are treated as secrets and stored encrypted, like header values.
- Disconnecting a server, or quitting Houston, stops everything the server started,
  not just its own process: a launcher such as `npx`, `uvx`, or `sh -c` doesn't leave
  the real server running. A server that hasn't exited two seconds after being asked
  to is force-stopped.
- On Windows, a command such as `npx` that is installed as a `.cmd` script runs
  through `cmd.exe`. Its arguments can't contain `"`, `%`, `!`, or a line break there;
  a server whose arguments need one fails to start with an error saying so.

### Resources and prompts

When a server exposes MCP resources or prompt templates, the agent gets meta-tools to
discover and fetch them: `mcp_list_resources` / `mcp_read_resource` and
`mcp_list_prompts` / `mcp_get_prompt`.

- They see only the chat's own servers. Another chat's servers may be connected at
  the same time (a trusted project's `proj-*` server, say), but they aren't listed,
  and reading from one is refused.
- A permission rule over a server covers its resources and prompts too: their
  subject is `mcp__<server>__<uri or prompt name>`, so a deny on `mcp__proj-db__*`
  blocks `mcp_read_resource` and `mcp_get_prompt` for that server. The approval
  prompt names the server.
- Listings are fenced as untrusted text, since each server writes its own names
  and descriptions.

You can run a server's prompt yourself too: each prompt of the chat's connected servers
is a slash command, `/mcp__<server>__<prompt>`, listed in the command menu under MCP
prompts in both clients and in an editor over ACP. A server shows up there once it has
connected (after the chat's first turn, or `/mcp reconnect`).

- **Arguments** follow the prompt's declared ones, shown beside the name
  (`<required> [optional]`): words fill them in order, and the last takes any words
  left over, so `/mcp__docs__summarize the release notes` passes the whole phrase.
  `name=value` sets one by name; quote a value with spaces (`tone="very formal"`). A
  quote counts only at the start of a word or right after `name=`, so an apostrophe
  (`doesn't`) stays part of its word. A missing required argument says what the
  command takes.
- **Names** are cleaned: anything in a prompt's name other than letters, digits, `_`
  and `-` becomes `_`.
- The prompt the server returns is sent as your turn, shown as the command you ran.
  Because the text is the server's, the chat then counts as having read outside text:
  later memory writes and session launches ask first, as after any MCP call.
- Only the chat's own servers are offered: yours, and a trusted folder's project
  servers.

Houston also:

- honors `list_changed` notifications, so tools, resources, and prompts refresh live
- keeps long tool calls alive while the server reports progress
- caps any single MCP result, so a runaway server can't flood the context window

### Checking a server

- `/mcp tools <n>` lists exactly which tools a server exposes. A count tells you it
  works; the names tell you what you just handed the agent.
- `/mcp` in the terminal and the Settings panel show each server's live status:
  connected with a tool count, needs sign-in, or the last connection error (with the
  `/mcp reconnect <n>` that retries it, in the terminal).
- When a server is down at the start of a turn (it failed to start, timed out, or needs
  sign-in), the chat shows a notice naming it, once per chat until its status changes.
  The turn goes on without that server's tools.
- Stop works during a slow MCP call: the call ends at once and the server is told the
  request was cancelled.

### Server questions (elicitation)

A server can ask for input in the middle of a tool call, such as a region, a project
name, or a confirmation.

- **Desktop app:** a small form naming the server, with typed fields and Submit,
  Decline (the server is told no), or Cancel (closed without an answer either way).
  Your answer goes to that MCP server, not to the model.
- **Terminal:** an inline prompt (decline with `n`, cancel with Ctrl-D). Each field
  shows the shape the server expects when it names one, such as `email` or `date`.
- **Headless or background runs:** declined automatically, so nothing hangs waiting
  for a user who isn't there, and the server proceeds along its no-answer path.
- Stopping the run cancels any open request.

### Protocol versions

Houston speaks MCP protocol versions 2026-07-28, 2025-11-25, 2025-06-18, 2025-03-26, and
2024-11-05. When it connects to a stdio or streamable HTTP server, it first asks which
versions the server speaks (`server/discover`):

- A server that speaks 2026-07-28 needs no handshake: each request carries the
  protocol version and what Houston supports. Questions it asks during a call come
  back as part of the call's answer and are shown the same way as before; Houston
  answers them and sends the call again. Over HTTP, change notifications come on a
  `subscriptions/listen` stream, and Stop closes the call's stream.
- A 2026-07-28 server may run a long tool call as a task (the Tasks extension).
  Houston follows it until it finishes, shows the server's status messages on the
  call while it runs, answers its questions the same way, and cancels it on Stop. The
  result is treated like any other tool result.
- Any other server gets the older `initialize` handshake, asking for the newest
  version it accepts. Over stdio both questions go out together, since an older
  server may never answer the first. The legacy HTTP+SSE transport always uses the
  handshake.
- A server that answers with an older supported version still works, but server
  questions need 2025-06-18 or later: an older server's requests for input are declined.
- Server questions are answered as forms. A request to open a web page instead (URL
  mode) is refused, since Houston does not offer it.
- Before 2026-07-28, over streamable HTTP, a stream the server closes early is resumed
  where it left off (the server sends event ids), so a server that polls this way loses
  no replies. 2026-07-28 streams are not resumable.
- A server that only speaks a version outside that list fails to connect, and its
  status names the version it asked for. A 2026-07-28-era server that wants another
  stateless version fails the same way, without falling back to the handshake.

## Shell sandbox and network

Shell commands run under the host OS sandbox where one exists, confined to the
project folder: writes outside the project are blocked, and network access is off by
default.

| Platform | Sandbox |
| --- | --- |
| macOS | Seatbelt (`sandbox-exec`) |
| Linux | bubblewrap (an unprivileged user namespace), when it works on the host. Not on a stock Ubuntu 24.04 or later: see below. |
| Windows | none broadly available, so shell commands run unconfined. Houston reports them as not sandboxed and never auto-approves one: a headless run refuses them unless you pass `--allow-unconfined-shell`. |

Where shell commands run unconfined, every approval for one says so, in the app, the
terminal, and an editor, next to any other warning that applies (such as a command that
changes a credential file).

**Linux: when bubblewrap can't confine.** bubblewrap needs the `bubblewrap` package and
permission to create user namespaces. On **Ubuntu 24.04 and later**, AppArmor's default
setting (`kernel.apparmor_restrict_unprivileged_userns=1`) blocks that, so out of the
box shell commands there run **unconfined**. It also can't confine inside a Docker or
Podman container. To see whether it confines on your machine, run `houston doctor` (or
`/doctor`): when the shell sandbox says `NOT enforced`, it names the cause and the fix.
The app's **No sandbox** badge shows the same on hover. The two fixes for Ubuntu:

- **An AppArmor profile that lets `/usr/bin/bwrap` create user namespaces**
  (recommended; newer Ubuntu releases ship such profiles). The restriction stays on for
  every other program, but any local program can use `bwrap` to get a namespace.
- **Turn the restriction off:** `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`
  (add it under `/etc/sysctl.d/` to keep it after a reboot). Simpler, but every program
  can create user namespaces again, which is the kernel attack surface Ubuntu restricted.

Restart Houston after either. The full steps, including the profile to paste, are in
`docs/sandboxing.md` in the Houston repository.

A headless run (`houston -p`) on a host with no working sandbox **refuses shell
commands**, even under `--full-auto`, and says so on stderr before the run starts, with
the cause and fix. To run them anyway, unconfined and with your full user access, pass
`--allow-unconfined-shell` together with `--full-auto` (or `--on-approval allow`); the
run then prints a loud warning instead. Its `--json` init line carries `sandbox` (with
`enforced: false`) and `allowUnconfinedShell`.

The structured file tools stay confined to the project on every platform.

**Working across repos.** **Additional folders** (Settings) adds folders to the file
tools' allowed roots and to the shell sandbox. In the terminal, `--add-dir <dir>`
(repeatable, for both `houston` and `houston -p`) and `/add-dir <dir>` do the same
for the current session only, without saving anything; `/add-dir` alone lists them.
`/cd <path>` moves the terminal session itself to another folder (Tab completes the
path; it must already exist): the folder's trust question is asked if it has one, its
`AGENTS.md`, project settings and commands apply from the next message, the status
line shows it, and the chat moves with it, so `/resume` and `--continue` find it
there. Bare `/cd` says where the session is. In the desktop app, open the other folder
with the project folder button; it starts a new chat there.

**Environment.** Shell commands and local MCP servers inherit your environment minus
credential-shaped variables (names like `*_TOKEN`, `*_API_KEY`, `*_PASSWORD`, `*_PAT`,
`*_DSN`, `AWS_*`). A `*_URL` or `*_URI` variable is kept without its `user:password@`
part, so `DATABASE_URL=postgres://me:pw@db/app` arrives as `postgres://db/app`. A
command that needs a credential has to get it another way, such as a config file it
reads; an MCP server gets it from the server's own environment settings.

### Network for shell commands

Network from `run_shell` always goes through the egress allowlist (see "Egress
allowlist" below), never straight out. The sandbox can read your whole filesystem, so
blanket outbound access plus full auto would be a one-command read-and-exfiltrate; the
allowlist bounds where a command can send anything.

**When shell commands have network:**

- **Full auto:** from the start, through the allowlist. Installing dependencies,
  cloning, and fetching toolchains just work.
- **Ask / auto-edit:** commands start offline, and Houston asks once, the first time
  one fails for lack of network (the **shell-network consent** below). Approving a
  command, even for the whole chat, never grants network by itself, and until the chat
  has the grant, each shell approval prompt says the command runs offline.
- **Egress set to "All domains":** there is no allowlist to bound it, so even full
  auto starts offline and asks once, the first time a command fails for lack of
  network (the **shell-network consent**). Declining runs commands offline instead of
  blocking them.

A command that needs the network and doesn't have it (cloning, installing
dependencies, `gh`, `curl`) isn't impossible; it just needs that grant.

**Headless runs** (`-p`) have no prompt to grant it from:

- Under `--full-auto`, shell commands have network through the allowlist from the
  start.
- `--allow-shell-network` lets shell commands reach the network for that run under any
  policy. It isn't remembered for the next run.
- `--on-approval allow` alone never grants it under ask or auto-edit, since it
  approves each command the way "Allow once" does.

**Installs behave well offline and online:**

- Offline, npm, pip, and cargo skip their usual retries, so an install that needs the
  network fails in about a second instead of a minute or more.
- Package-manager caches (npm, pip, yarn) are redirected to a writable temp folder, so
  installs need no cache workaround once network is on.
- On macOS, Python's bytecode cache goes there too, since the system `python3` keeps it
  under `~/Library/Caches`, which the sandbox can't write.

### Finding your toolchain

An app opened from the Dock doesn't read your shell startup files, so Houston adds the
usual places runtimes live to the shell's `PATH`: Homebrew, nvm's default Node, fnm,
Volta, mise, asdf, pyenv, rbenv, and the per-user bin folders of Rust, Go, Bun, and
Deno.

A sandboxed command may stop processes it started (build tools do this with their
workers), but nothing outside its own sandbox.

### When a runtime is missing

If a command fails because Node.js, Python, Go, Rust, Deno, or Bun isn't installed:

- the transcript says so and offers **Install**, which runs the install command (for
  example `brew install node`) in a new tab of the built-in terminal, outside the
  sandbox, so you can watch it and answer any prompt
- there's also a link to the official download page
- the agent is told not to attempt system installs itself, and to wait for you rather
  than write code it can't run

The terminal clients print the same install command.

### Egress allowlist

Granted shell network isn't unrestricted. On macOS and Linux it's routed through a
local proxy Houston controls, and the OS sandbox blocks any direct connection, so the
proxy is the only road out.

**The proxy allows a destination only if its domain is on the allowlist:**

- a built-in set of development infrastructure: package registries such as npm, PyPI,
  crates.io, RubyGems, Maven, and Go, and code hosts such as GitHub, GitLab, and
  Bitbucket
- plus any domains you add in Settings under **Sandbox egress**

**How it behaves:**

- Each entry also covers its subdomains.
- A deny list wins over every allow.
- Edits apply immediately, mid-run.
- A refused destination fails with an `EGRESS_BLOCKED` message naming the domain.
  That's policy, not an outage.
- In a chat, Houston then asks whether to allow that host for the chat: **Allow for
  this chat** or **Keep blocked**. It asks even when the command hid the error (piped
  its output away, or ran in the background), because the proxy reports the refusal
  itself. An allowed host is that exact name, not its subdomains, for this chat's shell
  commands only, and the answer holds until Houston quits. A deny-list entry or a
  private address is never offered. Headless runs keep the host blocked and tell the
  agent so.
- A plain-HTTP request whose `Host` header names a different host than its URL is
  refused (400), so a request can't reach another site behind an allowed one's server.
- Only HTTP(S) flows through the proxy, so other protocols (SSH, for example) are
  blocked under the allowlist. Use HTTPS remotes inside the sandbox, or switch the
  egress mode to "All domains" (Settings) to restore unrestricted granted network.
- On Windows, where no OS sandbox exists, the allowlist can't be enforced.

**Linux and dev servers.** Each command runs in its own network namespace whenever
shell network isn't granted, and also under the allowlist. So a dev server started
inside the sandbox is reachable only from that same command: not from the Preview
panel, `view_localhost`, or later commands. Granting shell network with "All domains"
restores the shared network. The agent is told this on Linux, and checks web apps with
requests from the command that starts the server.

### Secret redaction

Tool results, the transcript, and logs are scrubbed before the model or the interface
sees them:

- well-known token formats, and this install's stored secrets, become
  `[redacted:…]`
- a `NAME=value` line whose name marks it as a secret (`SESSION_SECRET`,
  `ADMIN_PASSWORD`, `GITHUB_TOKEN`, `STRIPE_API_KEY`, and the like), as `cat .env`,
  `env`, or `grep` prints it, keeps its name but shows the value as
  `[redacted:env-secret]`

So the agent refers to such a value by variable and file rather than repeating it.
A file write that would put a `[redacted:…]` placeholder where a value goes is
refused, so writing back a file it read can't replace the real secret with the
placeholder.

### Credential masking on egress

Houston's own network tools refuse to *send* a credential:

- Before a `web_fetch` or `web_search` leaves the machine, its URL or query is scanned
  for a well-known token format or one of this install's stored secret values. The
  call is refused if one is present.
- The GitHub tools scan everything they send the same way (titles, bodies, comments,
  reviews).

This is the outbound counterpart to secret redaction (which scrubs secrets on the way
back in), so a prompt-injected agent can't leak a key by pasting it into a request.
It covers Houston's own tools; a raw `curl` inside `run_shell` is bounded by the
egress allowlist instead.

### Untrusted content

A fetched page is written by whoever runs the site, an issue comment by whoever
posted it, and an MCP result by whoever wrote what the server relays. So Houston
treats the text these tools return as data, not instructions, without relying on the
agent choosing to see it that way.

**Covered tools:**

- `web_fetch` and `web_search`
- GitHub tools that read issue and pull request text: `gh_issue_view`,
  `gh_issue_list`, `gh_pr_view`, `gh_pr_list`
- GitHub tools that read CI: `gh_run_view`, `gh_run_list`, `gh_pr_checks`. A pull
  request from a fork runs the fork's own workflow files, so its author writes the job
  and step names and everything its steps print to the log.
- MCP tool results and resources

#### Fencing

That text is wrapped in an `<untrusted-content-NONCE>` fence with a fresh random nonce
per call, and the system prompt tells the agent that anything inside is
attacker-controlled. The nonce is what makes the fence hold: with a fixed tag, the
text could close the fence itself and carry on as if it were trusted.

- **Outside the fence:** fields GitHub guarantees, such as an issue's number, state,
  author, and URL, or a CI run's id, outcome, and URL, so the agent can rely on them.
- **Inside the fence:** titles, bodies, labels, branch names, diffs, workflow, job,
  step, and check names, and CI logs.
- **One fence per comment,** with its author shown outside it, so one comment can't
  pass itself off as a maintainer's reply.
- **GitHub writes** (opening, commenting, reviewing, merging, checking out, closing,
  reopening) report the outcome in a line Houston writes, plus the new item's URL, and
  fence everything `gh` printed, since its messages quote titles and branch names.

#### Isolation

Content is scored for injection signals: text telling the reader to ignore prior
instructions, a new persona, an instruction to send data to a URL, references to key
material, text telling the reader to call Houston's own tools, and characters hidden
from a human reader.

A web page or MCP result that looks like an attempt isn't inlined at all. A separate
model call, with no tools and no conversation history, reads it and reports what it
says, and only that report reaches the agent. The isolation is structural: there's
nothing for the content to act through, and no earlier instructions to talk it out
of. If that call fails, the content is withheld rather than passed through.

#### Warning

GitHub text and web search results that look like an attempt stay inline and fenced,
with a warning naming the signals:

- the agent needs an issue's exact repro steps or a pull request's exact diff to do
  its job, and a summary wouldn't do
- search results are short snippets, and any page the agent then opens goes through
  `web_fetch` and its isolation
- diffs and CI logs are fenced but not scored, because code and build output routinely
  contain the phrases the scoring looks for

#### Cost and limits

- Ordinary content is unaffected and arrives verbatim, so documentation and code
  samples stay byte-exact. Only flagged content pays for the extra call.
- The score is deliberately loose, because a false positive costs one model call and
  some fidelity rather than a failed call.
- Bidirectional text controls, which can make text display in a different order than
  it reads, are stripped from all fenced content.
- This is defense in depth behind the approval gate (you still approve network and
  MCP calls), not a replacement for it. The classifier is a heuristic, and anyone who
  knows it's there can word around it.

## GitHub tools

Houston offers dedicated tools for the GitHub loop. They use the `gh` CLI, so it needs
to be installed and signed in.

| Area | Tools |
| --- | --- |
| Pull requests | `gh_pr_create`, `gh_pr_list`, `gh_pr_view`, `gh_pr_comment`, `gh_pr_review`, `gh_pr_checkout`, `gh_pr_checks`, `gh_pr_merge`, `gh_pr_set_state` |
| Issues | `gh_issue_list`, `gh_issue_view`, `gh_issue_create`, `gh_issue_comment`, `gh_issue_set_state` |
| CI runs | `gh_run_list`, `gh_run_view` |
| Repositories | `gh_repo_create` |

**What the less obvious ones do:**

- `gh_pr_review` submits an approve, request-changes, or comment review.
- `gh_pr_merge` lands an open PR (merge commit, squash, or rebase, optionally deleting
  the branch).
- `gh_pr_set_state` closes or reopens a PR, marks a draft ready for review, or converts
  it back to a draft.
- `gh_issue_set_state` closes an issue (as completed, not planned, or a duplicate of
  another issue) or reopens it.

**How they run:**

- **Your own `gh`.** They drive your local `gh`, so no token is stored in the app.
- **Approval.** Each call is network-gated and asks, except that in full auto the ones
  that only read (lists, views, check and run status) run without asking. The ones that
  change something are refused in plan mode.
- **Network on approval.** They run `gh` outside the shell sandbox, so they reach the
  network once approved, unlike a raw `gh` in `run_shell`.
- **Optional.** If `gh` isn't installed, a call to one of these tools fails with a hint
  to install it and sign in, and everything else still works.

## Remembering an instruction (#)

Start a line with `#` to turn it into a standing instruction:

`# always run the linter before committing`

1. Houston asks whether it applies to this project or to you everywhere.
2. It appends the note to the rules file it already reads on every run: `AGENTS.md` in
   the project, or `~/.houston/AGENTS.md` for everywhere.
3. It tells you which file it wrote.

It's for the moment you notice "it should always do X", when you're least likely to
stop and open an editor.

- A path written with `@` in a note (`@~/notes.md`) is kept as text, shown in
  backticks, and never loaded as an import. To import a file, edit the rules file
  yourself.
- `#` alone isn't a note, and a `#` in the middle of a line is ordinary text.
- When the rules file is a symlink (`AGENTS.md` pointing at `CLAUDE.md`, or
  `~/.houston/AGENTS.md` pointing into a dotfiles folder), the note goes into the file
  it points to and the link stays. A project's `AGENTS.md` that points outside the
  project is refused, since Houston doesn't read it as the project's rules either.

## Memory across sessions

Houston remembers what a later session should know, so you don't have to explain the
same thing twice. Where `#` and the rules files hold instructions you write, memory
holds facts the agent learns as it works:

- **About you:** how you like to work, and corrections you gave it (with the reason).
- **About the project:** decisions, constraints, and gotchas the code and git history
  don't show.
- **Where things are:** pointers to outside resources.

It never saves what the repository already records, short-lived task state, secrets,
or text copied from web pages or tool output.

### How it saves and recalls

- **Saving.** The agent saves on its own when it learns one of these, and when you ask
  it to remember something. It updates a memory rather than adding a near-duplicate,
  and deletes one that proved wrong. Each save shows in the chat as a tool row
  ("Remember tests-need-rg", "Update memory", "Forget memory").
- **Recalling.** Each conversation starts with a one-line list of saved memories (name
  and description). The agent reads a memory in full with `recall_memory` when one
  looks relevant, and checks it still holds before relying on it.
- **Scopes.** A memory belongs to this repository (every checkout and worktree of it)
  or to all projects (facts about you).
- **Cost.** The list is captured when a conversation starts and kept until the next
  day, so it doesn't change the prompt mid-chat and the model's cache keeps working. A
  memory saved during a chat shows up in the list from the next conversation on. With
  nothing saved, there's no list at all.

### Approval and safety

- **Approval.** A save follows your approval mode like a file edit: it asks in the
  "ask every time" mode, and runs on its own in auto-edit and full auto. Plan mode
  refuses it.
- **Untrusted content.** Once a conversation has read anything from outside (a web
  page, a GitHub body, an MCP result, a subagent's report, a spawned session's report,
  or a shell command that fetches, like `curl` or `git pull`), every memory save asks
  you first, in every mode. So does a session that such a chat spawned or scheduled,
  since its first message is text the agent wrote there. Compacting the chat
  (`/compact` included) doesn't clear it.
  Neither an allow rule, "Allow for this chat", nor full auto skips it: a memory rides along
  in every later conversation, which is exactly where an injected instruction would
  try to persist.
- **Permission rules** can target a scope: `memory_save(global)`, `memory_delete(repo)`.
- **Limits.** A memory that contains a credential is refused. A turn makes at most 10
  saves and deletes. A headless run reads memories but never saves them.

### Reviewing what it remembers

- **Desktop app:** Settings > Memory lists this repository's and the all-projects
  memories. Read one in full, edit, pin (pinned memories stay at the top of the
  agent's list), or delete with Undo. **Other repositories** shows the memories of a
  repository that moved or was cloned again; **Move here** brings them into the open
  one.
- **Terminal:** `/memory` lists them, numbered. `/memory show|edit|pin|unpin|forget
  <n>` acts on one, `/memory undo` restores the last one you forgot, and `/memory
  folder` prints where they live.
- **Turning it off:** the switch in Settings > Memory, `/memory off` in the terminal,
  or `--no-memory` for one headless run. Turning it off keeps what was saved.

### Where memories live

Each memory is a small markdown file in `~/.houston/memory`, never in the project:

- `global/` for all-projects memories, and `repos/<key>/` per repository (the key is
  the same for every checkout and worktree of it).
- Files are readable only by you. Deleted memories go to `.trash/` and are removed
  after 30 days.
- You can read and edit the files yourself; Houston skips any it can't parse rather
  than failing.

## Project rules

Houston folds a small hierarchy of rules files into the system prompt on each run, in
this order:

1. the global `~/.houston/AGENTS.md`
2. the project's own `AGENTS.md` / `CLAUDE.md` at its root
3. any `AGENTS.md` / `CLAUDE.md` in subfolders, shallowest first

Use them for coding conventions, build and test commands, and house style. Houston
treats them as conventions, not as authority to change tool or permission behavior.

**Writing one.** `/init` has the agent look around the project (README, build files,
tests, CI) and write a short `AGENTS.md` with the exact build and test commands, the
layout, and the conventions it verified. If an `AGENTS.md` or `CLAUDE.md` exists, it
improves that file instead of starting over. In the desktop app, an empty new chat in a
project shows a small card with the folder, branch and detected stack, and either
which rules file is read every run or a **Write one with /init** button.

- **Imports.** Any rules file can pull in others with `@path` imports.
- **Skipped folders.** In a git repository, subfolders the project's `.gitignore`
  excludes (dependencies, build output) are never searched for rules. Outside git,
  well-known dependency and build folders are skipped.
- **No duplicates.** When two files hold the same rules (a `CLAUDE.md` that links to
  `AGENTS.md`, or an identical copy), Houston loads them once.
- **Size cap.** All rules together are capped at 32,000 characters. When they run over,
  the global file is shortened (or left out) first, so your project's own rules still
  fit, and Houston tells the model which files were cut.

### Using `~/.claude/CLAUDE.md`

Houston doesn't load `~/.claude/CLAUDE.md` on its own. To use it everywhere, add this
line to `~/.houston/AGENTS.md`:

```
@~/.claude/CLAUDE.md
```

When Houston finds that file and your global rules don't import it yet, it offers once
to add the line for you (**Import it**) or leave things as they are (**Keep
separate**). Rules after the import line win where the two disagree.

## Context, worktrees, and history

### Compaction

When a conversation grows too large, Houston keeps it inside the model's context
window:

1. it first trims large tool output the agent has moved past (the agent can re-read
   anything it still needs). On a large-window model this starts well before the
   window is nearly full, at about 160k tokens.
2. then it summarizes the older part of the conversation, including the earlier steps
   of one long request

- **Your current request is always kept word for word.**
- **Key facts are kept beside the summary:** your original request, each message you
  sent after it (shortened if long), the task list, the files in play, and, as they stood when it last compacted, the git branch, the
  shell's folder, and the background shells still running.
- **Sized to the model.** The threshold is set automatically from the selected model's
  context window: a large-window model compacts later, a small local model sooner.
  When a model bills long prompts at a higher rate past some size, compaction keeps
  the conversation under that size, and `/context` says where the conversation stands
  against it. Your own limit in Settings governs both trimming and summarizing.
- **Built up, not redone.** The summary is saved with the conversation, so later turns
  extend it instead of re-summarizing from scratch.
- **Summarized as the model saw it.** Output already trimmed in step 1 goes to the
  summarizer trimmed too, and a long stretch is summarized in pieces sized to the
  model, so the summary request itself never outgrows the window.
- **A failed summary is reported.** If summarizing fails, a notice says why and the
  turn carries on. Houston tries again once the conversation has grown, not on every
  step; a request the model refuses as too long still triggers a summary right away.
- **Nothing disappears on screen.** The full transcript stays visible; only what's sent
  to the model is compacted.
- **Settings:** in Settings, *Agent Behavior*, *Context window*, choose Automatic,
  a share of the context window (for example 50%), a token count, or Off. Your own
  limit can only make compaction start sooner: it never goes past 80% of the window
  or above a long-context price tier, which still apply as a ceiling. `/context`
  shows where compaction will start and whether your setting or the automatic
  sizing set it.
- **`/compact` on demand.** It shows progress (including when it retries a slow or
  overloaded model) and can be cancelled: **Cancel** in the desktop app, **Esc** or
  **Ctrl-C** in the terminal. A long chat is summarized in parts, and it gives up if
  one part takes more than 3 minutes. It continues from the summary Houston already
  keeps for the chat when that still applies (not when you give it a focus). A
  cancelled or failed compaction changes nothing, and it never overwrites the chat if
  a turn started or a new message arrived while it was summarizing; run it again
  instead.
- **Steer what it keeps.** Text after the command tells the summarizer what to keep in
  full detail: `/compact keep the database migration decisions`. The summary still
  carries the goal, the current state, and the next steps. It works the same in the
  desktop app, the terminal, and an editor over ACP; the focus is capped at 2,000
  characters.

### Tools loaded on demand

Every tool definition sent to the model costs context on every request, so Houston
preloads only the tools a coding task uses all the time:

- reading, searching, and editing
- the shell, the todo list, questions, and plans
- research subagents, skills, and the web
- git status and diff

The rest are listed with a one-line summary in a `find_tools` catalog, and the agent
loads one when it needs it: the GitHub tools, scheduled runs, spawned and proposed
sessions, the localhost preview, images and mockups, notebook editing, `ast_grep`,
`review_changes`, `recall_history`, `pr_sweep`, saving and deleting memories, and
writable subagents.

- A loaded tool stays loaded for the rest of the conversation.
- Loading changes only what the model sees. Approval modes, plan mode, permission
  rules, and hooks apply to these tools exactly as to the preloaded ones.

### Worktrees

In a git repo, a new chat runs in a fresh, isolated worktree on its own branch under
`.houston/worktrees/` by default, so the agent's edits never touch your current
checkout.

- Untick **New worktree** to work in the repo directly. The app remembers the choice,
  so the next new chat starts the same way; change it any time per chat, or under
  Settings > Workspace > **New chats in a git repository**. Until you choose, a line
  under the controls explains what a worktree does.
- In a repo whose current branch has no commits yet (a fresh `git init`), the toggle
  starts off. A worktree can only branch from a branch that has commits, and isn't
  offered when no branch has any.
- **Archiving a chat removes its worktree** when that loses nothing: no uncommitted or
  untracked changes, and its branch is merged (into your main checkout, or into
  origin's default branch as of the last fetch). The merged branch is deleted too. The
  chat keeps its messages and moves to the repo root, so unarchiving it works as
  before. A worktree is left alone when it has changes or unmerged commits, when
  another chat (a fork) still uses it, or while the chat has a run or background
  shells going.

### Conversations

- Saved per project folder.
- Searchable, and you can fork them. A fork starts its own cost at zero: what the
  original spent stays with the original, so usage totals don't count it twice.
- **Fork from here** forks from one message instead of the whole chat. On a reply (its
  hover button), the new chat holds the conversation up to and including that reply.
  On one of your messages (in its rewind menu), the new chat holds what came before it,
  with that message waiting in the box to send or change. Both are also in the
  message's right-click menu. The original is untouched.
- **Export** as JSON, self-contained HTML, or Markdown (the same Markdown as the
  terminal's `/export`), and **import** from JSON or HTML. An HTML export from an older
  version brings back only the chat text.
- **The File menu** starts a new chat (⌘N), a new chat in another folder (⇧⌘N), or one
  in a recent folder (**Open Recent**), starts a fresh side chat for the open chat
  (**New Side Chat**), and imports or exports chats.

### Undoing a turn's file changes

Before the agent edits a file, Houston snapshots it, so the latest turn's changes can
be reverted with one click (and re-applied after a revert).

- **Covers every file-editing tool,** including multi-file patches (adds, updates,
  deletes, and moves) and edits made by a writable subagent the turn dispatched.
- **Survives restarts.** Checkpoints are kept on disk in your Houston profile, for the
  most recent 200 turns, up to 512 MB in all; the oldest go first. Each chat's latest
  turn is always kept.
- **Large files are skipped.** A file over 5 MB isn't snapshotted, and neither is a
  file that would take one turn's snapshots past about 32 MB of text, so reverting that turn
  leaves those files as they are.
- **Shell side effects aren't covered.** Revert only restores files the editing tools
  touched.

To go back further than the last turn, see "Rewinding to an earlier message".

## Finding commands and shortcuts

The top right of the desktop window has a **Commands** button (⌘K) that opens the
command palette, and a **?** button (⌘/) that lists every keyboard shortcut. On an
empty chat, a row under the message box names the keys it understands: `/` for
commands, `@` for files, `#` to save a rule, ⇧Tab to switch the approval mode, ↑ for
your last prompt, and ⌘K for everything else. The row goes away once the chat has
messages. Keys you rebind in Settings > Keyboard show as you bound them.

The sidebar's chat list and the Files tree are each one stop for Tab. Inside, ↑ and ↓
move between rows, Home and End jump to the first and last, and Enter opens the row. In
the Files tree, → opens a folder (and then steps into it) and ← closes it (or steps out
to its parent).

Hover any icon button to see what it does: the title-bar and sidebar buttons name their
shortcut where they have one (for example New chat ⌘N and Settings ⌘,), and the
message box's **+**, image and **@** buttons say what they add.

## Edit, View, and Go menus

The desktop app's menus list what its shortcuts do, with the shortcut beside each
item. A shortcut you rebind in Settings shows up in the menus too.

- **Edit** has the usual editing commands for your platform, plus **Find in Chat…**
  (⌘F).
- **View** opens the **Command Palette…** (⌘K) and shows or hides the sidebar (⌘B),
  the terminal (⌃`), **Background Tasks**, **Preview**, and the **Side Chat**. Each
  item reads **Show** or **Hide** by whether that panel is open. **Show Changes** opens
  the project's uncommitted changes, **Show Files** opens the Files tab of the side
  panel, and **Reset Layout** puts every panel back as it was on first launch. Zoom and full screen are
  below them.
- **Go** moves to the **Previous Chat** (⌃⇧Tab) or **Next Chat** (⌃Tab), puts the
  cursor in the sidebar's search field (**Search Chats…**), and opens the model list
  (**Switch Model…**, ⇧⌘M).

## Help menu

The desktop app's **Help** menu is last in the menu bar on every platform.

- **Keyboard Shortcuts** (⌘/) lists every shortcut.
- **Houston Guide** opens this guide on houstoncode.ai/docs, written for the latest
  release.
- **Houston Website** opens houstoncode.ai.
- **Houston on GitHub** opens the repository, where you can browse open issues and add a
  👍 to the ones you want fixed first.
- **Open Logs** shows Houston's log file (`houston.log` in the app's profile folder) in
  your file manager. Keys and tokens are scrubbed from it, but it can name your folders,
  so read it before attaching it to a public report. It records errors from the window
  too. Set `HOUSTON_LOG_LEVEL` to `debug`, `info` (the default), `warn`, or `error` to
  log more or less.
- **If the window crashes or stops responding,** Houston logs it and reloads the window
  (after 15 seconds for one that stopped responding); a run that was going keeps going
  and reappears. It reloads at most three times a minute: a fourth crash within a minute
  leaves the window as it is.
  A crash also saves a crash dump on your computer. Crash dumps are never uploaded.
- **Report an Issue…** first shows the text a new GitHub issue will start with: your
  Houston version, platform, and a summary of the diagnostics (each check's name and
  status, as in `/doctor`). It includes no logs, file paths, keys, or names you chose
  (MCP servers and custom providers are only counted). If Houston saved crash dumps in
  the last two weeks, it lists their file names so you can choose to attach one.
  **Open GitHub** opens the issue
  in your browser with that text filled in; describe what happened there before you
  submit. Both are also in the command palette.
- **In the terminal,** `/feedback` (or `/bug`) shows the same report, then opens or
  prints the prefilled new-issue link, and says where the log file is.
- **Take the Tour…** plays the getting-started tips again.
- **On macOS** it also has the system search field: type part of a command's name (for
  example "settings") to find it in the menus.
- **On Windows and Linux** it also holds **Share Houston…** and **Check for
  Updates…**, which sit in the app menu on macOS.

## Sharing Houston

To invite a friend, any of these works:

- **Share Houston** at the bottom of the sidebar (the share icon when the sidebar is
  collapsed)
- **Share Houston…** in the app menu on macOS, or the Help menu on Windows and Linux
- "Share Houston" in the command palette
- `/share` in the terminal, which copies the invite (where the terminal allows
  clipboard access) and prints it

**What happens next:**

- **macOS:** a menu with **Copy invite** and **Share via** (AirDrop, Messages, Mail,
  and any app that adds itself to the system share menu).
- **Windows and Linux:** the invite is copied right away, with options to copy it
  again or send it by email.

The invite links to https://houstoncode.ai with no tracking parameters.

## Settings and keys

Settings opens as a full page over the window. **Back to app** (at the top of the
sidebar) or `Esc` returns to the chat.

### Pages

| Group | Pages |
| --- | --- |
| **AI** | Providers & Models, Agent Behavior, Tools, Customize, MCP Servers, Hooks, Scheduled Runs, Memory, Import |
| **App** | General, Appearance, Keyboard |
| **Security** | Permissions (the default approval mode, permission rules, trusted folders, sandbox egress), Workspace (whether new chats start in a worktree, and additional folders the agent may use) |
| **About** | installed version and a manual "Check for updates", diagnostics, legal |

**Appearance** sets how the app looks, and every change shows at once:

- **Color theme:** System (follows your OS), Dark, or Light.
- **Chat text size:** Small, Default, or Large. Scales the whole chat, code included.
- **Density:** Comfortable, or Compact for less space between messages.
- **Code theme:** Default, High contrast, or Muted, for code blocks, the Files preview,
  and diffs. Every theme keeps code readable in both light and dark.
- **Accent color:** Default (blue in dark, indigo in light), Violet, Green, Orange, or
  Pink. It colors buttons, links, the selected chat, and your messages in light mode,
  with a shade for each of light and dark that keeps text readable.

**Check for Updates…** is also in the app menu on macOS, and the Help menu on Windows
and Linux.

**What's new.** After an update, the first launch shows a one-line summary of the
release: a small popup in the desktop app, and a line above the first prompt in the
terminal. Each keeps its own record, so each shows it once per update, whichever you
open first. A fresh install shows nothing.

**API keys** are encrypted with the OS keychain and stay in the app's main process.

### Saving and undo

- **No Save button.** A switch, a choice, or a reorder saves at once; a text field
  saves when you leave it (so a half-typed pattern is never saved).
- **Undo.** The title bar shows when a change is saved and offers **Undo** for the last
  one.
- **Modified sections.** A section whose preferences differ from the defaults is marked
  **Modified**, with a **Reset** beside it.

**Your preferences** (General) exports them to a file, imports one, or resets them all:

- Importing first says what it replaces, and calls out any rules that allow calls or
  hooks that run commands.
- Exports leave out providers, API keys, MCP servers, and folders.
- A reset keeps those, plus your permission rules, hooks, and approval mode (whose
  fresh-install default depends on whether this machine's sandbox works).

### Searching settings

The search box above the pages is focused when Settings opens (`Cmd+F` or `Ctrl+F`, or
`/`, jumps back to it). It finds a setting from any page by:

- its name or description
- a common synonym ("proxy" finds Sandbox egress, "dark mode" finds Appearance)
- a value you entered (a model id, an MCP server, a rule pattern)

Results stay editable in place, the nav shows how many each page has, and `Esc` clears
the search.

### When a key won't save

If the OS keychain is unavailable, Settings (and the Get started checklist's Connect
panel) says how to fix it and offers **Restart Houston**.

- **macOS:** this usually means the Keychain prompt was denied. macOS only asks again
  after a restart, so restart and choose **Always Allow**.
- **Linux:** unlock or install a keyring (such as GNOME Keyring or KWallet), then
  restart.

## Getting started in the desktop app

On first launch, the welcome screen shows a three-step **Get started** checklist:

1. **Connect a model.** Paste an API key for Anthropic, OpenAI, or Gemini (it's checked
   with a live model listing before it's saved), or point at a local Ollama or LM
   Studio server. The panel says which model a new key starts on, and shows what a key
   looks like. When it opens it looks for Ollama and LM Studio on their usual ports and
   marks the ones already running, without saving anything. **More providers** opens
   Settings > Providers & Models for OpenRouter, Bedrock, Vertex, Azure, other hosts,
   and custom endpoints.
2. **Open a project folder.** Choose one, reopen a recent folder listed under the step,
   or drag a folder from your file manager onto the window.
3. **Send a first task.** When only this step is left, the cursor moves into the
   message box (which glows) and the step suggests a task: "Explain how this project is
   organized." for a folder with files, or "Build a simple to-do list web page in this
   folder." for an empty one. Click the suggestion to put it in the message box.

**Keys you already exported.** The desktop app only uses keys saved in its secure
store, never one that happens to be in its environment. When it starts and finds
`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` set for a provider with no
saved key, it asks once: **Use it** checks the key with the provider and saves it, so
the app and the terminal stop needing it entered twice; **Not now** stops asking for
that provider. The notice shows only the provider, the variable's name, and the key's
last four characters, and nothing is saved unless you choose **Use it**. An app opened
from the Dock or Start menu often doesn't see variables set in your shell profile; when
it does, the Connect panel offers the same key above the key box.

Each step ticks itself off from the app's real state, and the checklist goes away for
good once the first task is sent. After that, every empty new chat shows a row of
starter tasks suited to the folder (for a project: explain it, find a bug, add tests,
suggest improvements; for an empty folder: small things to build). Clicking one puts
the task in the message box to edit or send. Below them, **Recent folders** lists the
last few project folders you opened; click one to start a new chat there.

**Switching folders.** The folder button in the control bar opens a short menu of
recent folders plus **Choose folder…** (with no recents yet it opens the folder picker
straight away). You can also drag a folder onto the window from anywhere outside the
message box to start a new chat in it; images dropped on the message box are still
attached to your message. File > Open Recent lists the same folders.

**Changing your mind.** While the checklist is open, each finished step shows what it
set and has a **Change** button, so you can switch model, provider, or folder before
your first task:

- on "Connect a model" it reopens the panel with the saved key (**Replace key** swaps
  it) and a model picker
- on "Open a project folder" it reopens the folder picker

### Tips along the way

A few one-time tips point at controls the first time they matter:

- the approval mode, the **New worktree** toggle, and the message box (`@` files, `/`
  commands, `#` rules), a couple of seconds before your first message (you can keep
  typing meanwhile)
- **Revert** and **Changes**, after the first turn that edits files

**Skip tips** or `Esc` dismisses them.

**Take the tour** plays the tips any time, and also covers steering (see "Typing while
it works"). Find it in the command palette (⌘K) or under **Help → Take the Tour…**. If
you used Houston before this feature, nothing appears on its own.

## Importing from other tools

**Settings > Import** looks for what other coding tools keep in well-known places and
lets you copy what you want into Houston. The first time Houston finds any, a notice
offers to open that page (**Review**) or not (**Not now**); it shows once.

What it looks for, and where a copy goes:

| Found | Where | Copied to |
| --- | --- | --- |
| Instruction files | your home folder (for example `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`) | the end of `~/.houston/AGENTS.md` |
| Instruction files | the project (`GEMINI.md`, `.cursorrules`, `.windsurfrules`, `.clinerules`, `.github/copilot-instructions.md`) | the end of the project's `AGENTS.md` |
| MCP servers | your home folder (for example `~/.cursor/mcp.json`, `~/.claude.json`) | Settings > MCP Servers, switched off |
| MCP servers | the project (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json`) | the project's `.houston/settings.json` |
| Skills | your home folder (`~/.claude/skills/<name>/`) or the project (`.claude/skills/<name>/`) | `~/.houston/skills/<name>/` or `.houston/skills/<name>/` |
| Custom commands | your home folder (`~/.claude/commands`, `~/.codex/prompts`) or the project (`.claude/commands`) | `~/.houston/commands` or `.houston/commands` |

`~/.claude/CLAUDE.md` is imported the way its own notice does it: one
`@~/.claude/CLAUDE.md` line in `~/.houston/AGENTS.md`, so later edits to it apply too.
Houston already reads a project's `CLAUDE.md`, so that one isn't listed.
A server in a Gemini CLI `settings.json` is read as Gemini CLI reads it: `url` is an
SSE server and `httpUrl` a streamable HTTP one.

- **Nothing is selected until you pick it.** Tick what you want and choose **Import
  selected**; **Select all new** ticks everything not yet imported.
- **Copies only.** Originals are never moved or changed, and nothing Houston already
  has (a command, skill folder, or server with the same name, or an instruction file
  imported before) is overwritten; those show as already there.
- **Nothing runs on import.** An imported MCP server starts switched off: review its
  command under MCP Servers and switch it on. A project's servers take effect only
  while you trust the folder, and adding them asks again if you trusted it before.
- Project files that link outside the project are skipped.

## License and legal

Houston is open-source software under the **Apache License 2.0** (`LICENSE` in the
repository, and a copy inside the packaged app under `Resources/`). There's no
account and no terms to accept: Houston opens straight into the app.

### What the license lets you do

Anyone can use Houston for any purpose, read and modify the source, and redistribute
original or modified copies, commercially or not, as long as they:

- keep the license and copyright notices
- pass along the `NOTICE` file
- state which files they changed

The license also carries an express patent grant from every contributor. It disclaims
all warranties, and it doesn't license the Houston brand.

### The name and logo

The brand is held back in two ways, because a name and a piece of artwork are
protected differently:

- **The name** is a trademark, and Apache-2.0 section 6 grants no trademark rights.
- **The logo** is also copyrightable artwork, so the icon and logo files are carved out
  of the Apache grant explicitly in `NOTICE`.

Everything else in the repository, source and non-source alike, is Apache-2.0 with no
carve-out.

`TRADEMARK.md` sets out what anyone may do without asking: redistribute unmodified
builds under the name, package Houston for a package manager, refer to Houston in their
own work, and fork it and say so. In return, a modified build handed to other people
should carry a different name.

### Contributing

Contributions are covered by the same license under Apache-2.0 section 5, so there's
no CLA to sign. See `CONTRIBUTING.md`.

### Your data

- Houston stores conversations, settings, memories, and project data on your machine
  and sends no telemetry anywhere.
- Prompts, code, and files go only to the model and other providers you configure,
  under those providers' own terms and model-training policies.
- Third-party components bundled into the app are listed with their license texts in
  `THIRD-PARTY-NOTICES.md`, which also ships inside the packaged app.
