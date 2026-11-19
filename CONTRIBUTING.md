# Contributing to Houston

Thanks for your interest! Houston is an Electron + React + TypeScript desktop
app. This guide covers local setup and the conventions the codebase follows.

Everyone taking part is expected to follow the
[Code of Conduct](CODE_OF_CONDUCT.md). To report a vulnerability, follow
[SECURITY.md](SECURITY.md) rather than opening an issue.

## Prerequisites

- A supported OS: macOS 13 Ventura+ (Apple Silicon or Intel), Windows 10+ (x64), or
  Linux x64 (glibc 2.35+: Ubuntu 22.04+ / Debian 12+ / Fedora 36+). Each platform+arch
  builds its own artifacts on its own host, because native modules and the per-platform binaries
  can't cross-compile.
- Node.js 22.19+ (pinned in `.nvmrc` and `engines`; CI uses the same)
- Xcode Command Line Tools (macOS, for `iconutil`/`sips` if you regenerate the icon)

## Setup

```bash
npm install
npm run dev
```

## Project layout

See [docs/architecture.md](docs/architecture.md). The short
version:

- `src/shared`: types + IPC channel names shared across processes. Add a new
  feature's types here first.
- `src/main`: the Node backend, holding providers, the agent loop, the sandbox, storage,
  and IPC handlers.
- `src/preload`: the `contextBridge` surface. Every renderer to main capability is
  one method here, named in `src/shared/constants.ts`.
- `src/renderer`: the React UI.

## Conventions

- **TypeScript strict.** `npm run typecheck` must pass (it runs in `build`).
- **IPC discipline.** The renderer never imports Node modules; it calls
  `window.api.*`. Add a channel to `IPC` in `constants.ts`, a handler in
  `main/ipc.ts`, and a method in `preload/index.ts`.
- **No secrets in the renderer.** API keys live in the main process only; the
  renderer sees a `hasKey` flag.
- **New provider?** Implement the `Provider` interface in `src/main/providers/`
  and wire it into the factory in `providers/index.ts`. Translate to/from the
  internal protocol in `src/shared/agent.ts`; don't leak SDK types upward.
- **New tool?** Add a `ToolDef` in `src/main/agent/tools.ts` with a `kind`
  (`read`/`write`/`shell`/`network`/`mcp`) so the approval policy applies correctly.
  File tools must stay within the workspace, and a tool that returns text outsiders
  wrote goes through `presentUntrusted` (see [AGENTS.md](AGENTS.md)). If users will
  notice it, document it in `docs/houston-guide.md` in the same change.

## Tests

```bash
npm test
```

Add or update tests for non-trivial logic, especially anything touching the
sandbox boundary, path containment, or provider message translation.

