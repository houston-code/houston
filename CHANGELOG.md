# Changelog

## v0.13.0 - 2026-11-30

Multiple windows, a full Changes panel, a far richer terminal, and faster, safer agent runs.

This is a large release. It brings new desktop panels, many new terminal commands and CLI subcommands, and broad security hardening. Long chats and streaming replies are also much faster. Read **Breaking changes** and **Required steps** before you upgrade, especially if you script Houston or use hooks.

### Breaking changes
- Headless `--max-cost` is now a hard limit. It used to set a soft reminder. A run that reaches it ends with `status: "limit"`, `limitReason: "max-cost"` and exit code 3. The soft reminder is still available as the cost reminder setting (#795)
- In headless `--json`, a run stopped by SIGINT, SIGTERM or SIGHUP now ends with `status: "aborted"` instead of `"error"`. Exit codes are unchanged (#765)
- The desktop app now ignores `NODE_OPTIONS` and `NODE_EXTRA_CA_CERTS`. Packaged builds also refuse the Node debugger and `ELECTRON_RUN_AS_NODE` (on macOS and Windows) (#825)
- Shell commands and local MCP servers no longer inherit credential-style environment variables such as `GITHUB_PAT`, `SMTP_PASS`, `MYSQL_PWD` or `*_SESSION`. `*_URL` and `*_URI` variables lose any `user:password@` part (#815)
- Permission rules: a matching deny now always wins, wherever it sits in the list. An allow prefix no longer skips the prompt for commands that throw away work or reach outside the project, unless the rule names that exact command or the risky part (#830)
- Approving a shell command no longer grants it network access. Network now comes only from the separate shell-network question, which is asked in every attended mode (#870)
- Project plugins (`.houston/plugins/*.js`) now run only when the folder is trusted for those exact files. A folder that has plugins is asked again (#823)
- Agent writes to project control files (`.houston/`, `.vscode/`, `.idea/`, `.husky/`, `.devcontainer/`, `.github/workflows/`, `.github/actions/`, `.envrc`, `.mcp.json`, git hooks and config) now ask in every mode, including full auto. "Allow for this chat" does not cover them (#823, #992)
- Hooks are stopped after 60 seconds by default (#716, #784)
- A custom command or skill named like a built-in command or alias of either client is now ignored in both. The exceptions are `/commit`, `/push`, `/ship` and `/pr`, which still yield to your own command (#883, #896)
- The GitHub Action's `respond`, `review` and `task` modes refuse to start when the checkout's git config holds a persisted `http.*.extraheader` credential (#821)
- Integrated terminal shells, and anything started in them, now stop when their window closes, reloads or crashes (#649)

### Required steps
- If the desktop app relied on `NODE_EXTRA_CA_CERTS` to trust a company certificate, add that root to your operating system's certificate store instead (#825)
- If any hook legitimately runs longer than 60 seconds, give it a `timeout` in seconds (maximum 600) (#784)
- Update scripts that use `--max-cost` or parse headless JSON results so they handle `aborted` and `limitReason: "max-cost"` (#765, #795)
- In GitHub Action workflows that use `respond`, `review` or `task`, make sure the checkout step does not persist credentials, for example `persist-credentials: false` on `actions/checkout` (#821)
- Rename any custom command or skill that shares a name with a built-in command, then reload it (#883)
- When a folder with project plugins asks for trust again, review the listed plugin files and approve them (#823)

### Added
- **Multiple windows:** File > New Window, and "Open in New Window" in a chat's menu. Any window showing a chat can approve, answer or stop its run. Settings and the chat list stay in sync across windows (#669, #682, #1011)
- **`houston://` links:** open folders, chats and Settings pages from outside the app. A second launch hands off to the running app, and `houston open [dir]` opens a folder from the CLI (#661)
- **Changes panel:** now a side-panel tab with This turn, This chat and Working tree scopes. You can revert a whole file or a single change, comment on diff lines and send the comments to the agent, show more lines around a change, and commit or push from the panel. A PR status chip shows the branch's pull request and CI status (#674, #685, #694, #766)
- **Dock tabs:** Files and plan review are now dock tabs. The dock remembers its tab, and View > Reset Layout restores the default panels (#698)
- **Preview and tasks:** Preview opens by itself when the agent starts a dev server (a setting can turn this off). The current task list is pinned above the message box (#701)
- **Reply actions:** fork a chat from any message, right-click menus on chats and messages, and Retry on the last reply (#671, #697)
- **Per-message details:** each message shows when it was sent. Each turn shows the model that answered and its tokens and cost (#660)
- **Run status and usage:**
  - The status bar shows elapsed time and output tokens while a turn runs, plus the git branch, the approval mode and the last rate-limit state (#657, #662, #797)
  - `/context` shows what fills the context window, part by part (#690)
  - A Usage view shows spend per day and per project (#696)
- **Transcript display:**
  - File paths and relative links in the transcript open in the file preview (#665)
  - A running shell command's output streams into its tool row (#689)
  - Expand or collapse every tool row at once, with settings to show tool output expanded and to always show reasoning (#680)
- **Appearance:** chat text size, compact density, code themes and accent color presets (#675, #692)
- **Sidebar:** group chats by project folder or by date, add chat labels and filter each section by label (#695, #862)
- **Opening folders:** recent folders appear in the folder menu and on the welcome screen, and you can drag a folder onto the window to open it (#654)
- **Message box:** Ctrl+R searches past messages, large pastes fold into a chip, any dropped file attaches, and attached images survive chat switches and restarts (#693, #977)
- **Getting started:**
  - Clickable starter tasks on every empty new chat (#643)
  - A project card showing what Houston knows about the folder, and `/init` to write an `AGENTS.md` (#647)
  - A labeled Commands button, a shortcuts button and key hints under an empty chat (#644)
  - Slash commands can be found by any part of their name and appear in the command palette (#641)
- **Connecting a model:**
  - The Connect panel detects running Ollama and LM Studio servers (#645)
  - The app offers to save an API key it finds in your environment (#664)
  - The model picker gains a badge legend, a Recommended mark and recently used models (#658)
- **Approvals:**
  - Answer prompts with Y, A and N (#659)
  - A toast names the rule that "Always allow" saved, with Undo (#659)
  - Allow a call with a note to the agent, and see how many prompts are waiting (#892)
  - Review and re-allow recent denials (#892)
  - The approval mode and effort pickers explain each option, and a badge shows whether shell commands are sandboxed (#638)
- **Failed turns:** the message now explains the cause in plain words and offers next steps, including running out of credit (#678, #743)
- **Notifications:**
  - Optional sounds when a turn finishes or needs you (#666)
  - A test notification button and a shortcut to the system notification settings (#984)
  - A note when another chat starts waiting on you (#1024)
- **Settings pages:**
  - **Customize:** manage skills, commands, agents and instruction files (#676)
  - **Scheduled Runs:** create, pause, run and delete schedules (#691)
  - **Fallback models:** edit the fallback model list (#910)
  - **MCP servers:** add them from a built-in catalog, the official MCP Registry or pasted JSON (#684, #837)
  - **Import:** bring in instructions, MCP servers, skills and commands from other tools, including skills from your home folder (#668, #702)
  - **Optional integrations:** Install buttons for missing integrations, plus a suggested verify command (#699)
- **Help menu:** Help > Open Logs, and Report an Issue with a reviewed diagnostics summary (#686)
- **Composer extras:**
  - Desktop `!cmd` lines run in a terminal tab (#748)
  - Chats can be exported as Markdown (#915)
  - Desktop slash commands accept the same arguments as the terminal (`--default`, `/rewind n`, `/theme`, `/trust forget` and more) (#885)
  - Typing `ultrathink` runs that turn at the highest reasoning level (#620, #625)
  - An optional suggested next message appears after each turn (#700, #909)
- **Remembered worktree choice:** the "New worktree" choice for new chats is remembered and can be set in Settings (#646)
- **Web search without a search key:** works on Claude API and OpenAI models (#655)
- **Proxy support:** a Network proxy setting (or `HTTPS_PROXY`) for provider, MCP and search traffic (#771)
- **Background work:**
  - The agent is told when background work finishes, and idle chats continue on their own (#717)
  - New `wait_for` tool (#811)
  - Subagents can run in the background (#832)
- **`browser_session` tool:** a persistent, loopback-only browser for testing your dev server (#805)
- **Cost limit:** a hard per-turn cost limit setting (#795)
- **Hooks:**
  - New events: Notification, SessionEnd, SubagentStart, SubagentStop and PostCompact (#784, #810)
  - A JSON payload on stdin, and a per-hook `timeout` (#784)
- **Skills:**
  - Agent Skills format skills load from `.agents/skills`, with `allowed-tools`, `paths` and `/<skill-name>` (#822)
  - Skills can read their bundled files (#794)
- **Custom commands:**
  - Frontmatter options: `model`, `effort`, `agent`, `allowed-tools` and `argument-hint` (#849)
  - `@file` and `` !`cmd` `` context in templates (#850)
  - Namespaced command folders, for example `/git:commit` (#893)
  - MCP prompts usable as slash commands, and `/review` targets (#893)
- **MCP protocol:** support for protocol version 2025-11-25, paginated tool lists, and image and resource content in tool results (#764, #777, #790)
- **Model output parsing:** reasoning from OpenAI-compatible and local models is shown, and tool calls written as text are recovered (#802)
- **Scheduled runs while closed:** schedules can fire when Houston isn't open, via a new setting or `houston schedule-daemon` (#846)
- **Turn receipt:** flags test runs that shrank or skipped more, passes that predate the last edit, and edits that loosen tests. The agent is reminded once of anything still open before it finishes (#708, #744, #792)
- **Terminal commands:**
  - `/status`, `/config`, `/feedback` and `/bug` (#888, #908)
  - `/tasks` (#842)
  - `/copy`, `/usage` and more `/mcp` verbs (#847, #919)
  - `/changes` with diffs and revert (#884)
  - `/commit`, `/push`, `/ship` and `/pr` (#896)
  - `/schedule` (#905)
  - `/queue` (#906)
  - `/todos` (#913)
  - `/cd` (#901)
  - `/import` and `/export html` (#915)
  - `/settings get/set/export/import` (#883, #898)
  - `/login edit/remove/forget-key`, `/model refresh` and `/model fallback` (#889, #910)
  - `/scorecard` (#910)
  - Expanded `/permissions` and `/trust list` (#914)
- **Terminal views:**
  - A transcript viewer (Ctrl-O) and reasoning summaries with `/thoughts` (#845)
  - Ctrl-B moves a running command to the background, and a live subagent panel shows progress (#921)
  - An interactive `/resume` picker with filter, preview, rename and delete (#838)
- **Terminal composer:**
  - Image paste, undo and redo, stash, Ctrl-G, Ctrl-Z and Shift-Enter (#656, #841)
  - Deeper vim mode, user keybindings and a `?` shortcut overlay (#895)
  - Multi-line input while a turn runs, Tab to queue a message, and saved drafts (#907)
- **Terminal accessibility and display:**
  - Screen-reader mode, reduced motion and `/notify` modes (#848)
  - A custom status line, colorblind and user themes, and clickable links (#900, #903)
- **CLI:**
  - New subcommands: `houston doctor`, `mcp`, `completion` and `update` (#890)
  - New flags: `--name`, `--add-dir` and `-w/--worktree`, and session flags now work in interactive mode (#843)
  - `--resume` accepts any chat id (#897)
  - Local and added hosts are offered at first run (#663)
- **ACP (editor clients):**
  - Slash commands and model and effort options (#785)
  - Session resume, close and delete (#835)
  - Launch flags for mode, effort and step cap, plus token usage on replies (#852)
  - New `--unattended` flag (#880)
- **GitHub Action:** new `implement` and `task` modes, and inline review comments (#800)
- **OpenAI models:** GPT-6.2 Astra and Sol are seeded, and `gpt-6.2-sol` is the new OpenAI default (#973)

### Fixed
- **Crashes:**
  - A one-letter find in a long chat no longer crashes the window (#648)
  - Hostile file names and deeply nested markdown no longer crash the window (#809)
  - A missing model id no longer crashes the window (#687, #723)
  - A render error now affects only one row (#739)
  - The window reloads after a renderer crash (#796)
- **Unreadable files:** Houston no longer overwrites settings, stored credentials or chats it can't read (#734)
- **Concurrent processes:** chats stay intact when several Houston processes use them (#934)
- **Worktree removal:** removing a worktree no longer loses untracked files or detached commits (#1014)
- **Edits:**
  - Fuzzy edits keep indentation and the file's line endings (#726, #939)
  - `multi_edit` no longer deletes text when `new_string` is missing (#960)
  - Notebooks keep their formatting when edited (#1029)
  - `apply_patch` no longer matches part of a line (#1029)
  - File tools no longer hang on named pipes or devices (#1020)
- **Changes view:** reverts no longer corrupt non-UTF-8 files (#729), commits are refused during an unfinished merge (#729), lines that look like diff headers are counted (#715), and an unreadable repository is reported instead of offering `git init` (#725)
- **Stopping runs:** Stop now ends hung MCP calls, credential lookups, page captures and `/compact`, and frees the chat after a failed save (#713, #728, #738, #741, #756)
- **Refused replies:** replies the model refused, or a content filter stopped, are reported instead of saved as blank successes (#718)
- **Gemini:**
  - Chats no longer get stuck after an empty reply, and cut-off streams are retried (#727)
  - Blocked prompts are reported instead of retried (#1000)
  - A fallback to Gemini 3 or later no longer fails (#999)
- **MCP servers:**
  - Servers reconnect after a mid-session 401 (#735)
  - `npx` servers start on Windows (#735)
  - One malformed tool listing no longer breaks every turn (#712)
  - Project servers start in the project folder (#1004)
- **Subagents:** a subagent that overflows its context now recovers instead of losing its work (#707)
- **Final step:** the last step's reply is kept as the answer (#991)
- **Deleting chats:** deleting a chat now stops its live run and background shells (#719)
- **Terminal modes:** no longer pop up the desktop quit dialog (#720)
- **Headless and ACP:** shut down cleanly on signals and broken pipes, without truncating output (#731, #1013)
- **Terminal input:**
  - Fixes for sub-prompts, picker keys and stray escape replies (#730)
  - Ctrl-Z now resumes properly, and Ctrl-C stops a `!` command instead of quitting (#1016)
  - Wide characters and vim word edits behave correctly (#1017)
  - Pickers no longer answer keys you typed beforehand (#937)
- **Chat switching:** async work stays on the chat that started it when you switch chats (#747, #998)
- **Scrolling:** the chat keeps following new output, and approval cards stay in view (#773, #807)
- **Settings:**
  - Fields no longer lose or mangle typed input (#814)
  - Saving no longer reverts changes made elsewhere (#1010)
  - Settings exports that include permission rules now import (#1003)
- **New chats:** start in the repo root and base new worktrees on the main branch (#724)
- **Git guard:** no longer breaks a worktree created during another chat's command (#722)
- **Push and paths:** push errors name the reason, and non-ASCII file names show and revert correctly (#1015)
- **Subfolder projects:** paths in the Changes view and reverts are now correct (#920)
- **Long chats:** `/compact` works on large chats, and automatic compaction no longer fails on evicted content (#1021, #1031)
- **Watch rules:** "Always allow" on a `watch` command now saves an exact rule (#1022)

### Changed
- **Faster launch:** the app opens sooner, and the window no longer waits for the credential store (#630, #640)
- **Smoother streaming:** streamed replies render far more cheaply, and long chats open with much less memory (#626, #635, #636, #866, #871)
- **Saving and searching:** saving and searching large chat histories is much faster (#624, #634, #637, #642, #864, #867)
- **Memory:** use stays bounded on long sessions with screenshots and shell output (#653, #755, #767, #861)
- **Git and search:** faster git, search and glob calls, and reads in one reply run concurrently (#673, #681, #854, #855, #856, #860)
- **Turn startup:** faster, thanks to warm provider connections, better prompt caching and shared cloud clients (#853, #857, #858, #859)
- **MCP and language servers:** MCP servers connect in parallel. At most four language servers run at once (#639, #651)
- **CLI startup:** faster CLI startup (#710, #868, #869)
- **Smaller download:** the app download is smaller (#633)
- **Retries:**
  - A network outage is waited out for up to 5 minutes (#617)
  - Retries are now visible, with no silent hour-long waits on rate limits (#714)
  - Local model servers get a longer idle window (#763)
- **Side requests:** titles, summaries and suggestions run on a cheaper sibling model when one is available (#788)
- **Compaction:**
  - Compacts earlier on models with long-context price tiers (#769)
  - Keeps your own words through compaction (#706, #780)
  - The compaction threshold can be set as a share of the context window or as a token count (#799)
- **Loop detection:** stall detection catches edit-and-rerun loops, and the agent is asked for a status update after long silent stretches (#704, #733)
- **Web pages:** `web_fetch` converts pages to Markdown and caps the extracted text instead of raw bytes (#774, #929)
- **Large rewrites:**
  - `write_file` reports large rewrites and refuses lazy placeholders such as `// ... existing code ...` (#742, #768)
  - Repeat change reviews are bounded (#742)
- **Destructive commands:** commands that wipe databases, volumes or infrastructure now ask in every mode, and every approval names why it is asking (#677, #887)
- **Approval text:** approvals show the full command, prompt or MCP arguments, with hidden characters made visible. The unsandboxed warning appears in every client (#812, #827, #881, #996)
- **Security hardening:** the renderer now runs in the Chromium sandbox. File writes re-check containment at write time. Pushes to local folders are refused. Unsafe "Open" targets are blocked. Hook and MCP approvals are scoped more tightly. Secrets in config files are masked (#709, #813, #819, #820, #828, #829, #834, #935, #995, #1052)
- **Archived chats:** archiving a chat removes its worktree when the worktree is clean and merged (#791)
- **Spawned sessions:** spawned sessions get their own worktree by default (#793)
- **Find:** stops counting at 2,000 matches and shows "2000+" (#648)
- **Notifications:** on macOS they stay on screen, and clicking one always brings Houston forward (#1028)
- **Electron:** updated to 45.5.0 for Chromium and V8 security fixes (#988, #1054)

## v0.12.0 - 2026-11-10

Adds Claude Fable 5.2 and gpt-6.1-terra, retries dropped streams, and fixes macOS updates and OpenAI cost estimates.

This release also updates the bundled Electron runtime for Chromium and Node security fixes.

### Breaking changes

- None.

### Added

- Claude Fable 5.2 replaces Fable 5.1 as the Anthropic flagship in the seeded model list. Existing installs get it added automatically, and Fable 5.1 stays available. It is priced at $8 input, $40 output and $0.20 cached reads per million tokens. The Bedrock, Vertex and Foundry model lists now offer 5.2. The default Anthropic model is still Opus 5.5, and your selected default model does not change. (#594)
- gpt-6.1-terra is now a default OpenAI model, added automatically to existing installs. It has its own pricing ($1 input, $5 output per million tokens) instead of being estimated at the gpt-6.1-sol rate. If you delete it, it stays deleted. (#579)
- When a test, build, lint or similar command is piped into another program (for example `| head`), the shell tool now notes that the exit code belongs to that last program, not the command itself. It also explains how to get the real status. Sandbox and permission hints now appear in this case too, so the agent no longer reads a failed run as a pass. (#574)

### Fixed

- On macOS, choosing **Check for updates → Update** after an update had already downloaded now installs it. Previously the app could restart on the same version. (#551)
- A connection that drops mid-response is now retried instead of ending the run or a subagent with a "terminated" error. A connection that goes silent (for example after a network switch or a sleeping laptop) is retried after 120 seconds without data. Previously the run froze for up to five minutes and then failed. (#557)
- Chats using a reasoning model on an OpenAI-style host (such as OpenRouter) now get a generated title instead of keeping the truncated first message. (#567)
- Test runs piped through `tail` or `head` are now recorded as passed when they pass, instead of "unknown". A test filter that matches no files is now reported as failed. (#568)
- Cost estimates for GPT-5.6 and all GPT-6 models now include prompt-cache write charges. Previously written tokens were billed at the full input price. gpt-5.6-cyber now has its own pricing. (#583)
- Cost estimates for OpenAI prompts over 272K input tokens now use OpenAI's long-context rates on the models that have them. Previously those turns were underestimated. (#585)
- The Houston GitHub Action now retries temporary server and network errors when downloading the Houston CLI (up to 3 attempts), instead of failing on the first error. (#587)

### Changed

- Updated Electron to 45.2.3, which includes fixes for high and critical security vulnerabilities in the bundled Chromium and Node. (#565, #570, #584)
- Cost estimates for `gemini-2.5-pro` and `gemini-2.5-flash` switch to the rates of the models Google redirects them to, starting 2026-12-01. (#579)
- For merge-queue runs, `gh_run_view` now reports where the run stands. It shows the pull request's current state, how many commits have landed on the base branch since the run, and later runs on that branch. It also gives a `git log` command to find fixes to the failing test. (#573)

## v0.11.1 - 2026-10-26

This release fixes updates on macOS so an already-downloaded update installs instead of reopening the old version.

### Breaking changes

- None.

### Fixed

- Check for updates now installs an update that has already been downloaded, instead of restarting Houston into the old version on macOS. (#552)

## v0.11.0 - 2026-10-26

Houston now remembers your preferences and project facts across sessions, plus several agent reliability fixes.

Memories are stored locally in `~/.houston/memory`. The list of saved memories, and any memory the agent reads, is sent to your model provider along with the rest of the conversation context. You can turn memory off at any time.

### Breaking changes

- None.

### Added

- **Memory across sessions:** the agent can save your preferences, corrections, and project facts that the code and git history don't show. It can also update or delete those memories later. Memories are kept per repository or for all projects. (#513, #519, #542)
- **Memory in conversations:** each conversation includes a short list of saved memories. The agent can use the new `recall_memory` tool to read a memory in full or search them. Memories are treated as notes and never outrank your instructions, safety rules, or permissions. (#517)
- **Memory approvals:** saving or deleting a memory asks for approval in the default mode, runs automatically in auto-edit and full auto, and is refused in plan mode. If the conversation has fetched outside content (web, MCP, subagents, or shell commands like `curl` or `git pull`), every memory write asks for approval in every mode, and no allow rule skips it. (#519)
- **Settings > Memory:** a new page to turn memory on or off, open the memory folder, and view, edit, pin, or delete memories (with Undo). Memories left behind by a repository that moved or was cloned again can be moved into the open repository or deleted. (#520)
- **`/memory` command:** in the terminal, list, show, edit, pin, unpin, and forget memories, undo the last deletion, and turn memory on or off. In the desktop app, `/memory` opens Settings > Memory. (#521, #522)
- **Turning memory off:** use the `memoryEnabled` setting, or pass `--no-memory` for a single headless run. (#517)
- **Help menu links:** new Houston Website and Houston on GitHub items, grouped with the Guide. Report an Issue now sits below a separator. (#525)
- **Guide:** a new "Memory across sessions" section. (#522)

### Fixed

- Closing the update banner now cancels an in-progress macOS update download, even if another update check ran during the download. Before, the download could finish and install on the next quit. (#512)
- `run_shell` commands that read input (such as `npm init`, `cat` with no file, or y/n prompts) now exit right away. Before, they hung until the 300-second timeout. (#534)
- When the agent reads a failed CI log, it now sees the end of the log, where the failure is reported. Long logs are also cleaned of timestamps and color codes. (#510)
- Tool calls with quoted numbers or booleans (for example `"42"` or `"true"`) are now accepted as their values instead of failing validation. This mostly helps smaller and local models. (#529)
- Headless runs limited with `--allowed-tools` or `--disallowed-tools` are no longer told to use tools they can't call. In plan mode without `present_plan`, the plan goes in the final message. (#530)
- Test results in the run receipt are now read correctly when a test is followed by `echo $?`. Before, they showed as unknown, or as failed with another command's exit code. (#533)
- A test that reported its status before a later part of the same command timed out is no longer marked as timed out. (#536)

### Changed

- When `web_search` has no API key set, the agent is now told not to guess page URLs to fetch instead, and to tell you which sources it actually read. (#528)
- The GitHub Action now runs the 0.10.0 CLI by default. It also passes the event's repository to the CLI, so GitHub tools work when the working directory has no GitHub remote. (#514)

## v0.10.0 - 2026-10-23

Rewind to any message, per-chat model settings, unread chats, language servers, a GitHub Action, and a new Settings.

This release also changes some defaults: each chat now keeps its own model, reasoning and approval mode, full-auto shell commands get allowlisted network from the start, and global rules move to `~/.houston/AGENTS.md`.

### Breaking changes
- **Model, reasoning effort and approval mode now belong to each chat.** Changing one in an open chat changes only that chat, and reopening a chat runs it on what it last used. Your saved settings are now the defaults new chats start from; **Use for new chats** copies a chat's settings to the defaults. (#369, #394, #395, #444, #447, #448)
- **Global rules moved to `~/.houston/AGENTS.md`.** Global `#` notes saved with "Everywhere" now actually load. `~/.claude/CLAUDE.md` is no longer loaded on its own, only when the global file imports it. A one-time banner (a startup line in the terminal) offers to add the import. (#357, #358)
- **Full-auto shell commands now have network from the first command**, through the egress proxy and limited to its allowlist (package registries, code hosts, and the domains under Sandbox egress). When a command reaches a host the allowlist doesn't list, Houston asks whether to allow that host for this chat. With "All domains" egress, shell still starts offline and asks once. (#300, #504)
- **GitHub tool approvals are scoped by repository and action.** Allowing a read no longer covers merges, reviews or new repositories, so you may be asked again for write actions. In full auto, reads run without asking; writes ask once per repository. (#402, #403)
- Headless runs (`-p`) now exit with code **5** when the last `--verify` check still fails, instead of 0. (#472)
- Esc Esc on an empty composer now opens the rewind picker instead of putting the last prompt back. (#353)

### Required steps
- If you kept global instructions in `~/.claude/CLAUDE.md`, choose **Import it** on the banner, or add `@~/.claude/CLAUDE.md` to `~/.houston/AGENTS.md`. (#357)
- If you script headless runs with `--verify`, handle the new exit code 5. (#472)

### Added
- **Rewind** from any earlier message: the conversation, the code, or both, with a preview of what changes and an **Undo rewind** until you send again. **Edit and resend** reruns from an edited message. Use the Rewind button on a message, Esc Esc, or `/rewind`. (#353, #476, #485)
- **Unread and waiting chats:** the sidebar marks chats that finished, failed, or need your input. Collapsed headers, a title-bar "N need you" pill, and the app icon count them, and **Mark as unread** works from any reply. (#432, #433, #434, #435, #455, #484)
- **Language servers:** after an edit, the agent sees the compile errors and warnings a language server reports, and it can jump to definitions, find references, and rename symbols across files. (#367, #378, #381, #442, #452, #498, #501)
- **A new Settings:** a full page with grouped sections, search, and a Permissions page that brings together rules, trusted folders, sandbox egress and the approval mode new chats start in. Changes save as you make them, with Undo. Modified settings are marked, and you can export, import and reset them. Rules can be edited as text, tested against a call, and show when each was last used. Admin and project permission config is shown too. (#411, #412, #413, #414, #415, #416, #417, #418, #419, #441, #456, #466, #469)
- **Subagent records:** each subagent's steps, report, and setup stream live in the chat and are saved with it. Subagents share the main agent's step budget. (#392)
- **GitHub Action:** run Houston in your own workflows to answer `@houston` mentions, review pull requests, or fix failed CI runs, with your own model API key. (#370, #446)
- **Agent Client Protocol:** `houston --acp` lets editors that support ACP agents run Houston as their agent. (#364)
- **Standalone CLI install channels:** npm and bun (`@houston-code/cli`), Homebrew, the AUR, and an install script. The update notice names the right upgrade command for how you installed. (#422, #424, #427, #428)
- **Headless automation flags:** allowed and disallowed tools, extra instructions, an output schema, MCP config, and a versioned `--json` result for CI. (#368)
- One set of slash commands in the desktop app and the terminal. In the desktop app, `/model`, `/undo`, `/redo`, `/changes`, `/cost` and others now run instead of being sent to the model. (#344)
- Pick a model from a list with `/model` in the terminal. (#355, #389)
- Search chats by folder and branch, as well as by what the user and the assistant wrote, with results that stay live. (#483)
- Cancel the update download from the update banner. (#292)
- Close a single dev-server preview pane. (#293)
- GFM task lists render as checkboxes. (#325, #451)
- View, Go and Help menu items for the app's panels and shortcuts. (#488)
- A status-bar chip brings back a minimized terminal. (#464)
- `gh_run_view` says where a CI run stands now. (#401)
- The product guide is published at houstoncode.ai/docs. (#437)

### Fixed
- **Never lose a message typed during a run**, including while the agent waits on a question or approval, during retries, or when the run stops. (#393)
- The desktop app reopens the chat that was open when it quit. (#505)
- New chat no longer opens a folder picker when no project is set, and the project folder picker opens next to your last project. (#477, #503)
- Refuse to edit a file that isn't UTF-8 instead of corrupting it. (#310)
- Honor `.gitignore` and never hide tracked files in file search. (#340)
- Stream large text files instead of loading them whole; `read_file` on a folder returns its listing. (#405, #407)
- Refuse `notebook_edit` on a notebook changed since it was read. (#342)
- Accept the "*** End of File" line in patches. (#341)
- Recover when the session's working folder was deleted, and warn when the shell is in another checkout of the same repository. (#314, #384)
- Flag unrelated or stale chat history and keep the agent in its worktree. (#382)
- Tell the model when Plan mode switches on or off. (#408)
- Stop retrying an exhausted OpenAI quota. (#335)
- Don't report a review as clean when some reviewers failed. (#453)
- Say a denied call was denied, in plain terms, in both clients. (#454, #474)
- A fork's spend starts at zero, so usage totals don't count it twice. (#475)
- Settings, credentials and schedules saved by another Houston process (the desktop app or the terminal) are picked up instead of overwritten. (#327, #343, #457)
- Saving a `#` note locks the rules file, keeps a symlinked `AGENTS.md` intact, and works around Windows busy-file errors. (#359, #404, #406, #445)
- Keep a worktree another chat still uses when deleting a chat. (#322)
- Share one checkpoint between snapshots started together. (#351)
- Approval prompts no longer race their answer, and show the full change for large files, notebooks and moves. (#312, #376)
- MCP: negotiate the protocol version, read a stdio server's stderr so it can't deadlock, reconnect a dropped notification stream, clear the SSE handshake timer, and open OAuth sign-in on Windows without `cmd.exe`. (#309, #317, #338, #339, #349)
- `view_localhost` cancels file pickers and dismisses page dialogs that would otherwise hang a step. (#397, #398)
- A macOS sandbox write denial is reported as a denied write. (#400)
- The update notice keeps the last known update through a failed check. (#429)
- Every unfinished run is logged and unanswered turns are recorded. (#409)
- Strip markdown links from generated chat titles. (#336)
- The transcript stays at the latest message when you send, switch chats, or a bar opens below it. (#449)
- The command palette and find bar get your first keystrokes, and the find bar refocuses on ⌘F. (#465, #479)
- Mermaid diagrams show at their natural size, and very wide ones scroll sideways. (#387, #390)
- Keyboard and screen reader fixes: focus stays in Connect a model, the composer's + menu works from the keyboard, the message field and its menus are named, and the sidebar's ⋯ menus have proper roles. (#318, #330, #460, #462)
- Code highlighting and the titlebar badge meet AA contrast. (#311)
- Terminal: blank lines between markdown blocks, grapheme-aware wrapping, approval choices shown once, retries kept to one line, costs and tool names matching the desktop app, the real themes in `/help`, and `/help` wrapping. (#345, #346, #347, #348, #350, #352, #354, #361, #471)
- Many layout fixes: the control bar, dropdown sizes, long branch names, chat titles, side-panel empty states, slash-command fonts, attachment notices, and the message-box hint. (#294, #295, #296, #299, #315, #321, #326, #362, #363, #450, #459, #463, #467, #470, #480, #481, #482, #502)
- The Files panel leaves out `.git`. (#461)
- The command palette lists only models you can use, under the picker's names, and the picker no longer shows prices. (#291, #458)
- The update banner stays dismissed while the download runs. (#290)

### Changed
- **Safer git:** Houston's own git runs no repository-defined hooks, filters or signing, and a shell command that plants git hooks or settings for your own git is caught. The side chat's reads follow your permission rules. (#313, #316, #319, #473)
- Situational built-in tools load on demand, cutting per-request overhead by about 45%. (#356)
- Credentials are stored with the async secure-storage API. (#305)
- Built on Electron 45 (Chromium 156), which fixes many Chromium security issues. (#302)
- Packages ship only the target platform's terminal binaries. (#430)

## v0.9.0 - 2026-10-21

Guided setup, side chat, turn receipts, inline visuals, new models, and many safety and reliability fixes.

This release also changes some defaults: reasoning now starts at High, and Enter steers a running turn.

### Breaking changes
- Reasoning effort now defaults to **High**. Installs that still had the old default of Off are moved to High once, so each step uses more output tokens and time. Lower it from the reasoning menu next to the model picker or with `/reasoning`. (#241)
- In the desktop app, pressing Enter while a turn runs now **steers** it (the agent reads your message before its next step). ⌘+Enter (Ctrl+Enter on Windows and Linux) queues the message for after the run instead. (#250)
- Slash commands typed mid-turn now run as commands instead of being sent to the model as text. `/compact` waits until the turn ends. In the terminal, a known command typed mid-turn runs once the turn ends. (#203)
- Shell commands that can discard work (for example `git reset --hard`, forced `git push`, `git clean -f`, `rm -r src`, `find … -delete`) now ask for approval in every mode, including full-auto. (#246)
- Writing to a credential file (`.env` and `.env.<name>`, private keys, credential stores) now asks for approval in every mode, including full-auto, whether a file tool or a shell command does it. Templates like `.env.example` don't ask. An allow rule or **Allow for run** still skips the prompt. (#177)
- Shell allow rules now match quoting and whitespace exactly as bash reads them. A quoted `*` no longer matches a bare `*`. Rules saved by earlier versions mean exactly what their text says, so you may be asked once more for some commands. A saved shell allow ending in a lone backslash now matches nothing. (#206, #214)
- Headless runs (`-p`) now report how they ended through their exit code, so a run that stops at its step cap no longer exits 0 like a finished task. An invalid flag value exits 2 before any model call. (#220)

### Required steps
- If you want reasoning off, set it back to Off after updating (reasoning menu or `/reasoning`). (#241)
- If you script headless runs, check that your scripts handle the new exit codes. (#220)
- Optional: run **Clean up rules** in Settings to remove shell allow rules that no longer match anything. (#214)

### Added
- **Getting started checklist** for new users: connect a model, open a folder, send a first task. API keys are tested before they're saved, and finished steps can be changed. Existing users see no checklist or banner. **Take the tour** in the command palette and the Help menu replays the tips. (#159, #232, #234, #250, #251)
- **Side chat:** a docked panel for quick, read-only questions about the open chat, even while a turn runs. Send an exchange to the main chat or continue it in a new chat. Each chat keeps its side chat through plan reviews, chat switches, and restarts. Terminal: `/btw`. (#179, #224, #229)
- The agent can **propose parallel sessions** as a card (Start session, Do it here, Dismiss). Spawned sessions can start with a copy of the chat and report back when they finish. Sessions you start from a proposal don't count toward the background session limit. (#179, #208)
- Spawned sessions nest under the chat that started them in the sidebar, with foldable parents that stay folded across restarts. (#228, #230)
- **Turn receipts:** a "Recorded by Houston" row under each reply lists what actually ran: tests, builds, installs, browser checks, background servers, subagent work, the verify command, and files changed. It flags todo items marked done with nothing run behind them, and tracks progress on an accepted plan across turns. (#252, #261, #263, #264)
- Plan review shows whether the plan's checks can run on this machine (network, runtimes, dependencies) before you accept it. (#262)
- **Inline visuals** in replies: SVG and Mermaid diagrams render in the chat. Sandboxed interactive HTML is off by default (Settings > Appearance). (#269)
- The agent can show workspace images in a gallery, render HTML mockups at desktop, tablet, or mobile sizes, and capture the running app at several viewports and color schemes. The image viewer has a before/after compare slider plus Copy, Save, Show in Files, and Open file. (#267, #268)
- `view_localhost` supports double-click, key presses, and text checks in one multi-step call. (#227)
- **Searchable model picker** with per-model prices, a New mark, providers ready to use listed first, and badges read aloud by screen readers. (#163)
- Fetching a provider's models now summarizes what changed: new models, models no longer listed, and new models this build doesn't fully recognize. (#167)
- **Claude Haiku 5.5** with its 1M context window and prompt-length pricing, added to existing installs. (#175)
- **Gemini 4 Argon**, added to existing installs. Announced price changes now take effect on their date without an update. (#176)
- A **Help** menu on every platform, with Houston Guide and Report an Issue (and the menu search field on macOS). (#173)
- **File** menu items: New Chat, New Chat in Another Folder (⇧⌘N, rebindable), Open Recent, Import Chat, and Export Chat. (#218)
- Import chats from HTML exports. Older HTML exports bring back their text only. (#196)
- Background tasks moved to a **Tasks** tab in the right-hand dock, with readable command names, folders, port chips, and running work listed first. (#278)
- The Preview dock tracks every local URL a dev script prints and shows the full URL. The agent is told which address a server actually bound, and is warned when a port belongs to another project's server. (#245)
- The agent can close, reopen, and toggle draft on pull requests, and close or reopen issues, with an approval each time. (#219)
- Headless flags: `--effort`, `--max-turns`, `--max-cost`, `--verify`, and `--allow-shell-network`, a prompt from stdin, and a final `--json` result line. (#220, #233)
- Slash commands and ship buttons (Create PR, `/review`, `/agent`) now show as a compact chip instead of the long prompt Houston sent, with the full instructions behind a disclosure. (#174)
- The Steered label on a message is kept when the chat is reopened. (#253)

### Fixed
- Denying the macOS Keychain prompt no longer leaves key saves failing with no way out. Settings explains the fix and offers a **Restart Houston** button. (#158)
- `.env` values with secret-like names (`SECRET`, `TOKEN`, `PASSWORD`, …) are now redacted from output, and the agent can't write a redaction marker over a real secret. (#177)
- Closed several ways the agent could bypass approval prompts or permission rules: credential-file reads in parallel batches, subagent tool calls, `apply_patch` file rules, and respelled or quoted shell commands. Also fixed shell paths outside the project that went undetected, including Windows-style paths when Houston runs on macOS or Linux, and rule cleanup splitting chained commands into broader allows. (#182, #193, #206, #212, #213, #215, #226, #271)
- Closed symlink escapes: a repo's rules file or skill pointing outside the workspace is no longer read, and reverting a turn can no longer write outside the workspace. (#186, #194)
- The interactive Preview pane now blocks downloads and denies camera, microphone, location, and notification requests. (#185)
- Text from GitHub tool output (titles, branch names, error messages) is now marked as untrusted for the agent. (#222, #225)
- Reverting a turn no longer corrupts binary files, and the Revert bar now appears after every file-writing tool. (#197)
- Long single prompts are now compacted before they exceed the context window, and prompt caching stays effective across turns. (#181)
- A reply cut off at the output limit is continued automatically instead of ending the run, and a cut-off tool call is never run with empty arguments. (#189)
- A connection drop mid-reply now retries the turn instead of ending the run. (#239)
- A model the provider doesn't serve now gives a plain message, moves to your fallback model if one is set, and is flagged in the picker. (#242)
- Resending a message whose turn failed no longer sends it twice. (#243)
- Fixed conversations that became unusable after an empty reply, tool images with parallel calls, or a truncated OpenAI reply. (#183)
- Fixed Gemini tool-using turns that could fail on the second step. (#195)
- A turn now ends with an error instead of hanging or crashing when a hook receives a large payload. (#201)
- Background dev servers left running after a crash or force-quit are stopped on the next launch. (#236)
- Non-ASCII text in shell, search, and MCP output is no longer garbled. A crashed MCP server no longer crashes the terminal client. (#187)
- New files no longer show an extra blank added line in diffs. (#184)
- Generated chat titles no longer include markdown such as `##` or `**`. (#188)
- Usage after a fallback model is billed to the model that served it. The cost breakdown adds an "Earlier models" row so older conversations add up. (#198, #244)
- Fixed approval summaries for GitHub actions, files created by `apply_patch` (missing final newline, lost executable bit), and notebook cell inserts. (#190)
- Fixed custom agents whose `tools:` is written as a YAML list, and stale directory listings on Windows. (#198)
- The status bar now says when it's waiting for your answer, plan review, or approval. Stopped prompts read "Not answered" instead of internal text. (#192)
- The Preview pane no longer covers the Files, Scorecard, and Doctor panels, and Shift+Tab in Doctor no longer changes approval mode. (#191)
- The Changes, Files, Scorecard, and Doctor panels now trap and restore keyboard focus. (#204)
- Windows paths show their folder name instead of the full path. Shortcut hints follow your platform and key bindings. (#202)
- Every tool row now has a readable label. Connection retries update one notice instead of stacking six. (#205)
- Terminal: custom commands with hyphens, digits, or capitals now autocomplete, and prompts, menus, and long lists no longer print twice or overflow. (#199, #200)
- Updates that macOS refuses to install now offer a manual Download link instead of a Restart to install button that did nothing. (#209)
- npm no longer warns "Unknown env config devdir" on every command. (#238)
- Settings and chats opened by an older Houston version no longer cause migrations to run twice after upgrading again. (#164)
- Shell commands approved without network access now fail fast and say so. (#231)

### Changed
- New installs start in **full-auto** on macOS and Linux, where the sandbox confines shell commands, and in ask elsewhere. Existing installs keep their mode. (#246)
- The terminal now starts in the approval mode the desktop app last used instead of always starting in ask. `--approval` and `--full-auto` still override it for a session. (#246)
- Electron is updated to 44.9.1 (Chromium 152.0.7977.167), with the upstream Chromium and V8 security fixes since 44.7.0. (#249)
- "Reasoning off" on Claude models that always think now sends minimal reasoning and is labelled **Think: minimal**. (#162)
- The local providers are renamed **Ollama (local)** and **LM Studio (local)**, unless you renamed them yourself. (#161)
- Deleting a chat with an untouched worktree now asks a simple Delete/Cancel and removes the worktree. (#165)
- Revert and Redo no longer show a blocking dialog. A notice appears only if some files couldn't be restored. (#207)
- A long turn that keeps discovering new things can continue past the step cap instead of stopping mid-investigation. (#235)
- The agent now reads a file before overwriting or editing it, so it won't clobber changes you made mid-run. (#237)
- `/plan`, `/ask`, `/auto`, and `/full` confirm with the mode's name. Long dashes are removed from app and terminal text. (#191, #210, #256)

## v0.8.0 - 2026-10-17

Windows and Linux fixes, a host-aware system prompt, cheaper prompt caching, and defenses against injected text.

This release focuses on cross-platform parity, agent prompt quality, and hardening the agent against attacker-written content from GitHub, the web, and MCP servers.

### Breaking changes
- None.

### Added
- New system prompt guidance: the agent now verifies web apps by exercising real flows (log in, submit a form, call an endpoint) instead of just loading a page, reads values back from files or output rather than from what it meant to write, and never changes your local config (`.env`, credentials, tool or editor settings) to run a check. (#133)

### Fixed
- Windows: format-on-save and post-edit diagnostics now run, so formatters and checkers like ruff, gofmt, prettier, and eslint are found and executed correctly. (#147)
- Windows: `run_shell` commands after the first in a session no longer fail to start. (#146)
- Windows: a deny permission rule on a directory now correctly covers the files inside it. (#146)
- Windows: routine commands using `2>/dev/null` are no longer wrongly flagged as escaping the workspace and forced through approval. (#146)
- Windows: new git worktrees no longer show up as untracked. (#146)
- Windows: @-mentions now give correct directory suggestions and filename ranking in non-git folders. (#146)
- Linux: the agent is now told that `view_localhost` and the Preview panel usually cannot reach a dev server started by a separate `run_shell` command, and what to do instead, preventing wasted steps. (#143)
- Prompt caching: the system prompt now stays stable for the life of a conversation, so editing files no longer re-writes the whole history to cache on every turn (a significant cost reduction on coding sessions). (#134)
- Deleting a chat with "Delete & remove worktree" now shows a readable message when the worktree has uncommitted or untracked files, naming the branch and telling you the work was kept. (#127)
- Plan mode's refused-tools notice now names every tool it actually refuses, instead of an outdated short list. (#149)

### Changed
- The system prompt is now host-aware: it names the actual OS and states whether shell commands run confined, with Git Bash / cmd.exe notes on Windows and BSD-tools notes on macOS, and gives clearer guidance on tool choice, scope, and verification. (#128)
- GitHub CI tools (`gh_run_view`, `gh_run_list`, `gh_pr_checks`) now isolate attacker-controllable text (job, step, check, and workflow names, and logs) behind a safety fence, so a fork's workflow cannot pose as trusted instructions to the agent. (#150)
- GitHub issue and pull request text, `web_search` results, and MCP tool results are now fenced as untrusted content, closing a path for injected text to steer the agent. (#139)
- Tool results, agent notices, tool descriptions, and prompts now use plain punctuation and wording, which read more cleanly in transcripts. (#131, #129)

## v0.7.0 - 2026-10-14

Houston runs smoothly in new repos, picks dependencies that fit your toolchain, and runs longer on productive turns.

This release focuses on fresh `git init` projects, runtime detection, and smarter dependency choices by the agent.

### Breaking changes
- None.

### Added
- Houston now detects runtimes installed via nvm, fnm, Volta, mise, asdf, pyenv, rbenv, rustup, Go, Bun and Deno, and offers a one-click Install when a needed runtime is missing (#122)
- Productive turns can now run past the step cap automatically while they keep making progress, with a new Loop control setting (editing the step count pins the switch) (#116)
- The ship button now adapts to your repo state: Publish to GitHub, Push first commit, or Commit & push when there is no remote or no commits yet (#100)

### Fixed
- macOS sandboxed commands can now signal their own child and grandchild processes, fixing `kill EPERM` failures in tools like `next build`, webpack and jest (#115)
- Git context, diffs and the Changes panel now work in a fresh repo with no commits, including staged files (#113)
- Starting a chat with a worktree in a repo that has no commits no longer fails silently (#111)
- The model picker now reads "No models configured" for a provider with no models (#124)

### Changed
- Before scaffolding a project or adding a dependency, the agent now checks your installed toolchain and looks up current package versions instead of pinning versions from memory, and prefers packages without a native compile step (#125)

## v0.6.0 - 2026-10-07

Refreshed the Claude, GPT-6, and Gemini model defaults with corrected pricing, plus faster chat titles.

New installs seed the latest model lineups, and existing installs have the new models appended automatically with nothing removed, so your current default and any models you still use keep working.

### Breaking changes
- None.

### Added
- Claude 5.x defaults: new installs seed Fable 5.1, Opus 5.5, Sonnet 5.5, and Haiku 4.5, with Opus 5.5 as the default. Existing installs get the three new models added (#108)
- GPT-6 line: new installs seed gpt-6-astra, gpt-6.1-sol (default), and gpt-6-luna, with the models added to existing installs too (#103)
- Gemini defaults: new installs seed Gemini 3.1 Pro Preview, 3.8 Flash (default), and 3.5 Flash Lite, with the models added to existing installs (#99)

### Fixed
- Fresh installs no longer land on a broken Gemini default: the old 2.5 Pro seed could only fail for new accounts (#99)
- Claude 5.x models added via fetch from provider now show the reasoning toggle and R chip and send the correct thinking config, and keep working across long sessions (#98)
- Removed an em dash from the Changes panel scope line (#102)

### Changed
- Chat titles now generate in parallel with the first turn, so they appear sooner instead of after a long turn finishes. Chats whose first turn errors or is aborted now also get a generated title (#95)
- Corrected per-model pricing for OpenAI, Gemini, and Claude models to match published rates (#103, #99, #98)

## v0.5.0 - 2026-10-03

Share Houston from anywhere, smarter in-place updates, clearer connection errors, and live review findings.

This release also tightens shell permission matching and tidies saved rules.

### Breaking changes
- None.

### Required steps
- If you use shell permission rules, open Settings > Tools & Permissions and click "Clean up rules" to migrate saved rules: pure-scaffolding allows are dropped and keyword-prefixed allows (like `do wc`) unwrap to the real command. This closes a case where loop and subshell bodies could auto-approve or dodge a deny. (#85, #84)

### Added
- Share Houston: a one-click share action in the sidebar footer, a "Share Houston…" menu item, a command palette entry, and `/share` in the terminal UI. macOS opens the native share menu; Windows and Linux copy the invite and offer email; the TUI copies over OSC 52 (works over SSH) and always prints the link. (#93)
- Automatic update checks every 6 hours while Houston is open, not just at launch. (#83)
- The "Check for Updates…" dialog now has an Update button that downloads and restarts into the new version on signed macOS. (#83)
- A "Check for Updates…" item in a new Help menu on Windows and Linux. (#88)
- Review findings now appear live under the review row as each reviewer reports, with verification status, skeptic votes, and a severity tally, instead of only in the final report. (#24)

### Fixed
- Windows connection failures now trust the OS certificate store, so chats and title generation work behind TLS-inspecting proxies and endpoint security. (#87)
- Connection errors now include the real underlying cause (for example, an unresolved host or missing issuer certificate) instead of a bare "Connection error." (#87)
- "Clean up rules" now actually removes redundant and dead shell allow rules and shows a status line (removed N / already tidy / error). (#82)
- Count-only `head`/`tail` allow rules (like `tail -60`, `head -c 4000`) collapse to the bare program, so the Permissions panel no longer fills with near-duplicates. Rules naming a file or using `tail -f` stay exact. (#84)
- Replaced em dashes in retry, step-limit, output-limit, and verification notices in the chat transcript. (#89)

### Changed
- Update downloads on Windows and Linux now go to the website instead of the GitHub Releases asset list. (#88)
- The Updates controls moved out of Settings > Appearance into their own Updates tab. (#88)
- "What's new" now appears as a non-modal card in the bottom-right corner that does not steal focus, instead of a centered modal. (#83)
- Restarting to install an update, and quitting with ⌘Q, now ask first when chats or background tasks (terminals, backgrounded shells) are still running. (#83)

## v0.4.0 - 2026-10-01

Website redesign, plus more reliable shell handling and clearer update and download guidance.

This release reworks the marketing site and fixes several agent and shell behaviors.

### Breaking changes
- None.

### Added
- A small Beta badge now sits next to the Houston name across the website (#72)

### Changed
- Redesigned the marketing website on a small light/dark design system, with clearer page structure and copy (#60)
- Download cards now use generic device outlines instead of platform logos (#53)
- A step-capped turn now ends with a plain-text summary of what finished, what's left, and how to continue, instead of a dropped tool call (#68)
- In full-auto, shell commands that reference /dev/null, other content-free devices, or the temp directories no longer trigger an approval prompt (#64)
- Removed the "Not affiliated with NASA." footer line, and made the Beta badge tint read clearly as blue in light mode (#73, #72)

### Fixed
- The website now recommends the correct download for Apple Silicon Macs browsing in Safari (#71)
- Website assets revalidate on each use, so a corrected download recommendation shows as soon as a deploy lands instead of up to a day later (#74)
- A failed update check no longer shows the raw network error: offline now reads "Check your internet connection and try again." (#59)
- The terminal update notice headline is now trimmed at the first sentence rather than cut at 120 characters (#56)
- Tool calls whose arguments carry leaked tool-call markup are rejected instead of reaching you or failing with a misleading error (#67)
- kill_shell now reports what actually happened and cleans up orphaned background server processes that previously lingered and held ports (#66)
- Shell commands with file-descriptor redirections (for example `2>&1`) are no longer mis-split, preventing bogus "Always allow" permission rules (#65)
- Wrapped list items now render as proper lists on the privacy page (#61)

## v0.3.0 - 2026-09-27

This is Houston's first public release, published from github.com/houston-code/houston. Since 0.2.0, the terminal client has grown into a full interactive REPL (a raw-mode composer with vim keys, a real command menu, reviewable diffs, queued follow-ups, `/undo` and `/redo`, and a `/login` wizard). Both clients can now steer a running turn. The agent gains scheduled and resumable subagents, GitHub review and merge tools, and notebook editing. There are new Azure OpenAI, Microsoft Foundry, Bedrock, and Vertex providers, plus fallback-model chains, and MCP servers can now use OAuth sign-in and elicitation. Security work bounds what a full-auto run can send off the machine and closes several shell-approval and SSRF gaps.

### Breaking changes
_None._

### Required steps
_None._

### Added
- **Contributing:** the repository includes contributor guidelines.
- **Steer a running turn** from the desktop composer or the terminal instead of stopping it. If you decline a steer, it is queued as its own message.
- **Desktop slash commands:** `/doctor` health view, `/agent <name> <task>` to dispatch a workspace agent, `/clear`, `/skills`, `/agents`, and `#` to save a standing instruction to the instructions file Houston already reads.
- **Per-model cost breakdown** with the prompt-cache split, in the desktop control bar and in `/cost`. Cache usage is now reported for OpenAI-compatible, Gemini, and hosted providers, not just Anthropic, and host-listed per-model pricing is used when available.
- **Terminal REPL:**
  - A raw-mode composer with multi-line editing, bracketed paste, Ctrl-R history search, and vim keys.
  - A live command menu that includes project and user commands.
  - `/login` wizard for provider API keys (including a cloud provider's setup fields) and a `/settings` hub with `/hooks` and `/mcp` editing.
  - Reviewable diffs with line numbers, word-level marks, and highlighting.
  - Type while it works: follow-ups are queued, and Esc stops the run.
  - Shift-Tab cycles the approval mode, even mid-run.
  - `/undo`, `/redo`, and `/changes` over the existing file snapshots.
  - `/agent` to run one of your own subagents, and `/spawned` to open background sessions the agent started.
  - `/reasoning`, `/mcp tools`, `/verbose`, `/output`, `/compact`, `/review`, `/plan`, and custom commands.
  - `!` runs a command in your own shell, and `/image` pastes your latest screenshot.
  - The agent's todo list is drawn in full, and you get a bell, title, or notification when a run needs you.
  - Light and colorblind-safe themes that are remembered.
  - `--continue` and `--resume` at launch, plus a version indicator, a daily update check, and `/doctor`.
- **Bare `houston` command.** The standalone CLI installs to `~/.local/bin`. A new `houston providers` command adds and removes model hosts and stores their keys, and a missing key now gives a clear error that names the environment variable to set.
- **`--on-approval <allow|deny|fail>` for headless runs** decides what a gated tool call gets when there is no one to ask. It defaults to `deny`, so `--approval auto-edit` or the read-only default can't run shell commands or reach the network unattended; under `--full-auto` it defaults to `allow`. Use `fail` to exit non-zero when a run hits a permission wall.
- **Providers:** Azure OpenAI and Microsoft Foundry, native Amazon Bedrock and Google Vertex provider kinds, and fallback-model chains for when the selected model can't serve a turn. OpenAI Responses reasoning state is kept across tool calls. Gemini context windows come from the live model list, and explicit prompt caching is used on OpenAI-compatible routes that support it.
- **Subagents and automation:** scheduled runs, a model choice per dispatch, live progress, resumable and nested subagents, and a `spawn_session` tool for background sessions. Dispatched agents can get network access, but only with your consent.
- **GitHub tools:** `gh_pr_review` and `gh_pr_merge`.
- **MCP:** OAuth sign-in for remote servers, interactive elicitation (desktop, terminal, and headless), prompts, env and cwd settings, and clearer server status.
- **Notebooks:** `.ipynb` files are read as cells and edited cell by cell. Binary files are detected by their content.
- **Editing:** `apply_patch` accepts plain unified and `git diff` patches. The approval card shows line numbers and word-level diffs, and you can deny a request with a reason.
- **Permissions:** trusted folders (project config can be elevated only with your consent, and you can review those decisions in Settings or with `/trust`). There is also an admin-locked managed-policy tier that can only tighten rules, and a redesigned Permissions panel that generalizes and deduplicates `run_shell` rules.
- **Skills and commands:** skills can expose their bundled resource files. Custom commands can be user-scoped and support frontmatter and positional arguments, and `@`-completion now searches your files.
- **Checkpoints** are saved to disk and cover `apply_patch`. Context compaction uses a window-relative threshold and its state survives restarts.
- **Built-in guide skill** that lets Houston answer questions about its own features.
- **Updater:** shows download progress and offers restart-to-install.

### Changed
- The bundled runtime is Electron 44.4.5 (Chromium 152), which includes upstream security fixes (#23).
- Default Gemini models moved to the 3.x line. Retired models and `gemini-3.5-flash` (which couldn't serve reliably) were removed from the defaults.
- The "no progress" stall stop is gone, so long read-only investigations are no longer cut short. Stall and budget nudges now appear as system notes instead of user turns.
- Provider defaults are chosen by capability order, and a model removed from Settings is dropped from the selection automatically.

### Fixed
- Transient provider failures are retried, and the retry is reported. OpenAI, Responses, and Gemini now respect the requested max tokens. Gemini reports truncation and counts thinking tokens.
- Every write shows a true diff against the file on disk. An approval diff can no longer be empty, and the terminal no longer asks you to approve edits without showing them.
- `apply_patch` is all-or-nothing again: a failed patch is rolled back. Fuzzy edits re-adapt indentation, and several patch and edit data-loss gaps are closed.
- Cached reads are checked against disk before they are served. The JS search fallback now matches ripgrep, and real ripgrep errors are shown instead of a misleading message.
- Prompt-cache tokens are priced correctly, with one cost summary per turn.
- A steer that arrives during the final turn is no longer dropped or shown twice. Esc in `/doctor` no longer cancels a run.
- Terminal fixes: Ctrl-C interrupts a running turn, EOF no longer crashes a prompt, the `/login` key prompt no longer echoes the key, text is measured by Unicode width, and hook and MCP edits apply on the next message instead of after a restart.
- `/model` and `/resume` keep the saved model and conversation metadata in sync, including in headless resume.
- Windows `gh.exe` detection, and several MCP, markdown-rendering, and atomic-write (cross-process) reliability fixes.
- The website's Linux download buttons, the README install table, and the GPG example now use the real artifact names (#20).

### Security
- **Bounded exfiltration in full-auto:** per-destination network consent, masking of credentials in outbound requests, a sandbox egress allowlist once shell network access is granted, and a prompt before reading credential or secret files.
- **Untrusted web content:** `web_fetch` output is fenced, screened for prompt injection, and read in isolation. DNS-name SSRF and DNS rebinding are blocked by pinning vetted IPs.
- **Shell approvals:** five fail-open gaps are closed. Permission-rule subjects are canonicalized so quoting and path tricks can't slip past a rule. Hook-rewritten arguments are re-checked, and a hook "approve" can't bypass a managed or project ask rule. A writable subagent's unconfined shell fails closed and prompts you.
- **Secrets:** subagent outputs are redacted before they reach the provider, and AWS temporary key IDs and Google OAuth tokens are now detected. Houston warns when key storage falls back to weak encryption.
- **Files:** credential files (the CLI credentials, MCP OAuth tokens, shell snapshots) are written owner-only (0600).
- **Other:** git-derived writable roots are validated. MCP refuses a cross-origin SSE endpoint before sending credentials. Exported conversations carry a Content-Security-Policy.
- Releases are gated on a scan of the bundled native runtime, and ship with SBOMs, cosign signatures, and SHA-256 checksums (see the README for how to verify a download).

## v0.2.0 - 2026-07-12

> PR numbers in this section refer to the pre-release development repository and do not link to this one.

Houston 0.2.0 takes the app fully cross-platform, adding Windows and Linux execution backends alongside signed, notarized macOS builds with in-app auto-update. Beyond the desktop app, it adds a standalone CLI and an interactive terminal mode, broader model and provider support (the OpenAI Responses API, Amazon Bedrock, MCP resources, and one-click setup for known model hosts), and richer agent workflows including writable subagents, invocable skills, session persistence and search, and durable long-context memory. It also lands a large batch of security hardening (secret redaction, SSRF and symlink-escape fixes, and honest sandbox confinement) plus dozens of UX refinements across chats, diffs, the Files panel, and PR tooling.

### Breaking changes
_None._

### Required steps
_None._

### Added
- Sign + notarize macOS builds and enable in-app auto-update (#<!-- -->420)
- Offer git init on the first agent write into a non-repo (#<!-- -->418)
- SEO + AI-discoverability (FAQ, rich schema, llms.txt) (#<!-- -->414)
- Offer "Initialize git repository" in the empty Changes panel (#<!-- -->413)
- Real screenshot, consistent logo, docs-sync test (#<!-- -->411)
- Marketing + download site with Cloudflare Pages deploy (#<!-- -->409)
- Titlebar tooltips, Files "Open", scorecard in Settings; scope background tasks; fix drawer close (#<!-- -->408)
- RepoIdentity resolver for stable per-repo scope keys (#<!-- -->401)
- Move Legal into its own tab (#<!-- -->400)
- Redact secrets from composer input and titles (#<!-- -->396)
- Enable interleaved thinking on legacy Claude 4 models (#<!-- -->383)
- Support MCP resources (list + read) (#<!-- -->382)
- Make project skills invocable via a `skill` tool (#<!-- -->381)
- Opt-in, sandbox-confined writable subagent tier (#<!-- -->380)
- Expand hook lifecycle + JSON directive protocol (#<!-- -->379)
- Redact secrets from tool results and logs (#<!-- -->378)
- Add claude-fable-5 and lowercase seeded model labels (#<!-- -->368)
- Standalone CLI: run -p/-i without Electron (#<!-- -->360)
- Schema-version persisted chats; migrate on load, quarantine corrupt files (#<!-- -->352)
- Multi-line composer (raw-mode stage 2) (#<!-- -->350)
- Arrow-key pickers for approvals & ask_user (raw-mode stage 1) (#<!-- -->349)
- Plan-mode review handoff (#<!-- -->348)
- Image input (/image <path>) (#<!-- -->347)
- Color themes (/theme default | bright | mono) (#<!-- -->346)
- Capability introspection (/skills /agents /mcp /hooks) (#<!-- -->345)
- --continue / --resume bridge between -p and -i (#<!-- -->344)
- Session search (/resume <query>) and /fork (#<!-- -->343)
- Tab completion (slash + @-file) and persistent history (#<!-- -->342)
- Thinking/elapsed spinner (flicker-safe single-line redraw) (#<!-- -->340)
- Syntax-highlight fenced code blocks (#<!-- -->338)
- Render assistant markdown to ANSI in the terminal (#<!-- -->337)
- Status line, live progress events & ANSI-aware wrapping (#<!-- -->336)
- Stall detection, adaptive turn budget with landing reminder, and end-of-run verification gate (#<!-- -->328)
- Durable context: recall tool, pinned working memory, and tool-result eviction (#<!-- -->326)
- Persist sessions and resume with /resume (#<!-- -->325)
- Parallelize the read subset of mixed turns and validate tool-call arguments before dispatch (#<!-- -->324)
- Per-model loop scorecard aggregated locally from persisted runs (#<!-- -->323)
- Content-addressed cache for repeated read-only tool calls within a run (#<!-- -->322)
- Diff previews, result snippets & session cost meter (#<!-- -->321)
- Interactive terminal mode (Houston -i), foundation (#<!-- -->320)
- Persistent "Always allow/deny" + per-kind, conversation-scoped "Allow for run" (#<!-- -->315)
- Syntax-highlight the file preview code pane (#<!-- -->313)
- Finder-like Files panel with in-app preview (#<!-- -->312)
- Live preview dock for started dev servers (#<!-- -->311)
- Create PR bar at the top of the composer (#<!-- -->305)
- Meter dispatch_agent subagent token cost into session usage (#<!-- -->303)
- Roll review token cost into the session usage meter (#<!-- -->302)
- Add "+" attachment menu (#<!-- -->298)
- Make the Pinned and Ungrouped sections collapsible (#<!-- -->293)
- Show a "running" indicator on every chat with a live run (#<!-- -->284)
- Add Amazon Bedrock (API key) to the host catalog (#<!-- -->279)
- Send reasoning_effort for host-listed reasoning models (#<!-- -->277)
- Stream review_changes subagents as their own live rows (#<!-- -->271)
- Live-preview the appearance theme before saving (#<!-- -->266)
- Surface review progress and token cost (#<!-- -->265)
- Split large diffs by file instead of truncating (#<!-- -->264)
- Per-finding multi-vote verification (high effort) (#<!-- -->263)
- Path scoping, finding dedup, and a re-review nudge (#<!-- -->262)
- Capability metadata from host model listings (#<!-- -->261)
- Per-provider custom HTTP headers (#<!-- -->260)
- One-click catalog of known model hosts (#<!-- -->259)
- Persist a failed turn so the Retry banner survives reload (#<!-- -->258)
- Explain the no-tools warning with a hover tooltip (#<!-- -->256)
- Warn at selection time when a local model can't call tools (#<!-- -->253)
- Friendlier error when a model can't do tool calling (#<!-- -->252)
- Show repo name with branch for worktree chats (#<!-- -->234)
- Block page subresources to private/LAN/metadata hosts (#<!-- -->230)
- Show tool-produced images to OpenAI and Gemini (#<!-- -->229)
- Drag-to-reorder chats within a group / ungrouped (#<!-- -->228)
- Beautify and clarify the settings console (#<!-- -->227)
- Make dragging chats into groups actually work (#<!-- -->226)
- Add Icon component and convert font-fragile glyphs to inline SVG (#<!-- -->225)
- Archive/unarchive chats and filter by status (#<!-- -->223)
- Native Settings… and Check for Updates… app-menu items (all platforms) (#<!-- -->221)
- Show optional-integrations status (gh, formatters) + how to enable (#<!-- -->220)
- AI-generated release notes with deterministic fallback (#<!-- -->206)
- Manual release pipeline + public distribution repo (#<!-- -->203)
- Opt-in diagnostics-on-save feedback loop (#<!-- -->200)
- Cross-platform build + distribution (4/4) (#<!-- -->195)
- Windows execution backend + portability (3/4) (#<!-- -->194)
- Linux bubblewrap backend (2/4) (#<!-- -->193)
- Cross-platform backend abstraction + honest sandboxed flag (1/4) (#<!-- -->192)
- Keyboard shortcuts: command palette, history recall, session switching, find, mode cycling, customization (#<!-- -->189)
- Move the approval-policy field after the thinking field (#<!-- -->185)
- Future-proof ordering + window heuristics for new releases (#<!-- -->183)
- Show the current branch when "New worktree" is off (#<!-- -->174)
- Order picker by capability, families grouped, newest first (#<!-- -->173)
- Custom model picker: sorted, consistently labeled, opens upward (#<!-- -->171)
- Fill the desktop on first launch, restore saved bounds after (#<!-- -->170)
- Inline worktree setup in the control bar; default new chats to a worktree (#<!-- -->165)
- In-app multi-tab integrated terminal (#<!-- -->164)
- Report real per-model context window (1M for current Claude) (#<!-- -->161)
- Redirect package-manager caches so installs succeed (#<!-- -->153)
- Issue, CI-run, and PR-checks gh tools (#<!-- -->152)
- Created/merged PR notices in the session transcript + desktop ping (#<!-- -->151)
- Resizable + collapsible left pane (#<!-- -->150)
- Gh_repo_create tool + clearer sandbox-network messaging (#<!-- -->149)
- Model-summarized chat titles (#<!-- -->148)
- In-app update banner, manual check, and post-restart "What's new" (#<!-- -->147)
- Native desktop notifications for agent events (#<!-- -->145)
- Queue input typed mid-run, sent combined when the run ends (#<!-- -->144)
- Create PR button in the Changes panel (agent hand-off) (#<!-- -->143)
- Ask_user tool for structured questions (#<!-- -->142)
- Working-tree Changes panel (uncommitted diff vs HEAD + untracked) (#<!-- -->141)
- Lazy MCP tool loading via find_tools (#<!-- -->140)
- First-class PR-sweep board (pr_sweep) (#<!-- -->139)
- First-class GitHub PR tools via the gh CLI (#<!-- -->138)
- Fold read bursts into "Read N files" + drop list_dir rows (#<!-- -->137)
- Seed GPT-5 family + backfill built-in defaults on upgrade (#<!-- -->135)
- Make the shell-output context budget user-configurable (#<!-- -->134)
- Apply reasoning-effort changes to the in-flight run (#<!-- -->133)
- Start a new chat in its own branch + git worktree (#<!-- -->131)
- Apply approval-policy changes to the in-flight run (#<!-- -->130)
- Hardened read-only git_status / git_diff tools (#<!-- -->125)
- Per-model system-prompt addendum (#<!-- -->123)
- Git worktree awareness in agent context (#<!-- -->122)
- OAuth-credential store foundation (api-key + oauth shapes) (#<!-- -->121)
- SSE transport + static bearer/header auth (#<!-- -->120)
- Local plugin system with lifecycle hooks (#<!-- -->119)
- Opt-in auto-format after edits (#<!-- -->118)
- Export a conversation as self-contained HTML (#<!-- -->117)
- Per-agent tool restriction for custom subagents (#<!-- -->116)
- Vision/reasoning capability flags + composer gating (#<!-- -->115)
- /compact, /plan|/ask|/auto|/full, /help (#<!-- -->114)
- Add approval-gated view_localhost screenshot tool (#<!-- -->113)
- Xhigh effort + reasoning-summary mode + verbosity (#<!-- -->112)
- OpenAI Responses API adapter (GPT-5 / o-series) (#<!-- -->111)

### Fixed
- Repair model-picker spec (stale trigger selector + labels) (#<!-- -->423)
- Pass --publish explicitly on every release-publish build leg (#<!-- -->422)
- Pass --publish never in release-prepare so it needs no GH_TOKEN (#<!-- -->421)
- Correct the Apple logo in the macOS download cards (#<!-- -->419)
- Root icons, Safari header blur, release-fetch timeout (#<!-- -->417)
- Keep scrollbars slim and auto-hiding under macOS "Always" (#<!-- -->416)
- Ignore ast-grep postinstall warning and de-flake real-git tests (#<!-- -->410)
- Terminate run_shell gracefully and let slow installs finish (#<!-- -->407)
- Let model and header lists be edited by hand (#<!-- -->406)
- Set color-scheme so native scrollbars match the theme (#<!-- -->394)
- Import ./syntax statically to drop dead dynamic-import chunk (#<!-- -->386)
- Surface headless run signals: session id, limits, tool failures, cost (#<!-- -->377)
- Correct interrupt, picker, and width handling in the terminal adapter (#<!-- -->376)
- Visual polish: code highlighting, find bar, focus rings, task badge (#<!-- -->375)
- Keyboard-operable tool/chat rows, live status region, aria-pressed (#<!-- -->374)
- Inert empty permission pattern; show forced approval prompts (#<!-- -->373)
- Settings modal: safe rule default, transactional keys, inline errors (#<!-- -->372)
- Model picker, reasoning control, command-palette polish (#<!-- -->370)
- Clearer errors and profile-path robustness (#<!-- -->366)
- Composer input: IME, autosize, attachment feedback, menus (#<!-- -->365)
- Drop view_localhost from the toolset when no capture backend (#<!-- -->364)
- Escape routing, focus retention, send races, queue dispatch (#<!-- -->363)
- Keep provider/MCP header secrets encrypted, off disk and the renderer (#<!-- -->361)
- Close shell allow-rule bypass via substitution parens (#<!-- -->358)
- Close dangling-symlink workspace write escape (#<!-- -->356)
- Honor a picked subdirectory instead of silently re-rooting to the repo root (#<!-- -->353)
- Stop keystroke-echo corruption during streaming, harden input (#<!-- -->334)
- Correct intra-turn read-after-write ordering and abort result-loss in partial parallelism (#<!-- -->333)
- Include apply_patch edits in pinned files-in-play, and cover documents-eviction (#<!-- -->330)
- Rule glob `*` spans `/` for URLs and nested paths (#<!-- -->314)
- Redirect Gradle/Deno/Bun caches to the writable temp dir (#<!-- -->309)
- Redirect the node-gyp devdir to the writable temp dir (#<!-- -->308)
- Redirect the Cargo home to the writable temp dir (#<!-- -->307)
- Redirect Go build + module caches to the writable temp dir (#<!-- -->306)
- Make git worktree dirs writable so git works under the sandbox (#<!-- -->304)
- Tidy the Changes panel (drop status badge, trim button label) (#<!-- -->300)
- Reserve permanent space for the running dot (#<!-- -->291)
- Launch the chosen editor by app name on macOS (#<!-- -->289)
- Restore the revert/redo affordance when a conversation is re-opened (#<!-- -->288)
- Replay pending approvals/questions when re-adopting a run (#<!-- -->286)
- Recover conversations from interrupted tool calls (#<!-- -->285)
- Stop new chats from opening in a deleted worktree's phantom repo (#<!-- -->281)
- E2e boot test polluted the real profile with legal-gate acceptance (#<!-- -->276)
- Render keyboard-shortcut chips in the UI font (#<!-- -->267)
- Strip ChatML/Hermes control tags leaked into text (#<!-- -->254)
- Recover tool calls emitted as text by local models (#<!-- -->251)
- Use adaptive thinking for Claude 4.6+ models (#<!-- -->249)
- Let ⌘-shortcuts work while the terminal is focused (#<!-- -->246)
- Cap imported conversation file size and content (DoS) (#<!-- -->245)
- Bound the markdown parser to stop O(n^2)/ReDoS renderer freeze (#<!-- -->244)
- Permission allow-rule must cover every chained sub-command (#<!-- -->243)
- Confine workspace rules @imports to the workspace (prompt exfiltration) (#<!-- -->242)
- Block IPv4-mapped IPv6 SSRF bypass in web_fetch/view_localhost (#<!-- -->241)
- Realpath-confine file tools against symlink workspace escape (#<!-- -->240)
- Pin the main window against off-origin navigation (will-navigate + CSP) (#<!-- -->239)
- Harden auto-run git against .git/config code execution (#<!-- -->237)
- Don't auto-execute workspace plugins (.houston/plugins), which allowed code execution on repo open (#<!-- -->236)
- Auto-answer ask_user so a headless run can't hang (#<!-- -->235)
- Dim the dragged chat, drop the whole-section highlight (#<!-- -->233)
- Remove footer New Group button; name group when adding chat to a new one (#<!-- -->222)
- Stop pinning mac target arch so CLI flag selects it (#<!-- -->217)
- Resolve POSIX shell instead of hardcoding /bin/bash (#<!-- -->212)
- Harden Windows process-tree kill fallback (#<!-- -->208)
- Make sandbox-confinement signal honest and gate shell approval on it (#<!-- -->191)
- Base the worktree picker on the repo mainline, not a prior chat's worktree (#<!-- -->190)
- ⌘W closes the window when no terminal is open (#<!-- -->188)
- Make the Create-PR hand-off stack-aware (#<!-- -->187)
- Make the confirmation prompt's Cancel truly cancel (#<!-- -->186)
- ⌘W closes active tab when focused; persist sessions across hide/show (#<!-- -->184)
- Polish the inline worktree controls (#<!-- -->169)
- Correct stale Claude per-token pricing (#<!-- -->166)
- Keep project folder name visible when the bar is crowded (#<!-- -->160)
- Prevent concurrent runs on one conversation (log corruption) (#<!-- -->146)
- Render compaction summary as markdown (#<!-- -->136)
- Cap a single shell tool result so it can't swamp the context (#<!-- -->132)
- Compact by token budget; show context size for all providers (#<!-- -->129)
- Kill the whole process tree on run_shell timeout/abort (#<!-- -->127)
- Recover from context-window overflow instead of failing the run (#<!-- -->126)
- Preserve both ends of foreground run_shell output (#<!-- -->109)

### Changed
- Move reveal-in-file-manager gesture out of the agent engine (#<!-- -->355)
- Make view_localhost engine code Electron-free via injected capture backend (#<!-- -->341)
- Inject settings/secrets into the agent engine via agentHost (#<!-- -->339)
- Drop the speculative gpt-6 generation catch-all (#<!-- -->319)
- Drop redundant dims alias (#<!-- -->299)
- Code-split modal overlays out of the initial bundle (#<!-- -->159)
- Load provider SDKs lazily instead of at startup (#<!-- -->158)
- Minify bundles and strip dead weight from the asar (#<!-- -->157)
