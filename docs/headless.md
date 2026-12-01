# Headless / scripting

Back to the [README](../README.md).

Run a single prompt without opening the window: useful for scripts, pipelines,
CI, and benchmark harnesses. Pass `-p`/`--prompt` to the app binary:

```bash
# read-only by default (plan mode): analysis / Q&A, no edits or commands
/Applications/Houston.app/Contents/MacOS/Houston -p "Summarize the architecture" --cwd ~/code/myproj

# let it edit files and run commands (still sandboxed to the project)
Houston -p "Add a unit test for utils/date.ts and run the suite" --cwd . --full-auto

# gate shell commands but approve them when the run asks (instead of denying)
Houston -p "Fix the lint errors" --approval auto-edit --on-approval allow

# same, and let those shell commands reach the network (e.g. to install deps)
Houston -p "Add zod and use it in api.ts" --approval auto-edit --on-approval allow --allow-shell-network

# CI guard: exit non-zero if the run needs anything the policy doesn't auto-approve
Houston -p "Summarize open TODOs" --on-approval fail

# machine-readable: one JSON object per agent event, then a result summary
Houston -p "List the TODOs" --json

# harness / CI: prompt on stdin, per-run budgets, and a check the agent must pass
cat task.md | Houston -p - --full-auto --json --effort high --max-turns 60 --max-cost 5 --verify "npm test"

# CI review: read-only tools plus git, an extra instruction, and a typed answer
Houston -p "Review this branch" --json --allowed-tools 'read_file,glob,search_files,run_shell(git *)' \
  --append-system-prompt @.github/review-rules.md --output-schema review.schema.json

# drive several turns from another program, one JSON line per prompt
printf '%s\n' '{"type":"user","content":"Find the flaky test"}' '{"type":"user","content":"Now fix it"}' \
  | Houston --input-format stream-json --json --full-auto

# continue the last session in this folder, then take over interactively
Houston -p "Now add tests for it" --continue
Houston -i   # /resume picks up the same conversation
```

Flags: `-C, --cwd <dir>` (project folder, default the current directory),
`--provider <id>` / `--model <id>` (default: your default model), `--approval
<plan|ask|auto-edit|full-auto>` (default `plan`), `--on-approval
<allow|deny|fail>` (below), `--allow-shell-network` and `--allow-unconfined-shell` (below), `--json`,
`--continue` (resume the most recent session in the folder), `--resume <id>`
(resume a specific one).
Assistant text streams to stdout, tool activity (plus a one-line token/cost
total, failed tools, and an early-stop notice if the run hits a step/output
limit) to stderr, and the exit code says how the run ended (below). It
reuses your saved settings and stored API keys. Each run is saved as a
conversation (shared with the app and the interactive `-i` session), so you can
script a prompt and then take over where it left off. The run prints its session
id (`· session <id>` on stderr, or in `--json` on the init line and a
`{"type":"session","conversationId":…}` line right after it) so a script can capture it and `--resume <id>` that exact
session later.

**Automation flags.** For CI and other programs driving Houston:

- `--allowed-tools <list>` / `--disallowed-tools <list>`: restrict the tools this run
  can use. A list is comma-separated; each entry is a tool name (`read_file`), a name
  ending in `*` (`mcp__github__*`), or a name with a permission-rule pattern
  (`run_shell(git *)`, `write_file(src/**)`), matched like a permission rule. The
  model is offered only the tools in scope, and a call outside the scope is refused
  under every policy, `full-auto` included. When both lists cover a call, it is
  refused. The scope only narrows: a call inside it still needs whatever approval
  the policy and your rules require. An unknown built-in tool name exits 2, so a
  typo can't leave a tool unrestricted.
- `--append-system-prompt <text|@file>`: add instructions to the system prompt for
  this run, in their own clearly marked section. Repeat it to add more.
- `--output-schema <file|json>`: a JSON Schema the final answer must match. The
  agent is told to end with only that JSON; Houston checks it, and if it doesn't
  match, gives the agent one more round to correct it. With `--json`, the parsed
  value is the result line's `structured_output`; if it still doesn't match, the
  run exits 4 and the result line lists `schemaErrors`. Schemas use draft 2020-12
  keywords; one that uses a keyword Houston can't check (such as
  `unevaluatedProperties` or a remote `$ref`) exits 2 instead of being half-applied.
- `--mcp-config <file>`: add MCP servers for this run only. The file has the same
  shape as the `mcpServers` list in `.houston/settings.json`, holds at most 10
  servers, and their tools are named `mcp__run-<id>__<tool>`. The servers are
  never saved to your settings.