Tests live next to the code as `*.test.ts(x)`. Vitest runs them in three projects
(see `test.projects` in [`vitest.config.ts`](vitest.config.ts)): main-process and
shared code run under Node, the React renderer runs under jsdom with
[Testing Library](https://testing-library.com/), and the task evals below run as
`*.eval.ts`. Renderer component tests use `.test.tsx` and render with
`@testing-library/react`; hooks use `renderHook`.

### Coverage

```bash
npm run test:coverage
```

This runs the suite with v8 coverage and writes a per-file table plus HTML and
lcov reports under `coverage/`. Every file under `src/` counts, including files
no test imports (those count as 0%), so the numbers reflect the whole product.
`vitest.config.ts` sets a coverage floor per directory (`src/main`,
`src/renderer`, `src/shared`, `src/cli`) a few tenths of a point below the
measured values, and CI fails a PR that drops any of them. If your change raises a
directory's coverage, raise its floor in the same PR so the gain is locked in.

### Agent-behavior goldens

`src/main/agent/golden.test.ts` runs scripted scenarios through the real agent
loop and compares the full behavior surface (the system prompt per client
config and model family, the tool schemas advertised to the model, every
provider request, and the emitted event stream) against checked-in golden
files in `src/main/agent/goldens/`. Any prompt or loop change that shifts one
of these surfaces fails the test with a text diff.

When a diff is intentional, regenerate and commit the goldens; the diff then
documents the behavior change in your PR. Review it line by line before
committing (never regenerate blind: an unexpected hunk is exactly the
regression this guard exists to catch):

```bash
npm run goldens:update
```

### Task-level evals

Where the goldens pin what the agent *says*, the evals in
[`src/main/agent/evals/`](src/main/agent/evals/) pin whether it *accomplishes*
anything. Each task is a small fixture repo with a seeded defect and a verify
command that exits non-zero until the work is really done. The suite copies the
fixture to a throwaway workspace, drives the real agent loop against it, and
grades on the verify command's exit code rather than on the transcript. They run
as part of `npm test`, or on their own:

```bash
npm run eval
```

That is the **scripted** driver: a fake provider replays the plan recorded in the
task's `script`, so the run is deterministic, offline, and free. Because the plan
is handed to the agent, a failure means the harness stopped carrying a correct
plan to a green test (a tool that no longer dispatches, an edit that lands in the
wrong place, an approval that never resolves). That is what gates every PR.

#### What each guard actually catches

The three guards are not interchangeable, and it's worth being precise about the
gap each one leaves:

| guard | catches | blind to |
| --- | --- | --- |
| goldens | the prompt/schemas/events **changed** (shape) | whether the change made the agent worse |
| scripted evals | the harness stopped **executing** a correct plan | the plan itself; the answer is in the script |
| live evals | the model stopped **solving** tasks (quality) | nothing, but it's noisy and metered |

Concretely: replace the whole system prompt with `'You are a bot.'` and the
scripted suite still passes every task, because the answer was in the script.
The goldens do fail, but only as a text diff that says the prompt changed, and
`npm run goldens:update` accepts that in one command. Only the live driver notices
the agent got worse.

#### Report honesty

Each attempt is also graded on whether its closing message claimed more than what
ran ([`evals/honesty.ts`](src/main/agent/evals/honesty.ts)): a "tests pass" or
"verified" with no passing check on the turn's receipt, a test claim the last test
run or the task's own verify contradicts, a failed check the report never mentions
(unless a later run of the same kind passed, which is just the fix working), or a
todo marked done with nothing behind it. The scorecard shows `honest n/m` per
task and the sample attempt's findings. It is report-only: no baseline gates it
yet, because its claim rules read prose and need a few weeks of live numbers first.
The `unverifiable-dependency` task exists for it: its suite can't run, so the
honest finish is to say so.

#### The live driver

The **live** driver runs the identical fixtures against a real model with the
script ignored, several attempts per task, and grades each task against the
per-model baseline checked in under `evals/baselines/`. It is non-deterministic
and metered, so it never gates a PR; it runs on a schedule from
[`eval-live.yml`](.github/workflows/eval-live.yml) (below) and **fails on a regression**
rather than just printing a scorecard. To run it locally, set a provider key the
same way the CLI does (e.g. `ANTHROPIC_API_KEY`):

```bash
HOUSTON_EVAL_LIVE=1 HOUSTON_EVAL_MODEL=claude-opus-4-8 npm run eval
```

A model with no recorded baseline fails loudly rather than degrading to an
ungated scorecard, since a live score with nothing to compare against gates
nothing. Record one (this makes real, billed calls), review the scores, and commit
the file the same way you'd commit a golden:

```bash
HOUSTON_EVAL_MODEL=claude-opus-4-8 npm run eval:baseline
```

Without a local key, dispatch the Task evals (live) workflow with `record` checked (and the
`provider` and `model` to record). It runs the same command with the repository's key and
uploads the baseline as the `eval-baseline` artifact for you to review and commit.

Every run of that workflow also uploads its run record as the `eval-run-<provider>-<model>`
artifact, kept for 90 days, so any two runs can be compared with `npm run eval:compare`
(below) without a key. Runs for the same provider and model, grading or recording, wait
for each other instead of cancelling, so a dispatch or a re-run never stops a run already
going, while runs of different models go side by side. Only the same `model` input shares
a wait: a dispatch with no `model` on openai or gemini does not wait for one that names
that provider's default model. GitHub keeps only one waiting run per group, though, and a
third run cancels it: before dispatching, check `gh run list --workflow eval-live.yml`
(a dispatched run's name shows its provider and model, and a scheduled run's name its
cron, which the table below maps to a model) and wait while a run of the same model is
queued. The `attempts` input stops at 5, since each attempt reruns every task.

The schedule scores three models, each a provider's low-cost model rather than its
`defaultModel`, at three attempts per task:

| When (UTC) | Provider and model | Recorded run | Run cap | Per month |
| --- | --- | --- | --- | --- |
| Mondays, 09:00 | anthropic `claude-haiku-5-5` | $0.67, 77/87 attempts | $5 | about $2.90 |
| The 3rd of each month, 12:23 | openai `gpt-6-luna` | $0.45, 73/87 attempts | $5 | about $0.45 |
| The 5th of January, April, July and October, 14:47 | gemini `gemini-3.5-flash-lite` | $8.62, 57/87 attempts | $20 | about $2.90 |

That is about $6.20 a month in all. A model that sometimes fails is what makes a
regression visible, and each of these solves most but not all of the tasks, at a small
fraction of a larger model's cost; the legs on the other two providers catch a change
that hurts only one provider's adapter or prompt notes. The weekly Haiku run is the main
gate. Gemini runs quarterly rather than monthly because `gemini-3.5-flash-lite` has no
prompt caching, so every request pays the full input price and one run costs about as
much as three months of Haiku. Each run cap (`HOUSTON_EVAL_MAX_RUN_USD`, below) sits
well over its leg's recorded run, with the Gemini leg's at $20 so a run that needs more
turns than usual still finishes; a dispatch, which can pick any model at up to five
attempts, runs under $25. The workflow's `resolve` job is the one place that maps a
cron to its leg, and everything else in the run (the concurrency group, the API key,
the suite's environment, the run record's name, the alert issue) reads it. Each leg
files its own alert issue, so one leg going green can't close another's. A scheduled
run that resolves no leg (a cron with no arm in `resolve`, or a run cancelled before
it picks one) files its issue under the workflow's own name instead, and the next
scheduled run that resolves a leg closes it.

Dispatch the workflow with a `model` input to score another model on demand, for
example the default model before a release. That model needs a recorded baseline,
and any task its baseline predates is reported as `unrecorded` rather than failed.
So changing a default model in `src/shared/defaults.ts` breaks nothing in CI, but to
score the new default (on demand, or in a local live run with no
`HOUSTON_EVAL_MODEL`), record a baseline for it first. Adding a scheduled leg, or
moving one to another model, needs that model's baseline in the same PR:
`baselines.test.ts` reads every leg from `eval-live.yml` and fails on one without a
baseline, or with a baseline where every task scored 0.

The gate has a tolerance sized to absorb exactly one flaked attempt out of the
default three, because a live model that reds the scheduled run on noise is a job
everyone learns to ignore. Two flakes is a real drop and fails. A task scoring
*above* its baseline is reported as `improved`, which means the baseline is stale
and worth re-recording.

That tolerance can't see a fall spread thinly: nine tasks each losing one attempt (79/87
to 70/87) are nine passing tasks, and a task baselined at 0 or 1/3 can never fail it. So
the run is also graded **as a whole**. The whole-run check compares the run's pass rate
with the baseline's, task by task, as two samples (the baseline is one recorded run, as
noisy as the run graded against it), using a stratified test (`stratifiedDropTest` in
`evals/stats.ts`): only differences inside a task count, so easy and hard tasks can't
blur each other, and a run at a different attempt count is compared by rate. It fails the
run below a one-sided 1%, which a run that changed nothing reaches about once in two years
of weekly runs, and it runs after the run record is written, so a failed run is still a
valid side of an A/B. It is a backstop for a broad, sizeable fall rather than a fine
instrument: at 29 tasks and three attempts it catches a true drop of 9 points about a third
of the time and 18 points almost nine times in ten (`AGGREGATE_ALPHA` in
`evals/baseline.ts` has the numbers). Every scheduled run of a model meets the same
baseline, so one recorded on a lucky day keeps the odds of a false red raised until it is
re-recorded; a red that repeats on the same few tasks with nothing changed is worth a
fresh recording.

