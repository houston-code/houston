# Interactive terminal and standalone CLI

Back to the [README](../README.md).

## Interactive terminal

Prefer to stay in the terminal? Run a persistent, interactive session: a REPL you
converse with directly, with no window:

```bash
# start an interactive session in the current directory
Houston -i

# pick the folder, model, and starting approval policy up front
Houston -i --cwd ~/code/myproj --model claude --approval auto-edit
```

The `-i` flag is what tells the desktop binary to skip the window. With the
[standalone CLI](#standalone-cli-no-desktop-app) on your PATH there's no window to
skip, so a bare `houston` is enough: `houston` alone starts the same session.

The conversation streams live as the agent works: assistant replies are rendered
as markdown (headings, lists, tables, code blocks) right in the terminal, followed
by reasoning, tool activity with a snippet of each result (including live progress
and any nested subagents), and a per-turn plus running session token/cost meter. A status
line above the composer keeps the model, approval policy, working directory,
session cost, and context-window fill in view at all times. When a tool needs approval
you answer with an **arrow-key picker** (or a key: `y` allow, `n` deny, `a` allow for
this chat, `c` allow with a note, `!` always allow, `x` always deny, or type a reason to
deny with guidance).
A file edit shows its **diff** before you approve, and a shell command with no OS
sandbox is flagged. When the agent asks a question (`ask_user`) the options are
listed and you pick a number or type your own answer. In **plan mode**, once the
agent presents a plan and stops, you're offered a one-key handoff: accept to
switch to `auto-edit` and carry it out, or keep planning. While the agent works, a
spinner with an elapsed timer shows it's alive (labelled with the current
activity), and what you type steers the running turn. Press `Esc` (or `Ctrl-C`) on
an empty line to stop the current turn (the session stays open); `Ctrl-D` to exit.
`Shift-Tab` cycles the approval mode, even mid-run. An edit that lands without a
prompt prints one line with each file's added and removed lines (`/diff last` shows
the diff).