- `--input-format stream-json`: read prompts from stdin, one
  `{"type":"user","content":"..."}` line per turn. Each line starts a turn once
  the previous one has finished, and end of input ends the session. It needs
  `--json`, and replaces `-p`. Each turn ends with its own result line; the exit
  code is that of the first turn that didn't succeed (0 if all did), and a line
  that isn't valid input ends the session with exit 2.

Relative paths in these flags are read from the directory you run Houston in.

**Prompt from stdin.** `-p -` reads the prompt from stdin, and so does a `-p` with
no value when input is piped in (`cat task.md | Houston -p --json`), which keeps a
long task description out of the command line. An empty stdin is a usage error.

**Per-run settings.** These override your saved settings for this run only and
are never written back:

- `--effort <off|low|medium|high|xhigh>`: the model's reasoning effort.
- `--max-turns <n>`: the most model steps the run may take. It is a hard cap: the
  run never auto-extends past it, and hitting it exits 3.
- `--max-cost <usd>`: a hard cost limit. The agent is told to wrap up at 80% of it,
  and once the run's estimated cost reaches it, the agent gets one last step without
  tools to summarize and the run stops with exit 3 (`limitReason` `max-cost`). The
  step that crosses the limit still finishes, so a run can end slightly above it. A
  model with no known price can't be held to it: Houston warns once, and the result
  line sets `costUnknown`.