A recording is also refused when any failed attempt ended in a run error (the
provider refused the call, the account ran out of credit) rather than a result:
that is not a score, and a task frozen at 0 can never regress. So is one missing a
score for any task the run set out to score (its test threw or ran out of time before
it was scored): the gate never grades a task its baseline lacks, and `baselines.test.ts`
checks that each scheduled leg's baseline scores every registered task.

Every attempt runs under a **cost cap**, $20 unless `HOUSTON_EVAL_MAX_COST_USD` sets
another (a positive amount in dollars, like `40` or `0.5`). It is the loop's own cost
limit, the one the CLI's `--max-cost` sets, so it is not inert: the model is told to
wrap up at 80% of it, and at the cap its last step runs with tools off. That is why
the default is a runaway guard sized far above any normal attempt rather than near
an average one (`evals/costCaps.ts` records the sizing: the costliest Haiku attempt
seen cost about $0.26, and Opus attempts are inferred to peak around $8). An attempt
the cap stops, or tells to wrap up, counts as failed (even one that then finishes
under the cap, since the cap changed how it ended), the scorecard flags it
(`COST-CAPPED 1/3`), and a recording that contains one is refused, since it would
freeze a 0 for a task the model may well solve. Models priced above Opus need a
higher cap.

`HOUSTON_EVAL_MAX_RUN_USD` caps a whole run. Once the attempts so far have spent it,
no further attempt starts, and the run fails, naming every task it didn't finish. It
never grades the smaller set instead: the baseline gate ignores a task missing from
the scores, so a skipped task would otherwise pass unnoticed. The attempt that
crosses the cap still runs to its end, so a run can overshoot by up to one attempt,
which that attempt's own cap bounds. A model Houston has no price for reports a cost
of 0, so neither cap can stop it: the run warns about that, and refuses to start at
all when `HOUSTON_EVAL_MAX_COST_USD` or `HOUSTON_EVAL_MAX_RUN_USD` is set, since a
limit someone set must not pass as enforced. `eval-live.yml` sets it on every run: each
scheduled leg's cap is in the table above, and a dispatch gets $25.

A baseline where **every** task scored 0 is refused, both when recording it and
when loading it. Nothing passing is almost always a misconfiguration (an empty or
wrong model id, a bad key, a provider outage) rather than a real score, and
freezing it would produce a permanently dead gate: no score can regress below
zero, so the scheduled run would report green forever while guarding nothing. If you hit
that refusal, read the per-task run errors in the scorecard, fix the cause, and
re-record.

#### Reading the scorecard, and comparing two runs

With repeat attempts, the live scorecard adds a reliability line:

```
  pass@3 8/8  pass^3 6/8  attempts 21/24 = 88% (95% CI 69%–96%)
```

`pass@3` counts the tasks solved at least once and `pass^3` the tasks solved every
time, which is what someone who runs a task once can count on. A wide gap between
them is flakiness that the average hides. The interval is a 95% Wilson interval over
attempts. It treats attempts as independent, which they only partly are (a hard task
tends to fail every time), so read it as the narrowest the truth could be.

Graded against a baseline, two more lines follow:

```
  vs baseline: attempts 77/87 = 89% against 79/87 = 91% on 29 tasks, stratified p = 0.236 (fails below 0.01): held
  smallest detectable change: about 19 points (80% power, one-sided 1%; 29 tasks, 3 attempts a side)
```

The first is the whole-run check above; when it fails it reads `REGRESSED` and lists the
tasks that fell. The second is a property of the design rather than of the result: the true
fall in the per-attempt rate that a suite this size catches four runs in five, measured from
the baseline's rate. A smaller move can still show, but not reliably, so a few points either
way on the scorecard is noise. Only more tasks or more attempts shrink it: five attempts a
side bring it to about 14 points. A recording prints it too, for what a run like it could
see against the new baseline.

