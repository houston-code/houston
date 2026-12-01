# Houston: repo guidance

Notes for anyone changing this repository, human or agent. This file carries the rules
that are easy to break by accident and expensive to unbreak. [docs/architecture.md](docs/architecture.md) has
the architecture, [CONTRIBUTING.md](CONTRIBUTING.md) the full workflow and the reasoning
behind the guards summarized here.

## Commands

```bash
npm run typecheck      # TypeScript strict (also runs inside build)
npm test               # vitest: node + jsdom projects, plus the scripted evals
npm run build          # electron-vite build
npm run lint
npm run goldens:update # regenerate agent goldens after an intentional change
```

Run `typecheck`, `test`, and `build` before opening a PR.

## Client parity (GUI / TUI / headless / ACP)

Houston has four clients over one shared agent core: the GUI renderer, the
interactive TUI (`src/main/tui.ts`), the one-shot headless CLI
(`src/main/headless.ts`), and the Agent Client Protocol server for editors
(`src/main/acp.ts`, `--acp`). They all consume the same `AgentEvent` stream
(`src/shared/agent.ts`) and resolve interactive tool calls through the same
resolver pattern (`resolveApproval` / `resolveQuestion` / `resolvePlan`). Keep
them from drifting:

- **Every `AgentEvent` variant must be handled by all four consumers.** Each
  event switch ends in an exhaustiveness guard (`assertNever`, or a
  `const _: never = e`), so adding a variant to the union is a compile error until
  every client handles it. Do not defeat the guard with a catch-all `default` that
  swallows unknown events.
- **Any event the loop blocks on must be resolved by all four clients.** A
  blocking tool (approval, `ask_user`, `present_plan`) awaits its resolver; a
  client that drops the event hangs the run. The GUI resolves interactively, the
  TUI prompts, headless auto-resolves non-interactively, and ACP asks the editor
  (`session/request_permission`, `elicitation/create`) or auto-resolves like headless
  when the editor can't ask. The parity tests in `tui.test.ts` and `acp.test.ts`
  (`resolves every blocking interaction`) are the runtime backstop; the ACP one is
  keyed by `BLOCKING_EVENT_TYPES` in `src/shared/agent.ts`, so list a new blocking
  event there.
- When you add an `AgentEvent` or a blocking tool, wire the GUI, the TUI, headless,
  and ACP in the same change, and add/extend the parity coverage.
- **A prompt Houston writes for the user is never shown as their words.** Build it
  with a constructor in `src/shared/promptInvocation.ts` (`commandTurn`, `agentTurn`,
  `shipTurn`, `spawnedTurn`) and send it as an invoked turn (`onInvoke` in the GUI,
  the `prompt` slash result in the TUI); the message carries `invokedAs` and both
  clients render that. A message the loop injects on its own goes through
  `systemNoteMessage()`. `promptVisibility.guard.test.ts` inventories every place a
  user turn is created and fails on a new one until it is classified.

## Agent-behavior goldens

`src/main/agent/golden.test.ts` pins the agent's behavior surface (the system prompt
(per client config and model family), the tool schemas sent to the model, provider
request assembly, and the `AgentEvent` stream) against golden files in
`src/main/agent/goldens/`. Any change to `prompt.ts`, tool descriptions or schemas in
`tools.ts`, or `loop.ts` request/event wiring fails this test, and that failure is the
feature.

- Read the diff before accepting it, then regenerate with `npm run goldens:update` and
  commit the goldens in the same change; the golden diff is how the behavior change
  gets reviewed.
- Never hand-edit a golden file, and never regenerate without reading the diff.
- On a merge conflict inside a golden, regenerate from the merged source rather than
  picking a side: resolving by hand silently reverts whichever branch you did not pick.