- `--verify <command>`: when the agent stops after editing files, run this command
  (sandboxed like the agent's own shell). If it fails, its output goes back to the
  agent for a bounded fix-up pass. It needs a policy that can edit, such as
  `--full-auto`; under the default read-only policy it never runs.

A value a flag can't take (`--max-turns 0`, `--effort max`, an empty `--verify`)
exits 2 before anything runs, rather than running without the budget you meant.

**Session flags (also interactive).** `--effort`, `--allowed-tools`,
`--disallowed-tools`, `--append-system-prompt`, and `--mcp-config` work the same in
an interactive `-i` session, for the whole session (`--effort` is where the chat
starts; `/reasoning` still changes it). Three more work in both modes:

- `--add-dir <dir>`: another folder the agent may read and edit this session, on top
  of the project folder and Settings' additional folders. Repeat it for more; each
  must exist. Interactively, `/add-dir <dir>` adds one later.
- `-n, --name <title>`: the chat's title, set at the start.
- `-w, --worktree [name]`: start in a fresh git worktree on a new branch from the
  current HEAD (`<repo>/.houston/worktrees/<name>`, a generated name by default). An
  interactive session removes it on exit when it holds no changes or commits, and
  otherwise asks whether to keep it; a `-p` run keeps it, prints its path to stderr,
  and adds `"worktree"` to the `--json` init line.

**`--json` output.** The first line describes the run, so a harness can check its
setup and the contract version before reading anything else:

```json
{"type":"system","subtype":"init","schemaVersion":1,"houstonVersion":"0.9.0","cwd":"/home/ci/repo","providerId":"anthropic","model":"claude-sonnet-5","approvalPolicy":"plan","onApproval":"deny","inputFormat":"text","conversationId":"…","tools":["read_file","glob","search_files","run_shell"],"allowedTools":["read_file","glob","search_files","run_shell(git *)"],"outputSchema":true}
```

A `{"type":"session","conversationId":…}` line follows when the run is saved,
then one JSON line per agent event, then a summary a harness can read without
folding the stream itself:

```json
{"type":"result","schemaVersion":1,"status":"success","stopReason":"end_turn","turns":7,"costUsd":0.0412,"inputTokens":51234,"outputTokens":2210,"durationMs":48120,"finalText":"Fixed the off-by-one in utils/date.ts and the suite passes."}
```

Every line is described by the JSON Schema in
[docs/schemas/headless-events.schema.json](schemas/headless-events.schema.json).
`schemaVersion` changes only when a field is removed, renamed, or changes meaning;
new optional fields and new event types can appear in the same version, so ignore
what you don't recognize.

`status` is `success`, `limit`, `stalled`, `approval_denied`, `error`,
`schema_invalid` (the answer never matched `--output-schema`), `input_error` (a
bad `--input-format stream-json` line), `verify_failed` (the last `--verify`
check still failed), or `aborted` (a signal stopped the run before it finished).
`limitReason` (`max-steps`, `max-output`, or `stalled`) is present when the loop
stopped short. `turns` counts the agent's model steps (the unit `--max-turns`
caps); `costUsd` and the token totals include subagent and review rounds.
`finalText` is the agent's closing answer: the text it wrote after its last tool
call. `receipt`, present when the run ran checks or changed files, is Houston's own
record of what actually ran (see [Turn receipts](features.md#features)). A run that fails before it starts (no model configured) still ends with a
result line, with `error` saying why; a usage error (exit 2) prints only to stderr.
With `--output-schema`, the result line also carries `structured_output` (the
matching value) or `schemaErrors` (why it didn't match).

**Exit codes.**

| Code | Meaning | `status` |
| --- | --- | --- |
| 0 | The agent finished on its own. | `success` |
| 1 | The run failed: an error or an aborted run, a stalled agent, or a call refused under `--on-approval fail`. | `error`, `stalled`, `approval_denied` |
| 2 | Usage error: a bad flag value, an unreadable flag file, or an empty prompt on stdin (nothing ran); or a bad `--input-format stream-json` line. | (no result line), `input_error` |
| 3 | The run hit a budget before finishing: its step cap (`--max-turns`, or your saved limit), its cost limit (`--max-cost`, or your saved limit), or the model's output limit. | `limit` |
| 4 | The final answer still didn't match `--output-schema` after one corrective round. | `schema_invalid` |
| 5 | The agent finished, but the last `--verify` check it ran still failed once its fix-up passes ran out. | `verify_failed` |
| 129, 130, 143 | Stopped by SIGHUP, SIGINT (Ctrl-C), or SIGTERM: the run is cancelled, its commands are stopped, and the chat is saved. A second signal exits at once. | `aborted` |

When several apply, a failure wins over a budget stop, and both win over a failed
check. Only the last `--verify` check counts: a failure the agent then fixed is a
success. In `--json` mode each check is a `verification` event.

**Nobody to ask.** A headless run doesn't offer the agent `ask_user`. Its system
prompt says no user is available, so it makes judgment calls itself and states
the assumptions that matter in its final answer instead of spending a step on a
question.

**Approval prompts with no human.** Interactively, some tool calls pause for
your approval: whatever the chosen `--approval` policy gates (shell commands
under `auto-edit`, writes and shell under `ask`), plus the calls every policy
asks about (first network or MCP use, shell that escapes the project or runs
unsandboxed). A headless run has nobody to ask, so `--on-approval` decides:
`deny` refuses the call (the agent is told and works within what the policy
auto-approves), `allow` approves it, and `fail` refuses it and exits non-zero so
a script can tell the run needed more than it was granted. The default is
`deny`, except under `full-auto` (which already opts into everything) where it
is `allow`; an unrecognized value is treated as `deny`.

**No sandbox on this host.** Where the OS sandbox can't confine shell commands
(Windows; Linux without a working bubblewrap, which includes a stock Ubuntu 24.04
or later and Docker containers, see
[Sandboxing: Linux](sandboxing.md#linux-bubblewrap-and-apparmors-user-namespace-restriction)),
every shell command is a gated call, and a headless run **refuses it, even under
`full-auto`**, unless you also pass `--allow-unconfined-shell`. With that flag and
`--on-approval allow` (the `full-auto` default), each one runs **unconfined, with your
full user access**: use it only where something else contains the run (a throwaway
VM or container). Either way the run says which on stderr before it starts, in text
and `--json` mode alike, with the cause and fix when Houston knows them. The `--json`
init line carries `"sandbox":{"backend":"unsandboxed","enforced":false,"reason":{…}}`
(and `"allowUnconfinedShell":true` with the flag), so a harness can check before
reading on. Run `houston doctor` to check a machine before scheduling runs on it.

**Shell network.** Shell commands run in a sandbox that can read your whole
filesystem, so their network is bounded. Under `full-auto` they reach the network from
the start, but only through the per-domain egress allowlist. Under `ask` and
`auto-edit` (and in the "All domains" egress mode, which has no allowlist) they start
offline until the run is granted network.
Interactively that grant is **Allow network for this chat** on the card Houston
shows once a command fails for lack of network (commands that need
no network never ask; Houston doesn't re-run the failed command itself). Approving a
shell command, even for the whole chat, never grants it. `--on-approval allow`
approves each command the way "Allow once" does, so under `ask` or `auto-edit` those
commands still run offline. Pass `--allow-shell-network` to grant shell network for the run under
any policy; granted traffic still goes through the egress allowlist. Under
`full-auto` in the "All domains" mode, `--on-approval allow` (its default) also
answers that card with yes when a command fails without network.