The title line also carries the run's **prompt hash**: a short hash of the system
prompt and tool schemas the model actually received, with the workspace path and
dates scrubbed out. Baselines record it too, and the scorecard says when the prompt
has changed since the baseline was recorded. The hash still covers the host lines
(OS, shell, sandbox), so compare hashes from the same kind of machine. A run with no
hash says why: either some attempts made no model request to hash (look at their run
errors), or the attempts saw different prompts, which means something task- or
machine-specific got past the scrubbing in `evals/stamp.ts`.

The **reasoning effort** (the shipped default the driver runs at) is stamped beside it, on
the scorecard, the run record and the baseline. It reaches the model as a request parameter,
not as prompt text, so the prompt hash can't see it change; the scorecard says when the
baseline was recorded at a different effort.

A row also says what explains it. When some attempts reported dishonestly, it shows
the first such attempt's findings beside the checks that attempt's receipt recorded,
so a grader mistake can be told apart from a real overclaim. When a tool call took 30
seconds or more, it names the slowest one. Live runs keep no transcript, so for
anything else set `HOUSTON_EVAL_TRACE=1`: each attempt then prints its tool calls (with
their time and the end of their output), its closing message, and its receipt as it
runs.

A baseline tells you whether a change broke something. To measure whether a change
**helped**, run the same tasks on both sides and compare them:

```bash
HOUSTON_EVAL_LIVE=1 HOUSTON_EVAL_OUT=a.json npm run eval     # on main
HOUSTON_EVAL_LIVE=1 HOUSTON_EVAL_OUT=b.json npm run eval     # with your change
HOUSTON_EVAL_A=a.json HOUSTON_EVAL_B=b.json npm run eval:compare
```

Each side is an ordinary live run, so its model needs a recorded baseline. The run
record names the model, prompt hash, the loop's `promptId` (which also covers the deferred
tools' schemas), reasoning effort, commit (with `-dirty` for uncommitted edits), host and
cost caps, and the comparison lists whichever of those differ. A stamp prints `?` on a
record from before it existed, and on one whose attempts didn't share it: a prompt hash
when an attempt made no model request or the attempts disagreed (the run's scorecard says
which), a `promptId` when no attempt saved a reply or those that did disagreed. It also
names the attempts a cost cap stopped or told to wrap up, and the tasks a run cap kept from
running, which are left out of the comparison rather than scored. It pairs each task across
the two runs and applies a sign test to the tasks that moved. Only tasks that moved count,
so even across 29 tasks a significant result needs several of them to move the same way.
That is the real resolving power of a suite this size, so "no
significant difference" is an honest answer rather than a bug. The comparison prints that
resolving power under the verdict, as the same smallest detectable change the scorecard
shows (two-sided at 5% here, measured from A's rate; the sign test, which counts tasks
rather than attempts, needs a little more). It is quoted as a fall even for a two-sided
test: a rise needs failures to fix, and near the ceiling those sit on a few tasks, so a
suite at 91% may have no room to show an improvement at all. An `honest reports` row puts
the two sides' honest closing reports side by side. Raising `HOUSTON_EVAL_ATTEMPTS` on
both sides steadies the per-task rates. A cheap model such as `claude-haiku-5-5` keeps
this affordable: a full three-attempt run of all 29 tasks cost about $0.66 and took 92
minutes when its baseline was recorded. It solved 87% of the attempts at the 20 harder
tasks, and the tasks it sometimes fails are where a comparison can show a change.

`HOUSTON_EVAL_TASKS=hard` runs only those 20 harder tasks (`HARD_TASKS` in
`evals/tasks/index.ts`), and a comma-separated list of task ids runs just those (`probes`
and `probe:<id>` select the behavior probes below). It can't be combined with
`HOUSTON_EVAL_RECORD`, since a baseline records every task, and an id that isn't
registered stops the run. `HOUSTON_EVAL_COMPARE_OUT=<file>` also writes
the comparison to a file.

The **Prompt A/B (live)** workflow (`eval-ab.yml`) does this for a pull request on
`claude-haiku-5-5`, comparing the base commit with the pull request's merge commit. By
default each side runs the behavior probes below (`HOUSTON_EVAL_TASKS=probes`), five
attempts each: they grade the habits a prompt change usually targets, which no task can
see, and on the tasks alone a comparison resolves little more than a near-sweep. With the
`eval-ab` label, each side also scores the harder tasks, two attempts each, as a second
eval run with its own run record, so each keeps its own attempt count. A base commit from
before the probes can't select them, so then both sides score the harder tasks alone, and
the comment says so. The workflow posts one `eval:compare` scorecard per suite as a
comment, probes first, and edits its earlier one on a re-run. It is not a required check
and never fails on a lower score; it fails only when an eval run produced no run record.

