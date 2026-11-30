# Editor integration (ACP)

Back to the [README](../README.md).

Houston speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP), so
any editor that can run ACP agents can use Houston as its agent, with no
Houston-specific extension. The editor starts `houston --acp` and talks JSON-RPC to it
over stdio; the standalone CLI and the desktop binary both take the flag.

Add Houston to your editor's list of ACP agents. Editors name the setting
differently, but each takes a command, its arguments, and optional environment
variables, along these lines:

```json
{
  "agent_servers": {
    "Houston": {
      "command": "houston",
      "args": ["--acp"],
      "env": { "ANTHROPIC_API_KEY": "sk-..." }
    }
  }
}
```

Use the full path to `houston` (or `node` with `houston-cli.cjs` as the first
argument) if the editor doesn't inherit your shell's `PATH`. Credentials resolve as
in the CLI, so keys already set up with `houston providers set-key` work without the
`env` entry.

What maps to what:

- **Sessions** are ordinary Houston conversations in the editor's folder: the editor
  can list, load (replaying the history), resume (without it), close, and delete
  them, and they also appear in the desktop app and in `houston -i --resume <id>`.
  A delete stops the chat's running prompt and background commands first, as in the
  app.
- **Extra folders** (`additionalDirectories`) are readable and writable by that
  session's runs only, and never saved.
- **System prompts** from the editor are appended to Houston's, as with
  `--append-system-prompt`; they can't replace it.
- **Requests** can be withdrawn with `$/cancel_request`; a withdrawn prompt stops as
  if cancelled.
- **Compaction** arrives as `compaction_update` for editors that support it.
- **Modes** are the approval policies: Plan, Ask, Auto-edit, and Full auto. The
  mode you pick is saved on the chat and restored when it is reopened.
- **Config options**: the model and the reasoning effort, saved on the chat.
- **Slash commands**: `/review`, `/init`, `/compact`, `/agent`, the mode commands,
  `/model`, `/reasoning`, `/skills`, `/agents`, `/help`, and the workspace's own
  `.houston/commands`.
- **Session info**: the chat's title, once it has one.
- **Approvals** use the editor's permission prompt (Allow, Always allow, Deny, Always
  deny). "Always allow" saves a permission rule, exactly as in the app. A plan from
  Plan mode is accepted or sent back the same way.
- **Streaming**: replies, reasoning, tool calls (with before/after diffs for edits),
  the todo list as a plan, and context and cost usage. Each prompt's reply also
  carries the turn's token totals (input, output, and cached input).
- **Launch flags** set defaults for a client that never changes them, such as a
  benchmark runner or a CI job: `--approval <policy>` (or `--full-auto`) for the mode
  new sessions start in, `--effort <level>` for their reasoning effort, and
  `--max-turns <n>` for a hard step cap on every prompt. For example,
  `houston --acp --full-auto --effort high --max-turns 1000`.
- **Questions and MCP input requests** show as forms when the editor supports them;
  otherwise they resolve the way headless mode does, so a run never waits forever.
- **MCP servers** the editor passes for a session are added for that session only.

File reads, writes, and commands still go through Houston's own tools, so the
sandbox, workspace containment, and your permission rules behave exactly as in the
other clients. Stdout carries protocol messages only; diagnostics go to stderr.
