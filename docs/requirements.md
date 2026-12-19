# Requirements (v0.1)

Status: agreed scope for the first public release. Target date: 2026-12-27.

## 1. Purpose

Warp's Open Factory Spec (OFS) describes a software factory as files: workers, a blueprint of
stages, scorers and more. The specification ships JSON Schemas and no runtime. Warp Factories
runs such factories in Warp's cloud.

This plugin lets a developer run a factory definition **locally, inside Orca, on their own agent
subscriptions**. v0.1 proves the loop end to end on the smallest useful subset: one task, a
linear blueprint, one scorer, one panel.

## 2. Users

- **Factory author.** A developer who writes or receives a factory tree and wants to see it run
  without a cloud account.
- **Evaluator.** Someone comparing how a factory behaves; in v0.1 they read the scorer result of
  each run.

## 3. Glossary

| Term | Meaning here |
| --- | --- |
| Factory tree | The directory rooted at `factory.yaml` (OFS §2). |
| Worker | An OFS worker: `workers/<name>/worker.md`, frontmatter plus a system prompt. |
| Foreman | The one worker with `workerRole: foreman`. |
| Blueprint | The stage graph under `blueprint` in `factory.yaml`. |
| Stage | A node of the blueprint. v0.1 supports leaf stages only. |
| Scorer | `scorers/<slug>/scorer.md`: labels, a passing score and a rubric. |
| Run | One task going through the blueprint, with its own Orca workspace. |
| Judge | The agent session the plugin starts to apply a scorer. |
| Host | Orca's plugin host API (`orca.host.call`). |

## 4. Functional requirements

IDs are stable; issues and pull requests refer to them.

### Loading

- **FR-1** Read a factory tree from a local Orca project: `factory.yaml`, `workers/*/worker.md`,
  stage prompts (inline or `{ file }`), `scorers/*/scorer.md`.
- **FR-2** Validate every file against the vendored OFS v0.2.0 JSON Schemas (2020-12).
- **FR-3** Enforce the cross-file rules the subset needs: exactly one foreman; stage names unique,
  non-empty, without `/`, and not `start`, `end` or `foreman`; `start.to` targets a sibling
  stage; `end` reachable from `start`; every referenced worker and prompt file exists; scorer
  labels valid against `passingScore`.
- **FR-4** Reject any `schemaVersion` other than `"0.2.0"` with a message that names the
  supported version.
- **FR-5** Reject every unsupported feature (section 6) with `unsupported in v0.1: <feature>` and
  the file and key that used it.
- **FR-6** Resolve `model` / `harness` per worker through `workerDefaults` → `worker.md`, and
  per scorer through `scorerDefaults` → `scorer.md`, following OFS §4 (omitted inherits; `model`
  and `harness` are mutually exclusive; scorers do not inherit `model` from `workerDefaults`).

### Running

- **FR-7** The user starts a run by typing a task description in the panel. A command starts the
  same run with the task passed as its argument.
- **FR-8** Each run gets its own Orca workspace (a new branch and worktree) in the project.
- **FR-9** Each stage starts the Orca agent mapped from the worker's harness type, with a prompt
  composed from the worker's system prompt, the stage prompt, the task, and the previous stage's
  output.
- **FR-10** A stage ends when the host reports the agent `done`. Outcome `success` advances the
  run; any other outcome stops it and records the outcome.
- **FR-11** Unconditional transitions (`to: <stage>`, `to: end`) are followed in order. The
  plugin drives the graph.
- **FR-12** A stage writes its outputs to a file in the run's workspace; the next stage receives
  that file as input.
- **FR-13** A worker's `model`, `harness.reasoningLevel` and `runner` cannot be applied through
  the host. Each is reported as a warning on the run, never dropped silently.
- **FR-14** Run state survives a worker restart: an interrupted run resumes at the stage it was
  in, or is marked interrupted when the agent session is gone.

### Scoring

- **FR-15** Scorers that target `stages` run after the targeted stage completes, subject to
  `samplingRate` (`0` disables).
- **FR-16** The judge receives the rubric, the labels, the diff against the run's base branch and
  the stage output, and writes one JSON object with `label` and `rationale`.
- **FR-17** The plugin maps the label to its `score` and compares it with `passingScore`. A
  missing, malformed or unknown-label verdict is a failed scoring, never a pass.

### Panel

- **FR-18** A sidebar panel draws the blueprint as a flow: stages as nodes labelled with the
  stage and worker names, transitions as arrows.
- **FR-19** Node state (waiting, running, done, failed) follows the selected run live.
- **FR-20** The scorer result appears as a badge on the stage it graded; the rationale is
  readable from it.
- **FR-21** Below the flow: the list of runs, newest first, and an action that opens a run's
  workspace.
- **FR-22** The panel never edits the factory. Its only input is the task for a new run.

## 5. Non-functional requirements

- **NFR-1 Honesty.** The plugin states that it runs a subset of OFS. README carries a conformance
  table (supported, partial, unsupported). No wording suggests Warp or Orca made or endorse it.
- **NFR-2 No secrets.** No API keys. Agents and the judge run on the user's own agent CLIs.
- **NFR-3 Least capability.** The manifest requests only the capabilities section 4 needs.
- **NFR-4 Directory-ready.** `orca plugin validate .` exits 0; the plugin is free, MIT-licensed,
  ships its source, holds no binaries, and stays under 2,000 files and 50 MiB.
- **NFR-5 Tested.** Loader and run engine have scenario tests that run in CI without Orca
  running.
- **NFR-6 Local only.** No network calls of its own. Panel frames have no network at all.

## 6. Out of scope for v0.1 (rejected at load, per FR-5)

- Conditional transitions (`to` as a list with `when`), human `gates`, nested and imported scopes.
- Foreman as a reasoning agent; `spawnableBy`; child runs with isolated context.
- `automations`, `webhooks`, `runners`, `benchmarks`, model routers.
- Shared components: `imports/`, `extends`, `@<alias>/<name>` overrides.
- `secrets`, `networkPolicy`, `mcpServers`, `hooks`, `cloudProviders`, `integrations`.
- Scorers that target `workers` or `scopeMode: task`.
- Projects on SSH, WSL or runtime hosts.

`runner`, `model` and `harness.reasoningLevel` are the exception: accepted and reported as
warnings (FR-13), because nearly every published factory declares them.

## 7. Definition of done for v0.1

On the example factory in `examples/minimal-factory/`: the run command with a task creates a
workspace, completes `implement` then `review`, runs the scorer, and the panel shows the finished
flow with the scorer badge. The plugin is installable from Orca's community directory.