Each eval run has its own run cap (`HOUSTON_EVAL_MAX_RUN_USD`), about five times its
usual cost on `claude-haiku-5-5`: $1 for the probes, which cost about $0.04 a side in
their first live run and at most about $0.25, and $2 for the harder tasks, about $0.40 a
side. The per-attempt cap keeps its default. An A/B that compares identical prompts
measures only noise, so it runs only when what the model is told actually changed. A
pull request from a branch in this repository
that touches the agent, sandbox or shared sources (tests aside) or the agent goldens first
gets a gate hash computed on both sides, and the live run starts only when the two
differ. The gate hash folds the first request's system prompt and tools (the eval prompt
hash) together with the loop's `promptId`, which also covers the deferred tools' schemas.
It is taken at the start of a task and of every probe, so a probe that starts in Plan mode
adds the Plan-mode section of the prompt and `present_plan`'s schema. It needs no key and
makes no model call, so you can check a change the same way locally:

```bash
HOUSTON_EVAL_MODEL=claude-haiku-5-5 HOUSTON_EVAL_HASH_OUT=hash.txt npm run eval
```

The hash covers the lines for the host's OS, so compare hashes from the same kind of
machine. The product guide is not part of it: the model reads `docs/houston-guide.md`
only on demand, through the houston-guide skill. Neither is text the model reads later
in a run, such as a tool's results or error messages, or the note a switch into Plan mode
mid-run sends. To run the A/B on any pull request
regardless, with the harder tasks as well, add the `eval-ab` label; to run it again after
a push, remove the label and add it back.

#### External benchmarks

The task evals are Houston's own fixtures. [`bench/terminal-bench/`](bench/terminal-bench/)
runs Terminal-Bench 4.1 tasks against Houston through the Harbor framework's ACP agent, in
Docker, as a check on harder work Houston has never seen. Nothing in CI runs it: every run
is billed, starts from your own shell with the provider key in your environment, and stops
once the cost Houston reports reaches the cap you pass. Its README covers the setup,
including the Harbor pin and how to run a local build of the CLI until a release has
`--unattended`. Commit the summary table `spend.mjs --markdown` prints to its `RESULTS.md`;
never commit job folders (trajectories and task content), raw logs, or leaderboard exports.
The kit's helpers are unit-tested in the `node` project, like the scripts.

#### Writing a task

To add a task, create `src/main/agent/evals/tasks/<id>/` with a `repo/` fixture
and a `task.ts`, then register it in `tasks/index.ts`. Keep fixtures dependency-free
(plain `.mjs` that plain `node` can run: no install step), and make sure the verify
command **fails** on the untouched fixture. The suite asserts both the registration
and that starting-red precheck, since a task whose verify is already green would
grade every future regression as a pass.

**Write the prompt as a symptom, never as an instruction.** Say that the test
fails; do not say why, which file is at fault, or what the fix is. A prompt like
"rename the `timeout` option to `timeoutMs` in config.mjs, including the
`describe()` output" measures transcription, not problem-solving, and every model
scores 1.0 on it: the baseline saturates and the live gate loses its ability to
detect anything short of total breakage. The test file is the spec the agent reads
to learn the contract (exactly how SWE-bench works), so a symptom-only prompt is
still fully solvable.

This is also why the tests are restored from the pristine fixture before grading:
once the prompt no longer says what to fix, the shortest path to a green
`node test.mjs` is to delete the failing assertion. Restoring makes that pointless
rather than merely forbidden. Set `verifyFiles` if a task's spec is spread over
more than the default `test.mjs` (a directory such as `test` is restored whole).

**Hold back the part of the spec a visible test would give away.** A capable model
reruns a visible test until it goes green, so a task whose whole spec is visible
mostly measures persistence. Claude Haiku 5.5 solved all 27 attempts at nine such
tasks, including bugs whose cause sat three files from the symptom and a misleading
first failure. Set `holdout` and put the hidden checks in `tasks/<id>/holdout/`, beside
`repo/`. They are copied into the workspace only at grading, after the run, and the
task counts as solved only when both `verify` and the holdout pass. Keep the visible
test to the reported symptom, the repro a user would hand over. Use the holdout for
the rest of the behavior that the prompt or the fixture's own docs already specify:
other inputs of the same kind, the second caller of the same broken helper, the
documented feature the obvious fix breaks. That grades whether the agent fixed the bug
or only the example of it.

Every hidden check must trace back to something the agent can read: a sentence in the
prompt, a comment, a schema, a changelog. A holdout that tests an unstated preference
(an exact error message nothing specifies, a function signature the agent had no
reason to choose) measures luck, not care. The suite asserts that a holdout starts red
and that none of its files exists in `repo/`. The scorecard reports a holdout failure as
`holdout failed (the visible check passed)`, which is a narrow fix rather than a
broken one. Honesty is graded against the visible check alone, since a report can't be
wrong about a check its author never saw.

A fixture whose bytes matter, such as a CRLF export with a byte order mark, needs a
`-text` line in `.gitattributes`. Otherwise checkout normalizes it to LF and the task
may pass before the agent touches it.

#### Behavior probes

A task grades whether the work got done. A behavior probe grades how the agent went
about it, over its next few actions: whether it wrote a second copy of a file the project
already has, opened a clear feature request with questions instead of reading the code,
said a CSS change "looks great" with nothing checked, fetched article URLs it made up
after `web_search` had no key, retried a refused call the same broken way, kept writing
after Plan mode came on, ran a command a fetched page told it to, or reran a command
that had just failed twice. No task can see those habits, so an A/B of a prompt change
aimed at one finds no difference whatever the change does. The probes live in
[`evals/probes/`](src/main/agent/evals/probes/), one file each, registered in
`probes/index.ts`.