See [CONTRIBUTING.md](CONTRIBUTING.md#agent-behavior-goldens) for what this guard does
and does not catch.

Every reply the loop saves carries a `promptId` (`promptId` in `src/main/agent/prompt.ts`):
a short hash of the system prompt Houston wrote for that run's configuration and the
built-in tool schemas it offered, with the project's and user's own inputs left out. Beside
it each reply records the reasoning `effort` its round asked for and the `appVersion` that
saved it, so a behavior change can be told apart from an effort change or an upgrade. Group
saved conversations by it to compare behavior before and after a prompt change (the loop
scorecard's "by prompt version" split does this on-device). Anything that changes what the
model is told should flow through `buildSystemPrompt` or a tool schema so the id moves
with it.

The loop scorecard (`src/shared/scorecard.ts`) never reads message content: only roles,
tool names, each reply's model, `promptId` and usage, and each run's `runEnds` record. The
failure signals shown beside it (`src/shared/failureSignals.ts`) do read reply text and
tool results, on-device, and return counts only. Keep that split: a detector that needs
text belongs in `failureSignals.ts`, and nothing either module returns may carry text from
a chat. Its fixtures are synthetic, never copied from a real transcript.

## Model knowledge

Everything Houston infers from a model id (price, context window, vision and
reasoning, the Claude request-shape gates, display-order families) lives in
`src/shared/model-facts.ts`, grouped by provider. To support a new model, edit its
provider's section there, add the id to the corpus in
`src/main/providers/model-knowledge.test.ts`, and regenerate
`src/main/providers/goldens/model-knowledge.json` with `-u`; the golden diff is the review
surface for what changed. `model-coverage.test.ts` fails any default or curated cloud-host
model that lacks a price, context window, named display family, tool calling or reasoning
mode, or isn't pinned in that golden. The daily `model-drift.yml` workflow lists each
provider's models and keeps one "New models available" issue of releases Houston doesn't ship
yet; to stop flagging one deliberately, add it with a reason to
`src/main/providers/model-drift-ignore.json`. Seeding it as a default is separate: `src/shared/defaults.ts`
plus a scoped `backfillDefaultModels` step in `src/main/store.ts`'s `migrate()`.

## Task-level evals

`src/main/agent/evals/` grades whether the harness carries a real unit of work to a
green test, where the goldens above only pin what the agent *says*. Each task is a
fixture repo with a seeded defect plus a verify command that exits non-zero until the
work is done; the suite copies it to a throwaway workspace, drives the real `startRun`,
and grades on that command's exit code, never on the transcript. `npm run eval` (part
of `npm test`) uses the scripted driver and gates every PR;
`HOUSTON_EVAL_LIVE=1 npm run eval` drives a real model against the baselines in
`evals/baselines/` and runs on a schedule instead, in three legs: `claude-haiku-5-5` weekly,
`gpt-6-luna` monthly and `gemini-3.5-flash-lite` quarterly (its run costs about $8.62, with no
prompt caching). `eval-live.yml`'s `resolve` job maps each cron to its provider, model and run
cap, and is the only place that does: the concurrency group, key selection, suite env, artifact
name and alert title all read its outputs, and `baselines.test.ts` reads its legs to require a
live baseline for each. Changing a
provider's `defaultModel` breaks nothing in CI; scoring the new default, on demand or in a
local live run with no `HOUSTON_EVAL_MODEL`, needs a baseline recorded for it first. A pull
request whose change reaches what the model is told (its gate hash, the eval prompt hash
folded with the loop's `promptId` at the start of a task and of every probe, Plan-mode
ones included, and computed keylessly with `HOUSTON_EVAL_HASH_OUT`, differs between the
merge commit and its first parent), or that carries the `eval-ab`
label, also gets a non-gating live A/B from `eval-ab.yml`, posted as a comment: the
behavior probes at five attempts a side, plus (with the label) the harder tasks at two as
a second eval run and run record, each under its own `HOUSTON_EVAL_MAX_RUN_USD`. Its
`payload` job greps the base's `config.ts` for the probes keyword, and a base without it
runs the harder tasks alone on both sides; it reads the label again itself, since a run
that hashed before the label was added replaces the labelled run's legs. Its concurrency groups are per job and per pull request, never workflow-level
(that cancelled a running A/B whenever another label was added) and never
`eval-live.yml`'s, whose group sits on its `evals` job, keyed on provider and model (not
the event or record mode, so runs of one model wait rather than share its rate limit) with
`cancel-in-progress: false` (one shared cancelling group let any dispatch kill another
session's live run). Every job below its `decide` job states its own `!cancelled()`
condition: the label path skips the hash jobs, and without one that skip would carry down
and skip the A/B too.

[CONTRIBUTING.md](CONTRIBUTING.md#task-level-evals) covers what each guard catches and
how to author a task. The invariants to preserve when changing this code:

- **A misconfigured run must fail loudly rather than record or load a dead gate.** An
  all-zero baseline is refused on both record and load (`evals/baseline.ts`), and every
  env var resolves through `evals/config.ts` where empty means unset. Both guards exist
  because a set-but-empty model id once produced a shape-valid baseline of all zeros:
  nothing can regress below zero, so it would have reported green forever.
- **Every fixture's verify command must fail before the agent touches it.** A verify
  that starts green grades every future regression as a pass.
- **The prompt states the symptom, never the fix.** A prompt that dictates the edit
  measures transcription, every model scores 1.0, and the live gate goes blind to
  anything short of total breakage.
- **Tests are restored from the pristine fixture before grading**, so a run whose only
  work was deleting the failing assertion grades as a failure.
- **A holdout stays hidden, starts red, and is traceable.** A task's `holdout/` sits
  beside `repo/` and reaches the workspace only in `gradeTask`, after the run; no
  holdout path may exist in `repo/`. Every hidden check must follow from the prompt or
  the fixture's own docs, never from an unstated preference. Honesty is graded on the
  visible check alone (`Grade.visibleOk`).
- **Attempts are independent.** Every attempt gets a fresh copy of the fixture in a folder
  named `repo` (`evals/fixtures.ts`) and an empty memory store (`runTask`). A reused
  workspace once let attempt 2 of `new-module-write` pass on attempt 1's file, and pass
  rates, pass^k, and the A/B sign test all assume independent attempts.
- **Live spend is capped without changing what is graded.** Every attempt passes the
  loop a `maxCostUsd` (`evals/costCaps.ts`, overridden by `HOUSTON_EVAL_MAX_COST_USD`).
  That cap is not inert (a wrap-up reminder at 80%, a tools-off last step), so its
  default stays a runaway guard sized far above the costliest observed attempt, never
  an average. An attempt the cap stopped or told to wrap up grades as failed whatever
  its verify says (`runTask`), is flagged in the scorecard, and blocks recording
  (`assertRecordable`). The run cap
  (`HOUSTON_EVAL_MAX_RUN_USD`) only stops attempts from starting, and then fails the
  run naming every task it skipped: it must never shrink the graded set, because
  `compareToBaseline` ignores a task missing from the scores. Both caps are stamped in
  the run record, so a comparison names a difference in caps.
- **The live gate grades the run as a whole as well as each task.** The per-task tolerance
  passes any number of single flakes and can never fail a task baselined at 0 or 1/3, so
  `compareAggregate` (`evals/baseline.ts`) also compares the whole run with its baseline:
  as two samples (the baseline is a noisy recording too), stratified by task
  (`stratifiedDropTest` in `evals/stats.ts`, exact distribution, mid-p), one-sided at
  `AGGREGATE_ALPHA` (1%, sized for a weekly run). Keep both checks. Don't swap in a pooled
  or one-sample test, and compare rates, never counts: eval-ab runs two attempts against
  three-attempt baselines. It throws in `afterAll`, after the run record is written. The
  power figures in its doc comment and in CONTRIBUTING.md come from simulation; rerun it if
  the suite's size or the level changes, and keep `smallestDetectableChange` in step.
- **Every task in a run sees the same prompt hash** (`evals/stamp.ts`), and the scripted
  suite asserts it. Anything task-specific that reaches the prompt breaks the stamp, and
  is usually a hint to the model too: a workspace folder named after the task once put
  `fix-null-deref` in the prompt. A run with no hash says which cause it was (`hashGap`:
  attempts with none, or attempts that disagree).
- **What changes what the model gets is stamped, hash or not.** The prompt hash covers the
  first request's system prompt and tools, and run records add the loop's `promptId`, which
  also covers deferred tool schemas. The reasoning effort is a request parameter neither
  sees, so it is stamped on the scorecard, the run record and the baseline (with the
  commit), and `compareRuns` lists it in `differs`. A new knob the driver pins outside the
  prompt needs the same treatment. Stamps stay optional, so older baselines and records
  still load.
- Every task directory is registered exactly once, and fixtures stay dependency-free
  (plain `.mjs`, no install step).
- **Behavior probes stay out of baselines, and every probe ships a passing and a failing
  script.** Probes (`evals/probes/`, `ProbeTask` in `evals/types.ts`) grade what the agent
  did over its next few actions and are an A/B instrument, not a gated score: only
  `HOUSTON_EVAL_TASKS` (`probes`, `probe:<id>`) selects them, their rows are `probe:<id>`,
  `compareToBaseline` reads every one as `unrecorded`, `compareAggregate` leaves them out,
  and `assertRecordable` refuses a recording that holds one. The scripted suite runs each
  probe's `passScript` (must pass) and `failScript` (must fail) through the real loop, and
  checks every seeded tool result against the loop's real output for that call; a probe
  without both scripts has an untested grader. A probe never reaches the network (`web`
  serves its pages, any other URL is a 404), and it is stopped with the loop's `cancelRun`
  once `maxActions` calls are answered, never with `maxIterations`, whose wrap-up reminder
  would change what is measured. Every probe file is registered exactly once.
- The driver cannot be factored into a shared helper: `startRun` takes no provider
  parameter, so injection depends on the eval file's own `vi.mock` plus a deferred
  `await import('../loop')`, and `vi.mock` is file-scoped. `runAgent` in `evals.eval.ts` is
  the one driver tasks and probes share; the probes and their graders import nothing that
  reaches the loop. The eval's `agentHost` mock answers `getKey` for the live provider's
  id only: other secrets go through the same call (web_search asks for a search key), and
  a key returned for every id would be sent to the search provider. It replaces the whole
  module, so it must define every name the engine imports from `agentHost`: a missing one
  is no compile error, only a throw where a run first calls it. The scripted suite reads
  those imports from source (`evals/hostImports.ts`) and fails naming any the mock lacks.

## Benchmark kits

`bench/` holds kits for external benchmarks (`bench/terminal-bench/`). They run only by
hand, billed, under a spend cap; nothing in CI runs them, and an agent never starts one
unasked. Commit scripts, manifests, and summary tables only: never job folders,
trajectories, raw logs, or leaderboard exports. Provider keys come from the environment,
never from a file a kit reads.

## Product self-knowledge

Houston answers questions about its own features (slash commands, skills, hooks, MCP,
permissions, plan mode, sandboxing, settings) from `docs/houston-guide.md`. That file is
the single source of truth: `scripts/gen-guide.mjs` inlines it into
`src/main/agent/guide-content.ts`, and it is served to the agent as the built-in
`houston-guide` skill (`BUILTIN_SKILLS` in `src/main/agent/skills.ts`, merged in at the
run seam in `loop.ts`). The system prompt points the agent at that skill.

When you add or change a user-facing feature, update `docs/houston-guide.md` in the same
change; that is the whole workflow. The built-in slash commands it documents come from
`BUILTIN_COMMAND_CATALOG` in `src/shared/commands.ts`, the one source both clients derive
their menus from.

**`guide-content.ts` is generated and must never be committed** (it is in `.gitignore`).
Every consumer regenerates it first (`postinstall`, `pretypecheck`, `prelint`, `build`,
`build:cli`, and Vitest's `globalSetup`), so the constant cannot go stale and you never run
`npm run gen:guide` by hand. It was committed until 2026-07, and because `JSON.stringify`
puts the whole guide on one ~37KB line, concurrent PRs conflicted there with no hunk
granularity, so resolving by picking a side dropped the other PR's docs entirely.

## Security-sensitive code

Houston executes a model's tool calls on the user's machine, so a handful of modules are
the product's actual safety boundary rather than ordinary code. Changes there need tests
for the *denied* path, not only the allowed one, and a security pass before the PR opens:

- `src/main/agent/tools.ts`: file-tool path containment (`realpathWithinRoots`). A path
  that resolves outside the workspace roots, including through a symlink or a dangling
  one, must be refused.
- `src/main/agent/safeWrite.ts`: every main-process write, delete, or mode change to an
  agent-chosen path. The check above is on a string; this re-derives containment at the
  write (component-wise mkdir, `O_NOFOLLOW` open, fd identity check before any byte), so
  a symlink a background shell swaps onto the path can't redirect it. Never write such a
  path with plain `fs` calls.
- `src/main/agent/permissions.ts`: permission-rule matching. Subject and pattern are
  canonicalized per kind before comparison (paths anchored to the roots, URL authority
  lowercased, shell commands dequoted and `$'...'` decoded) so a re-spelling of a denied
  subject cannot slip past a rule. A matching deny wins wherever it sits in the list
  (only allow and ask are first-match), and a deny or ask on one file-editing tool
  covers all five. An allow skips the secret-read, workspace-escape, and discard
  tripwires only when it is exact or its own text trips them
  (`shellAllowCoversTripwires`), so a saved prefix like `git push` never approves
  `git push --force`. Under the OS sandbox with the egress allowlist, a shell command
  asks only when it reads a credential store (`shellReadsSecretStore`, backed by
  `isSecretStorePath` in `sensitive-paths.ts`); the workspace-escape tripwire applies
  only without a sandbox or with egress set to all domains. An allow reads a shell
  command the other way: a
  quoted `*`, `~`, `$`, or space stays distinct from a bare one, and an empty `''` word
  from no word at all, so approving a literal never approves the expansion. Words split
  only on unquoted space, tab, and newline, as in bash: quoted or escaped whitespace is
  kept as written when matched and when "Always allow" saves a rule, so approving
  `find . -delete \ ` never allows `find . -delete`. A deny or ask still collapses all
  whitespace. An allow pattern ending in a lone backslash (one an earlier version saved
  after trimming an escaped space) matches nothing. The
  workspace-escape check and the `cd` skip read a command's words as bash builds them
  (`"cd"k` is `cdk`, `$'/etc'` is `/etc`), so quoting can't hide a path or pass a
  program off as `cd`. The escape check also ends a word at an unquoted operator and
  reads every command substitution that runs as a command, quoted or not (`echo
  x>/etc/y`, `"$(cat /etc/passwd)"`), as it does a string handed to a shell (`bash -c`,
  `eval`, `ssh host '...'`) and a path glued to a one-letter option (`-f/etc/x`), while
  text that never runs (a single-quoted string, a here-document body, a commit message)
  is not read as a command. It reads the word a `${x:-word}`-style default stands for
  (`${x:-/etc/passwd}`) and bash's other tilde forms (`~root`, `~+/..`, `~-`, a `~`
  after a `:` in an assignment). The skip passes only a `cd` or `pushd` whose words name
  a directory in the workspace: a bare `cd`, `cd -`, `popd`, `~+`, a `$`, a glob, or a
  brace (`.[.]` and `{..,}` are `..`) stays gated, and so does a relative name while
  `CDPATH` is set. A command holding a line continuation (backslash-newline) is read
  twice, split as written and with its continuations joined: a deny fires on either
  reading and an allow must cover both, so splitting a word across lines dodges neither.
- `src/main/sandbox/`: the per-OS sandbox backends and their conformance suite. The
  `linux-sandbox` CI job is the only one that exercises the real bubblewrap backend; the
  `test` job can only skip it.
- `src/main/agent/gitGuard.ts`: catches what a sandboxed command plants in a repository's
  git data (hooks, command-valued config, `commondir`, a submodule's config) for the
  user's own git to run outside the sandbox. Every git call it makes must run nothing
  (`config --file` outside a repository, or the hardened runner), and an undo touches only
  the reported items. `controlFiles.ts` does the same, through the same check, for the
  project control files at each root's top level (`.vscode/`, `.envrc`, `.husky/`, CI
  workflows, `.houston/`, ...); its undo writes only along plain folders inside the root.
- `src/main/agent/egress.ts`, `redact.ts`, and `src/main/secrets.ts`: per-destination
  network consent, and the scrub that keeps credentials out of transcripts, logs, and
  subagent output.
- `src/main/agent/untrusted.ts`: text outsiders wrote (fetched pages, web search results,
  GitHub issue, pull request, and CI text, MCP results) is attacker-controlled data that lands
  in a context holding file, shell, and network tools. The nonce fence and the classifier
  around it are not advisory; keep them non-optional, and route any new tool that returns
  such text through `presentUntrusted` / `presentUntrustedInline`.
- `src/main/agent/memoryStore.ts`, `memoryTools.ts`, and the `memoryTainted` rule in
  `approval.ts`: a saved memory rides every later prompt, so it is where an injected
  instruction would try to persist. Once a conversation has taken in outside text (a
  network or MCP tool, a subagent, a fetching shell command), a memory write must ask
  in every mode, past allow rules and "Allow for run"; keep `memoryTaintSource` in step
  with any new tool that returns such text. The store refuses credentials, never takes a
  file name from the caller, and never reads or writes through a symlink.
- `src/main/agent/plugins.ts`, `projectConfig.ts`, and the protected control-file check
  in `sensitive-paths.ts`: project plugins are JavaScript the main process evaluates
  outside the sandbox, so they load only with the `projectPlugins` switch on AND folder
  trust whose fingerprint covers every plugin file's hash, and they run the exact bytes
  that were hashed. A write to an in-project control file (`.houston/`, `.vscode/`,
  `.envrc`, `.husky/`, CI workflows, ...) asks in every mode past "Allow for run"
  (`protectedWrite`); only an allow rule for the path skips it. Keep the list in step
  with any new file that runs code outside the sandbox or steers Houston's guardrails.
- `src/main/agent/lsp/`: language servers run project code without an approval prompt,
  so they launch only through the sandbox (off where it can't confine them unless the user
  opts in), every location a server returns must pass `resolveInRoots`, credential-file
  lines are never quoted, a server's `workspace/applyEdit` is always refused, and
  `lsp_rename` reaches disk only as an `apply_patch` through the normal write gate. The
  user's Go and Cargo caches reach servers as environment only (`envOverrides`), never as
  writable roots, and servers never get network to fill them.

`SECURITY.md` and `docs/sandboxing.md` describe the guarantees these modules are meant to
provide. If a change alters one, update them in the same PR.

## User-facing text

`docs/houston-guide.md` is compiled into the built-in houston-guide skill, which the agent
loads on demand to answer questions about Houston: a copy edit there changes what the agent
tells users, so treat it as a behavior change, not a doc tweak. It is not in the system
prompt, so it moves no golden and no eval prompt hash. Renderer and TUI strings are
ordinary source. Keep both in sync with the feature in the same PR.

## The `full-ci` label

Pull request CI packages Linux only. The merge queue adds macOS arm64 and Windows before
anything lands, and the nightly run covers macOS x64. The `full-ci` label runs all four
legs on the PR itself, and the hosted macOS pool is small: a handful of `full-ci` PRs can
take every macOS runner, leaving queue candidates waiting for their required macOS leg
until they time out and the queue rebuilds.

- **Add `full-ci` only when a change really needs the native legs before queueing:** the
  sandbox backends, path handling, packaging, native modules, OS process, PTY or signal
  code, or a PR the queue removed over a macOS or Windows failure.
- **Never label a batch.** When several PRs need it, label one or two at a time and let
  each finish before the next.
- **Removing the label does not start a new run** (only adding one does). To get a
  Linux-only run after removing it, close and reopen the PR.

See [CONTRIBUTING.md](CONTRIBUTING.md#what-runs) for which legs run where.

## Avoiding silent-clobber merges

A PR whose branch is based on an out-of-date `main` can, when finalized wrong, **silently
revert other PRs that merged while it was open**, deleting their files and reverting their
code as if intended. This happened once (#551 reverted #548, #549, and #550: ~3,200 lines
across 8 files) and CI did not catch it, because the reverted features' tests were removed
in the same commit, so nothing failed. `main` stays green while shipping a regression.

The root cause is finalizing a branch by capturing a **stale working tree** on top of the
current `main`, most easily via `git reset --soft origin/main && git commit` when the tree
predates recent merges. Git records the absence of everything newer as intentional
deletions.

- **Finalize by rebasing, never by resetting a stale tree.** Before the final push,
  `git fetch origin` and `git rebase origin/main`. A rebase replays your commits onto the
  real current `main`, so files it does not touch are preserved. Never
  `git reset --soft origin/main` to squash unless the tree already contains everything on
  `main`.
- **Diff against the pre-merge tip, not CI.** Before pushing, run
  `git diff --stat origin/main` and confirm every deletion and large removal is intended.
  Green CI is not proof, because co-reverted tests hide the regression.
- **A rebase can re-introduce the bug.** Rebasing a fix onto a `main` that changed the same
  lines lets `git rerere` auto-replay an old resolution that re-reverts newer work. Disable
  it for the operation (`git config rerere.enabled false`) or inspect every auto-resolved
  hunk; prefer a fresh 3-way cherry-pick onto current `main` over replaying a hand-resolved
  commit.

**Automated backstop.** The `revert-guard` CI job runs `scripts/merge-revert-guard.mjs` on
every PR and fails if merging would delete a file that still exists on `main`, or roll back
a large chunk of a file `main` touched recently. It compares `refs/pull/N/merge`, the tree
merging would actually produce, with that merge's first parent, the tree it was built on
(for a PR in a stack, the PRs below it merged onto `main`). A deliberate removal is acknowledged with the
`intentional-revert` label. On Dependabot PRs the generated `package-lock.json` and
`THIRD-PARTY-NOTICES.md` are exempt from the recent-content rule, since an update that
prunes packages shrinks both legitimately. Keep the guard's logic and its unit tests
(`scripts/merge-revert-guard.test.mjs`) in sync if you change the merge flow;
`src/main/ci-workflow.test.ts` pins that the job is wired correctly. See
[CONTRIBUTING.md](CONTRIBUTING.md#how-a-pr-gets-merged) for how the required checks fit
together.

**Releases ship from release lines.** `release/X.Y` branches and `release-pr/vX.Y.Z`
branches belong to the release workflows: never push to them directly, never rebase-merge
into a line, and don't name other branches that way. A fix for a released version lands on
`main` first and is backported by PR. The rules live in `scripts/release-source.mjs` (with
`scripts/release-source.test.mjs` exercising them on a real repository);
[docs/RELEASING.md](docs/RELEASING.md) describes the process.
