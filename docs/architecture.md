# Architecture

Back to the [README](../README.md).

```
src/
├── shared/        types + IPC channel names shared by all processes
│   ├── agent.ts       chat/tool/stream protocol + agent run + conversation types
│   ├── types.ts       settings, providers, approval policy
│   ├── defaults.ts    built-in provider seeds
│   ├── model-facts.ts what Houston infers from a model id (price, context, capabilities)
│   └── commands.ts    the built-in slash-command catalog both clients read
├── main/          Electron main process (Node)
│   ├── providers/     Anthropic / OpenAI (Chat Completions + Responses) / Gemini /
│   │                  OpenAI-compatible / Bedrock / Vertex / Azure OpenAI / Foundry
│   │                  adapters
│   ├── agent/         tool definitions + the tool-calling loop + system prompt
│   │                  (incl. compaction.ts: summarize old turns to fit context;
│   │                   rules.ts: load project AGENTS.md / CLAUDE.md;
│   │                   permissions.ts / approval.ts: rules and the approval gate;
│   │                   untrusted.ts: the fence for outsider-written text;
│   │                   lsp/: the language-server client and `lsp_*` tools;
│   │                   evals/: task-level evals)
│   ├── mcp/           MCP transports (stdio / streamable HTTP / SSE) + the
│   │                  OAuth sign-in client for hosted servers (discovery,
│   │                  dynamic registration, PKCE, refresh)
│   ├── sandbox/       per-OS shell sandbox backends (Seatbelt, bubblewrap,
│   │                  unconfined Windows) + the egress allowlist proxy
│   ├── secrets.ts     OS-keychain-encrypted credential storage (API keys, OAuth
│   │                  token sets, custom header/env secrets)
│   ├── oauth.ts       provider-account OAuth (stub; MCP-server OAuth is real
│   │                  and lives in mcp/oauth.ts)
│   ├── store.ts       settings persistence + migrations
│   ├── conversations.ts  conversation persistence (one JSON per chat, plus an
│   │                  append-only log of recent saves, folded in as it grows)
│   ├── tui.ts / headless.ts  the interactive terminal and one-shot clients
│   └── ipc.ts         all IPC handlers
├── cli/           the standalone CLI entry (no Electron): env/file credentials,
│                  `houston providers`
├── preload/       contextBridge: the typed `window.api` surface
└── renderer/      React UI (transcript, model picker, settings, approvals, docks)
```

The renderer talks to the main process only through the preload bridge. Provider
adapters translate a single internal chat/tool protocol to and from each SDK, so
the agent loop and UI never depend on a specific provider.