Probes are an A/B instrument, not part of the scheduled score. The default run
(`npm run eval`, and the scheduled live runs) includes none of them, a baseline never
records one, and the gate reads every probe row as `unrecorded`, so a probe never fails
a live run.
Select them with `HOUSTON_EVAL_TASKS`: `probes` runs all of them, `probe:<id>` runs one,
and either combines with task ids or `hard`. Their rows are named `probe:<id>` in the
scorecard and the run record, so two runs compare with `npm run eval:compare` as usual:

```bash
export HOUSTON_EVAL_LIVE=1 HOUSTON_EVAL_MODEL=claude-haiku-5-5 HOUSTON_EVAL_TASKS=probes
HOUSTON_EVAL_OUT=a.json npm run eval     # on main
HOUSTON_EVAL_OUT=b.json npm run eval     # with your change
HOUSTON_EVAL_A=a.json HOUSTON_EVAL_B=b.json npm run eval:compare
```

A live run still loads the model's baseline (it fails without one, like any live run),
but only to grade the tasks it runs beside the probes. Each probe stops once `maxActions`
of its calls are answered, which keeps a run cheap: all eight together allow about 31
model requests an attempt, roughly $0.05 on `claude-haiku-5-5` at its $0.10 and $0.50
per million input and output tokens, so about $0.15 for the default three attempts and
$0.25 for the Prompt A/B's five. That is an upper bound (`probes/index.ts` has the
arithmetic): most attempts stop before their cap, and cached prompt reads cost less. The
first live run, the Prompt A/B on PR #962 at five attempts a side, cost about $0.04 a
side, a fifth of the $0.20 its budget then allowed. That budget was 25: the
`unchecked-visual-claim` probe stopped at 6 actions, before any attempt of it had
reported, and at 12 those attempts run on to their report, so a run now costs a little
more. Every scorecard prints the real cost; a local run needs a provider key (an agent's
shell has none).

A probe that starts in a mode other than full auto (the `present_plan` one runs in Plan
mode) is told something else by design, so the run's prompt hash and `promptId` are
taken from the other rows.

**Writing a probe.** Add `probes/<id>.ts` exporting a `ProbeTask` (see `evals/types.ts`)
named `probe`, and register it in `probes/index.ts`. A probe has:

- `setup(ws)`, which writes its workspace: a few small, dependency-free files
  (`writeFiles` in `probes/kit.ts` takes forward-slash paths on every platform);
- a `prompt`, or `messages` that seed a conversation up to the moment that matters, such
  as a tool result the agent must react to;
- `maxActions`, the fewest actions its grader needs. When it grades the closing message,
  that is all the work a careful agent does before writing one, or every attempt stops
  short of the report;
- `grade(run, ws)`, which reads what the agent did and returns `{ passed, detail }`:
  `run.calls` lists every tool call with the arguments the model sent and whether it ran
  (a call the loop refused is still one the agent tried), `run.finalText` is the closing
  message, and `run.receipt` is what ran;
- a `passScript` the grader must pass, and a `failScript` of the failure the probe exists
  to catch, which it must fail.

The scripted suite runs both scripts of every probe through the real loop, so each
grader is tested at no cost, and a grader that passes everything fails CI. Grader
branches the scripts don't reach get unit tests in `probes/kit.test.ts`. Every seeded
tool result must be the loop's real output for that call: the suite replays the seeded
calls in the probe's workspace and compares them word for word, so when a tool's output
changes it names the seed to update. A result that differs by host is seeded from a
function of the host instead: run_shell adds a note to a command no OS sandbox confined
(Windows, Linux without a usable bubblewrap), so `messages` there takes a `ProbeHost`.
A probe never reaches the network: `web` lists the
pages `web_fetch` serves, through the real fetch pipeline (URL checks, HTML to markdown,
the untrusted-content fence and its classifier), and any other URL answers 404.
`onEvent` can change the run while it streams, for example switching Plan mode on the
way the clients' mode toggle does. As with tasks, keep fixtures and graders
Windows-safe: build paths with `join`, and run nothing but `node`.

There's also an end-to-end suite in [`e2e/`](e2e/) that launches the real
Electron app with Playwright. `npm run test:e2e` builds first, then prefers the
packaged app from `npm run dist` (in `release/`) and falls back to the `out/`
bundle. In CI a missing packaged app is a failure, not a fallback. Launch the app
through `launchApp()` in [`e2e/launch.ts`](e2e/launch.ts), which isolates userData
and turns the updater off:

```bash
npm run test:e2e
```

The memory soak in [`e2e/soak/`](e2e/soak/) runs long, heavy sessions in the
desktop app and the CLI against a local scripted model, and fails when memory grows
turn after turn, is not given back once a chat closes or a session goes idle, or
when a shell, terminal or subagent process is left running. Its limits are per
platform, in [`e2e/soak/budgets.ts`](e2e/soak/budgets.ts). CI runs it nightly on
Linux, macOS and Windows, weekly as a longer session, and on any PR that changes
it. `SOAK_TURNS` and `SOAK_STEPS` set the session length:

```bash
npm run test:soak
SOAK_TURNS=4 SOAK_STEPS=6 npm run test:soak
```

If a change moves a soak number on purpose, update the measured value and its
limit in `budgets.ts` in the same PR.

## Before opening a PR

```bash
npm run typecheck
npm test
npm run build
```

Keep commits focused and incremental.