The composer is a full line editor: typing `/` or `@` lists matching commands or
files under it, **Tab** completes slash-command names and `@`-file mentions (fuzzy
over the workspace), **Up/Down** and **Ctrl-R** recall and search previous prompts
(history persists per project across restarts), `Shift-Enter` (where the terminal
reports it), `Ctrl-J` or `Alt-Enter` inserts a line break, a pasted block lands as one
message, and `/vim` turns on vim keys. A line starting with `!` runs in your own shell,
and `#` saves a standing instruction. The startup banner shows a couple of these as
tips, `/help` lists them under **Keys**, and the
[guide](houston-guide.md#the-terminal-composer) lists every key. The status line
above the composer carries the model, approval mode, folder, git branch, cost and
context use; while a turn runs, the model, branch and context stay on the spinner line.

Slash commands adjust the session without restarting. Most work in the desktop app
too, and some are terminal-only; short aliases such as `/diff` and `/think` work in
both. The most used are below, and the
[guide](houston-guide.md#slash-commands) lists every command and which client has it:

| Command | Effect |
| --- | --- |
| `/model [id]` | pick this chat's model from a list, or switch straight to one (`providerId`, `providerId/model`, or a bare model id; add `--default` to also make it the default) |
| `/login` (`/providers`) | set or update a provider's API key |
| `/approval [policy]` | show or set this chat's policy (`plan` \| `ask` \| `auto-edit` \| `full-auto`; `--default` also sets the default) |
| `/plan`, `/ask`, `/auto`, `/full` | switch approval mode directly |
| `/reasoning [level]` | show or set this chat's reasoning effort (`off` \| `low` \| `medium` \| `high` \| `xhigh`; `--default` also sets the default) |
| `/clear`, `/new` | start a fresh conversation |
| `/compact` | summarize older turns to free up context now |
| `/retry` | run your last message again after a turn that failed |
| `/rewind` | go back to an earlier message: the conversation, the code, or both |
| `/resume [query]` | list (or search by title) and reopen a saved session |
| `/fork [n]` | branch the current session into a copy, leaving the original intact (from before message `n` with a number) |
| `/rename <title>` | give this chat a title |
| `/export [md\|json\|html] [path]` | write this chat to a Markdown (default), JSON, or HTML file in the working folder, secrets masked; `--copy` puts it on the clipboard, `--no-reasoning` and `--no-tools` leave those out |
| `/delete` | delete this chat, after asking |
| `/permissions` | list every permission rule that applies and recent denials; `add`, `remove n`, or `allow n` (save an allow for a recent denial) |
| `/undo`, `/redo` | revert the files the last turn changed, or put them back |
| `/changes` (`/diff`) | summarize what is different in the working tree; `/diff last [n]` shows the diff of this session's last edit (or `n` back) |
| `/review [base-branch\|pr#\|path]` | adversarial review of your uncommitted changes, a branch, a pull request, or a path |
| `/init` | write or improve AGENTS.md, the project's instructions file |
| `/cost` | session token + cost totals, per model |
| `/context` | what fills the context now: instructions, tools, memories, conversation, tool results |
| `/doctor` | check your setup: model, keys, sandbox, tools, MCP |
| `/verbose`, `/output [n]` | show each tool's full output as it runs (remembered across sessions), or reprint one after the fact |
| `/btw <question>` | ask the side chat a quick question (`/btw clear` starts it over) |
| `/spawned`, `/proposals` | open background sessions the agent started, or act on ones it proposed |
| `/skills`, `/agents`, `/agent <name> <task>` | list the workspace's skills / custom agents, or hand a task to one |
| `/mcp`, `/hooks` | list (and edit) MCP servers / hooks; `/mcp login <n>` signs in |
| `/trust` | show this folder's project-config trust (`/trust forget` re-decides) |
| `/settings [page]` | summary of your current settings; `get`, `set`, `unset`, `add`/`remove`, `export`/`import`, `reset`, and `search-key` change them |
| `/theme [name]` | list the color themes (yours from `~/.houston/themes` too), or switch to one |
| `/vim [on\|off]` | vim keys in the composer |
| `/image [path\|clear]` | attach the image on your clipboard, or a file (PNG/JPEG/GIF/WebP); `/image clear` drops the attached ones |
| `/cwd` | show the working directory |
| `/share` | copy an invite to Houston to send a friend |
| `/help` | list commands |
| `/exit`, `/quit` (`/q`) | leave |

Each session is saved as an ordinary conversation, so it survives restarts and
shows up in the desktop app's sidebar: one history across both clients. `/resume`
lists recent sessions for the current folder and reopens one where you left off,
with the model, reasoning effort, and approval mode it was using, and replays its
last few exchanges; `/clear` starts a fresh one. Leaving prints the session id and
the `houston --resume <id>` command that reopens it.

Flags mirror headless: `--cwd`, `--provider` / `--model`, `--approval`
(default: your default approval mode, shared with the desktop app), `--full-auto`, and `--continue` /
`--resume <id>` to reopen a session at launch. It reuses your saved settings and
stored API keys. Running in a pipe (no TTY) isn't interactive; use
headless `-p` there instead.

## Standalone CLI (no desktop app)

Both terminal clients above also ship as a **standalone CLI**: a single-file Node
script with no Electron inside: no Chromium is ever loaded, no display server is
needed, so it works on headless Linux servers and small VPSes where the desktop app
cannot even start. It uses about 100 MB of memory at startup and about 135 MB for a
short one-shot run; a long working session typically peaks at a few hundred MB, since
the conversation and tool results stay in memory.

Install it with any of these; each puts a `houston` command on your PATH:

```bash
brew install houston-code/tap/houston                # Homebrew (macOS, Linux)
npm install -g @houston-code/cli                     # npm
bun add -g @houston-code/cli                         # bun
curl -fsSL https://houstoncode.ai/install.sh | sh    # install script (macOS, Linux)
```

The install script downloads the latest release's `houston-cli.cjs`, checks it against
the release's `SHA256SUMS`, and installs it to `~/.local/bin/houston`
(`HOUSTON_INSTALL_DIR` changes where, `HOUSTON_VERSION` pins a version). When a newer
release is out, `houston` tells you the command that updates it for the way you
installed it.

```bash
houston --help
ANTHROPIC_API_KEY=sk-... houston -p "Summarize the architecture" --cwd ~/code/myproj
ANTHROPIC_API_KEY=sk-... houston -i
```

Or skip installing: grab `houston-cli.cjs` from the latest release (optionally verify
it first, see [Verifying downloads](verifying-downloads.md#verifying-downloads): `sha256sum -c --ignore-missing SHA256SUMS`) and run
it with `node houston-cli.cjs`.

Runs on **macOS, Windows, and Linux**, on x64 or Arm, and requires **Node ≥ 22**:
that's the only dependency. All the flags, slash commands, approvals, and session
persistence described in [Headless / scripting](headless.md#headless--scripting) and
[Interactive terminal](#interactive-terminal) work the same: it is the same client code,
built without the desktop shell. (From a source checkout: `npm run build:cli` produces
`out/cli/houston-cli.cjs`.)

What varies by platform, since the CLI bundles no native binaries:

- **Shell sandbox:** Seatbelt on macOS, and bubblewrap on Linux when `bwrap` is installed
  and allowed to create user namespaces (on Ubuntu 24.04 and later it isn't by default:
  see [Sandboxing: Linux](sandboxing.md#linux-bubblewrap-and-apparmors-user-namespace-restriction)).
  On Windows, or on Linux where `bwrap` is missing or blocked, shell commands run
  unsandboxed, so each one asks for your approval; `houston doctor` names the cause and
  the fix. The file tools stay confined to the workspace everywhere.
- **Search:** `search_files` uses `ripgrep` (`rg`) when it's on your PATH and a slower
  built-in search otherwise. Structural search (`ast_grep`) needs `ast-grep` installed.

**Run it as a bare `houston` command.** Once it's on your PATH, typing `houston`
by itself drops straight into the interactive terminal, with no flag and no
`node …/houston-cli.cjs` prefix:

```bash
# From a source checkout: build the bundle and symlink it onto your PATH.
npm run install:cli                  # → ~/.local/bin/houston (override with --dir)

# From a downloaded release asset: drop it on your PATH yourself.
chmod +x houston-cli.cjs && mv houston-cli.cjs ~/.local/bin/houston

houston                              # interactive session (same as `houston -i`)
houston -p "quick one-shot"          # or script a single run
```

A bare `houston` starts interactive only when it has a real terminal. With a
prompt piped in (`echo "fix the build" | houston --json`) it runs it one-shot, as
`-p` would; in CI with nothing piped (no TTY) it prints usage instead of hanging,
so use `-p "<prompt>"` there.
`npm run install:cli` symlinks the built CLI (a rebuild is picked up with no
reinstall) through a small launcher that turns on Node's compile cache, so it
starts faster after the first run. If the target dir isn't on your PATH yet, it
prints the line to add.
Prefer npm's own linking? The package exposes a `houston` `bin`, so
`npm run build:cli && npm link` works too. On Windows use `npm link` (npm writes
a `houston.cmd` shim) or invoke the bundle directly.

**API keys.** The desktop app's keys live in the OS keychain (Electron
`safeStorage`) and can't be read outside it. The desktop app never uses an
environment key on its own, but when it finds `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`
or `GEMINI_API_KEY` for a provider with no saved key it offers to check and save it
(showing only the key's last four characters). The CLI resolves credentials in
this order:

1. Environment variables. The built-in providers use their conventional names
   (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` or `GOOGLE_API_KEY`),
   as do the catalog hosts you can add (`OPENROUTER_API_KEY`, `GROQ_API_KEY`,
   `TOGETHER_API_KEY`, `FIREWORKS_API_KEY`, `DEEPINFRA_API_KEY`, and so on), plus
   the web-search keys (`TAVILY_API_KEY`, `BRAVE_API_KEY`, `EXA_API_KEY`). Any
   provider id, including custom endpoints, also works via `HOUSTON_API_KEY_<ID>`
   (the id uppercased, non-alphanumerics as `_`).
2. `cli-credentials.json` in the profile dir: a flat
   `{"<provider-id>": "<key>"}` map for keys that should persist across shells.
   The `houston providers set-key` command writes it for you (`0600`), or create
   it by hand and `chmod 600` it. It is plaintext by design (a headless box has
   no OS keyring), and the CLI warns if it's readable by other users.

If a provider that needs a key doesn't have one, the CLI now says so up front
with the exact variable to set, instead of failing mid-run with a raw provider
error. Manage providers and keys from the terminal with the `houston providers`
command:

```bash
node houston-cli.cjs providers                       # list configured providers + hosts to add
node houston-cli.cjs providers add openrouter        # register a catalog host (OpenRouter, Groq, ...)
printf %s "sk-..." | node houston-cli.cjs providers set-key openrouter   # store its key (piped, not echoed)
```

Local providers (Ollama, LM Studio) need no key at all. When no model is ready,
the interactive setup list shows them, and any endpoint added with
`houston providers add`, after asking each one for its models, so a running
server is one pick away. An unknown flag or a stray argument stops with an
error and the usage rather than being ignored.

`houston schedule-daemon` fires scheduled runs while no Houston window or terminal
session is open: run it in the foreground, or `houston schedule-daemon install` to
start it at login (a per-user LaunchAgent, systemd user service, or Windows Run key
entry; `uninstall` removes it, `status` reports it). It reads keys the same way as
every CLI command. Desktop users turn the same thing on from Settings > Scheduled
runs, where it runs as the app and uses the app's saved keys.

`houston doctor` runs the `/doctor` checks without a session (keys, the sandbox,
`git`/`gh`/`rg`, language servers, each switched-on MCP server, how this copy was
installed, and whether a newer release is out) and exits 1 when one fails; `--json`
prints the report in the shape documented in
[`docs/schemas/doctor.schema.json`](schemas/doctor.schema.json), with no key
ever in it. `houston mcp` manages MCP servers from a shell:

```bash
houston mcp                                          # list servers and whether each connects
houston mcp add fs -- npx -y @modelcontextprotocol/server-filesystem .   # a local (stdio) server
houston mcp add --url https://mcp.example.com/mcp docs                   # a remote one (--sse for the older transport)
houston mcp login docs                               # OAuth sign-in; prints the URL when no browser opens
houston mcp remove fs
```

`houston update` checks for a newer release and prints the command that upgrades this
install; `houston update --yes` runs it for npm, bun, and Homebrew installs (never
with `sudo`). `houston completion bash|zsh|fish` prints a completion script for every
flag and command, generated from the same table as `--help`:

```bash
houston completion bash > ~/.local/share/bash-completion/completions/houston
houston completion zsh > "${fpath[1]}/_houston"
houston completion fish > ~/.config/fish/completions/houston.fish
```

`houston open [dir]` hands a folder (the current one by default) to the desktop
app as a new chat, through a `houston://open` link. The app also opens
`houston://chat/<id>` and `houston://settings/<page>` links; it asks before opening
a folder it hasn't seen, and a link can never run a command or send a message.

**Custom auth headers.** A provider or MCP server can carry custom HTTP headers
(a gateway bearer token, attribution headers), and a stdio MCP server can carry
env values. Like keys, their values are kept in the OS keychain by the desktop
app and can't be read outside it, so the CLI resolves them from
`cli-headers.json` in the profile dir, a
`{"provider:<id>"|"mcp:<id>"|"mcp-env:<id>": {"<Header-or-VAR>": "<value>"}}`
map. Create it yourself and `chmod 600` it; same plaintext-by-design tradeoff
and loose-permissions warning as the credentials file.

**MCP OAuth.** Remote MCP servers that require an OAuth sign-in work in the
terminal too: run `/mcp login <n>` in an interactive session to open the
browser flow. The CLI stores the minted tokens in `cli-mcp-oauth.json` in the
profile dir (written `0600`) and refreshes them automatically; `/mcp logout <n>`
forgets them.

**One profile, shared.** The CLI reads and writes the same per-user profile as
the desktop app (settings, conversations, terminal history), so on a machine
with both installed, `-i` sessions from the CLI appear in the app's sidebar and
vice versa. Set `HOUSTON_DATA_DIR` to use an isolated profile (useful for CI
and servers).

**What's desktop-only.** Capabilities that genuinely need the desktop shell are
absent: `view_localhost`, `browser_session`, and `render_mockup` (they need Chromium) are not
offered to the model at all in the CLI; the live Preview dock, integrated
terminal, Files panel, diagram rendering, and auto-update are GUI features. Search tools degrade gracefully:
`search_files` uses `ripgrep` from your `PATH` when present and falls back to a
built-in search otherwise, while `ast_grep` (structural search) needs an
`ast-grep` binary on your `PATH` or via `HOUSTON_AST_GREP` (the desktop app
bundles one, the single-file CLI does not), and reports it is unavailable when
none is found.