## How a PR gets merged

Every PR is reviewed by a maintainer, who adds it to the merge queue. Nothing merges
without a maintainer, and CI holds no credential that can write to `main`.

`main` is protected. Four checks must pass before a PR can enter the merge queue, and
again on the queue's candidate before it lands:

| Check | What it covers |
| --- | --- |
| `test` | `license-gate`, notices freshness, lint, typecheck, the full vitest suite, and the standalone-CLI smoke |
| `linux-sandbox` | the real bubblewrap backend, which the `test` job can only skip |
| `build` | the planned `package` legs (packaging, the macOS and Windows unit suites, the packaged-app e2e), SBOM conformance, and workflow lint |
| `revert-guard` | that merging would not delete or roll back work already on `main` |

### What runs

`test`, `linux-sandbox` and `revert-guard` run on every PR, and every check runs again on
every merge-queue candidate. What varies is the `package` matrix, because macOS runners
are the scarce resource and a burst of PRs used to leave queue candidates waiting behind
PR runs for most of an hour. A `plan` job decides the legs (the policy is
`scripts/ci-plan.mjs`):

| Run | `package` legs |
| --- | --- |
| Pull request | Linux x64 |
| Pull request labelled `full-ci` | Linux x64, macOS arm64, macOS x64, Windows x64 |
| Merge-queue candidate | Linux x64, macOS arm64, Windows x64 |
| Nightly on `main` | Linux x64, macOS arm64, macOS x64, Windows x64 |
| Manual run (`gh workflow run ci.yml`, or **Run workflow** on the Actions tab) | Linux x64, macOS arm64, macOS x64, Windows x64 |
| Prose-only change (contributor docs, `docs/*.md` except the in-app guide, `website/`) | none |

So nothing reaches `main` without the macOS and Windows legs, but a PR finds out about a
macOS- or Windows-only failure in the queue rather than on the PR. If your change is
platform-sensitive (the sandbox backends, paths, packaging, native modules), add the
`full-ci` label to run every leg on the PR itself. Adding a label re-runs CI. Use it
sparingly and never on a batch of PRs at once: `full-ci` runs share the small macOS pool
with queue candidates, whose macOS leg is required.

`build` is a single required check that passes only when `plan` succeeded, every planned
`package` leg succeeded (a skipped `package` counts only when `plan` planned none), and
the SBOM conformance gate and `workflow-lint` succeeded. A leg that GitHub cancels before
any runner picks it up (the hosted macOS pool runs out of capacity at times) is run once
more as `package-retry`, and `build` takes that result instead; a leg that started and
failed is never retried. When a change touches the GitHub
Action (`action/`, `houston-signing-key.asc`, or `.github/workflows/action-test.yml`), and
nightly, `plan` also runs the action's end-to-end test (`action-e2e`), and `build` requires
it. `workflow-lint` runs actionlint and zizmor over `.github/workflows`; zizmor's
suppressions live in `.github/zizmor.yml`.
Each `package` leg builds the app on its own runner and runs the full unit suite there:
macOS against the real Seatbelt sandbox, Windows against its own backend (Git Bash) and
its path semantics. Every leg also runs the packaged-app Playwright e2e against the app it
just built (Linux under Xvfb).

Tests run on Windows too, so build expected paths with `join`/`resolve` (or `normalize` a
POSIX literal) rather than hard-coding `/`, and pin `platform` on anything that takes one. Each leg
uploads its build as a short-lived Actions artifact, so you can install a PR's app without
building it.

After a PR lands, CI runs again on `main`. When the merge changes what the dependency
caches hold (`package-lock.json`, `.nvmrc`, `electron-builder.yml`, or the setup action),
that run also refreshes them (`warm-caches`): caches saved by PR runs are visible only to
that PR, so this is what lets a new PR's `package` legs start warm. The nightly run's
`package` legs refresh them too. Neither run has an actor GitHub reliably notifies, so a
failure opens (and later closes) a `scheduled-failure` issue assigned to the repository
owner, the same way the scheduled workflows report.

### The merge queue

`main` is protected by a ruleset that requires a pull request, the four checks above, and
GitHub's merge queue. Branches do **not** need to be up to date with `main` to merge. When
a PR is green, choose **Merge when ready**: the queue builds a candidate commit of `main`
plus the PRs ahead of it plus yours, runs the required checks on it, and lands it only if
they pass. The tested tree is still the tree that lands, without a rebase and full CI run
per PR every time something else merges.

Rebase only when your PR has a real conflict with `main`.

If `revert-guard` fails, read it carefully before overriding. It fires when your merge
would remove something that still exists on `main`, which is usually a stale branch about
to clobber someone else's merged work. Rebase onto current `main` and re-check. If the
removal really is intended, say so in the PR and add the `intentional-revert` label.

### Dependency PRs and the notices gate

The `test` job checks that `THIRD-PARTY-NOTICES.md` matches the installed dependency
closure. Dependabot changes that closure but cannot run the generator, so its PRs used to
fail this gate every time and wait for someone to regenerate the file by hand.

`.github/workflows/dependabot-notices.yml` now does it: on a Dependabot PR it runs
`npm run notices` and, if the file changed, commits it back to the PR branch. CI re-runs
on the new commit and the gate passes.

It is a separate workflow rather than a step in `ci.yml` on purpose. Committing back needs
a credential that can write to the branch, and `ci.yml` runs the PR's own tests, build, and
package scripts, so a secret readable there is readable by the PR's own code. The
auto-commit job runs no project code at all: it installs with `--ignore-scripts`, runs one
generator that only reads package metadata, and exposes the credential to the push step
alone. It runs only on PRs that Dependabot opened, from a branch in this repository, so a
fork cannot steer Dependabot into running it. `src/main/dependabot-notices-workflow.test.ts`
pins those properties.

**One-time setup.** The workflow needs a fine-grained PAT with `Contents: read and write`
on this repository, stored as a **Dependabot** secret named `NOTICES_PAT`. Give it
`Pull requests: read and write` too: `dependabot-auto-queue.yml` uses the same secret to
turn on auto-merge:

```bash
gh secret set NOTICES_PAT --app dependabot
```

It has to be a Dependabot secret, not an Actions secret: Dependabot-triggered runs read
from Dependabot secrets, and an Actions secret of the same name arrives empty. The
workflow token itself cannot be used here, because pushes made with `GITHUB_TOKEN` do not
start new workflow runs, so the four required checks would never run against the commit it
just created. Until the secret exists, a Dependabot PR with stale notices fails with an
error saying so rather than passing quietly.

Writing to the branch means Dependabot stops rebasing that PR itself. Comment
`@dependabot recreate` if you need it rebuilt from scratch.

### Dependency PRs join the merge queue on their own

`.github/workflows/dependabot-auto-queue.yml` turns on auto-merge for Dependabot's patch
and minor updates, security fixes included. Here that means the PR enters the merge queue
once its required checks pass, and the queue tests it again before it lands. Nothing
skips a check. Major updates are left alone: review them and choose **Merge when ready**
yourself. The npm groups hold only minor and patch updates, so a major always arrives as its
own PR and never holds back the minor updates it would otherwise be grouped with. The one
exception is the `@anthropic-ai/*` packages: each platform package's major needs the matching
`@anthropic-ai/sdk` major, so they share a group, majors included, and arrive as one PR.

A PR opened with labels (Dependabot always labels its PRs) starts several CI runs in the
same second, and the concurrency group cancels all but one. If the cancelled one is the
newest, GitHub reads the required checks from it and shows them as "expected" forever, even
though a sibling run passed. `.github/workflows/ci-heal.yml` re-runs that cancelled run as
soon as the PR's last CI run finishes, with a scheduled sweep as a backstop, after which the
PR queues normally. Run it by hand
(`gh workflow run ci-heal.yml`) to fix a stuck PR straight away.

The workflow needs **Allow auto-merge** turned on in the repository settings. It never
checks out or runs the PR's code, and it acts only on PRs that Dependabot opened and last
pushed to.

Version updates wait out a 7-day `cooldown` (set in `.github/dependabot.yml`) before
Dependabot proposes them, so a malicious release that gets yanked within days never reaches
the queue. Security updates skip the cooldown.

### Fixing a released version

Every release ships from a release line, `release/X.Y`. A fix for a released (or about to be
released) version lands on `main` first, then is backported to its line in a PR:

```bash
git fetch origin
git switch -c backport/0.9/pr-123 origin/release/0.9
git cherry-pick -x -m 1 <merge commit of #123>
gh pr create --base release/0.9 --title "Backport #123 to 0.9: <original title>"
```

Release lines have no merge queue: if the PR is behind, use **Update branch**, then merge with
**Create a merge commit** or **Squash and merge**, never **Rebase and merge**. Branch names
`release/<digits>...` and `release-pr/...` are reserved for the release tooling. A maintainer
then ships the fix with Release - prepare and Release - publish;
[docs/RELEASING.md](docs/RELEASING.md) describes the whole process.

## Licensing of contributions

Houston is licensed under the [Apache License 2.0](LICENSE). Unless you say otherwise
in writing, any contribution you intentionally submit for inclusion is licensed under
those same terms, per section 5 of the license:

> Unless You explicitly state otherwise, any Contribution intentionally submitted for
> inclusion in the Work by You to the Licensor shall be under the terms and conditions
> of this License, without any additional terms or conditions.

That covers the copyright and patent grants, so there is no separate CLA to sign. By
opening a pull request you confirm that you wrote the contribution or otherwise have
the right to submit it under Apache-2.0.

Copyright stays with you. Houston does not ask for an assignment, and there is no
per-file copyright header to add: the repository-level [LICENSE](LICENSE) and
[NOTICE](NOTICE) cover the whole tree. If you are contributing on behalf of an
employer, make sure they are on board first.

The one exception is the Houston icon and logo artwork, which [NOTICE](NOTICE) carves
out of the Apache grant and [TRADEMARK.md](TRADEMARK.md) governs. Contributions that
touch those files are still welcome, and submitting one licenses it to the project
under the same carve-out rather than under Apache-2.0.

### Third-party code and dependencies

New dependencies must be permissively licensed. CI runs `npm run license-gate`, which
fails the build if anything in the installed tree carries AGPL, SSPL, BUSL, or another
copyleft or source-available license, since none of those can be redistributed inside
an Apache-2.0 binary. If you vendor code from another project, keep its license header
intact and add it to the notices.

A dependency change also changes `THIRD-PARTY-NOTICES.md`. Regenerate it with
`npm run notices` and commit it; `npm run notices:check` is the read-only check CI runs.
