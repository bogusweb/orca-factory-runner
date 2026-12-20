# Specification (v0.1)

How the plugin meets `docs/requirements.md`. Requirement IDs (FR-n, NFR-n) refer to that file.
Upstream facts are cited as `OFS §n` (the Open Factory Spec) and `Orca: <file>` (Orca's plugin
documentation); `docs/sources.md` pins both to commits.

## 1. Shape of the plugin

One Orca plugin, execution profile `trusted-worker`:

| Part | Runs in | Does |
| --- | --- | --- |
| Worker (`main`) | A Node process Orca starts and may stop at any time | Loads factories, drives runs, calls the host, owns all state |
| Panel | A sandboxed frame in the right sidebar, no Node, no file system, no network | Draws the flow and the run list from what the worker sends |

The panel never calls the host for run logic. It asks the worker (`plugin.request`) and listens
for the worker's posts (`plugin.on`). All state lives in the worker and in plugin storage.

### Manifest

```jsonc
{
  "manifestVersion": 2,
  "execution": "trusted-worker",
  "id": "factory-runner",
  "engines": { "orca": ">=1.4.259" }, // the first release with workspace:create
  "pluginApi": 1,
  "main": "worker/main.mjs",
  "contributes": {
    "panels":   [{ "id": "runs", "title": "Factory", "entry": "src/panel.tsx", "ui": "components" }],
    "commands": [ /* ofs.run, ofs.validate; see section 7 */ ],
    "events":   [{ "on": "agent.status.changed" }]
  },
  "capabilities": [
    { "kind": "workspace:read" },   // project.list, workspace.list
    { "kind": "workspace:create" }, // workspace.create
    { "kind": "workspace:write" },  // workspace.open
    { "kind": "agent:launch" },     // agent.launch, and agent on workspace.create
    { "kind": "agent:read" },       // agent.status.changed
    { "kind": "terminal:read" },    // terminal.read
    { "kind": "storage:own" },
    { "kind": "settings:own" }
  ]
}
```

Take the exact `contributes.commands` shape and any field not shown here from the scaffold
(`orca plugin create <dir> --template worker-panel`) and `Orca: plugin-manifest.md`. The scaffold
puts its worker at `src/worker.ts`; this plugin keeps it at `worker/main.mjs`. `engines.orca` must
reach the newest release any used field, capability or host method needs. Worker events arrive
only when listed in `contributes.events`. A command, an event or a setting is added to the
manifest by the issue that first handles it, so the manifest never declares what the worker does
not answer.

### Source layout

```text
orca-plugin.json
worker/main.mjs            # activate(orca): wires commands, events, panel handlers
src/
  protocol.ts              # request and event types shared by worker and panel
  ofs/load.ts              # read + parse the factory tree            (FR-1)
  ofs/validate.ts          # schemas, cross-file rules, subset check  (FR-2..FR-5)
  ofs/resolve.ts           # inheritance of model / harness           (FR-6)
  ofs/schema.ts, yaml.ts   # the only users of the vendored validator and YAML parser
  ofs/agents.ts            # harness type -> Orca agent kind          (2.1)
  ofs/types.ts             # EffectiveFactory, failures, warnings
  run/engine.ts            # the run state machine                    (FR-7..FR-14)
  run/prompt.ts            # prompt composition                       (FR-9, FR-16)
  run/store.ts             # persistence in plugin storage            (FR-14)
  score/judge.ts           # scorer execution                         (FR-15..FR-17)
  panel.tsx, flow.tsx      # the panel                                (FR-18..FR-22)
vendor/ofs-schemas/        # JSON Schemas copied from OFS at the pinned commit
vendor/yaml/, vendor/cfworker-json-schema/   # the two libraries; provenance in vendor/README.md
examples/minimal-factory/  # the factory used by tests and the demo
```

`src/ofs/*`, `src/run/prompt.ts` and the pure parts of `src/run/engine.ts` take data in and
return data out, with no `orca` import, so they are tested without Orca (NFR-5). Orca transpiles
TypeScript in the plugin folder as Node loads it; third-party dependencies (a YAML parser, a JSON
Schema 2020-12 validator) are bundled, with their source in the repository.

## 2. Loading a factory

### Where the tree is

The factory root is the directory of `factory.yaml`. v0.1 looks in the project root (the `path`
of the `project.list` row), then in the directory named by the plugin setting `factoryPath`
(relative to the project root). A project without a factory is not an error: the panel says so
and the run command is refused.

### Pipeline

1. **Read.** YAML files are single mappings; duplicate keys are rejected. `worker.md` and
   `scorer.md` are a `---` fenced YAML frontmatter followed by a raw body; an empty frontmatter is
   `{}`; line endings are normalised to LF (OFS §3). Do not follow symlinks.
2. **Schema.** Validate `factory.yaml`, each worker's frontmatter and each scorer's frontmatter
   against the vendored schema for `schemaVersion` `"0.2.0"`. Core objects reject unknown keys
   except `x-` extensions (OFS §1).
3. **Subset.** Walk the parsed tree for every feature in requirements section 6 and fail with
   `unsupported in v0.1: <feature>` plus file and key. This runs after the schema step so that an
   invalid file is reported as invalid, not as unsupported. Two more cases fail here because v0.1
   cannot run them: a factory without a `blueprint`, and a stage or blueprint `worker` that is a
   shared worker reference (`<alias>/<name>`). An empty list or map (`secrets: []`,
   `mcpServers: {}`) only clears an inherited value and is accepted; `networkPolicy: {}` denies
   egress, so any non-null `networkPolicy` fails.
   Each step runs only when the one before it passed; within a step every failure is reported.
   The version is checked before the schemas, since OFS §1 selects the schema by version.
4. **Cross-file.** The rules of FR-3.
5. **Resolve.** Produce the effective factory used by the engine:

```ts
type EffectiveFactory = {
  name: string
  workers: Record<string, EffectiveWorker>
  stages: Stage[]                 // the path from start to end, then any stage it does not reach
  scorers: EffectiveScorer[]
  warnings: Warning[]             // FR-13
}
type EffectiveWorker = {
  name: string                    // directory name; identity is path-derived (OFS §2)
  role: string                    // workerRole, default 'custom'
  systemPrompt: string            // worker.md body
  agent: string                   // Orca agent kind, see 2.1
  declared: { harnessType?: string; model?: string; reasoningLevel?: string; runner?: string }
}
type Stage = { name: string; worker: string; prompt: string; inputs?: string; outputs?: string; to: string /* stage name or 'end' */ }
type EffectiveScorer = { slug: string; name: string; stages: string[]; labels: { value: string; score: number; description?: string }[]; passingScore: number; samplingRate: number; rubric: string; declared: { model?: string; runner?: string } }
```

Every failure (`LoadError`) carries `{ file, key?, code, message }`. Codes: `schema_invalid`,
`unsupported_version`, `unsupported_feature`, `rule_violation`, `not_found`. `file` is relative to
the factory root; `key` is the path inside that file, as `blueprint.stages.implement.to` or
`labels[1].value`. Every `Warning` carries `{ file, key, code, message }`, with the codes of 2.1,
once per declaration however many workers inherit it.

### 2.1 Model and harness

OFS lets a worker name either `model: <id>` (shorthand for the runtime's default harness) or
`harness: { type, model, reasoningLevel?, auth? }`; the two are mutually exclusive, and omitted
fields inherit from `workerDefaults` (OFS §4).

Orca's `agent.launch` and `workspace.create` take an agent kind and a prompt, and no model. So:

| OFS input | Plugin behaviour |
| --- | --- |
| `harness.type` | Mapped to an Orca agent kind: `claude-code` → `claude`, `codex` → `codex`, `gemini` → `gemini`, `pi` → `pi`. An unmapped type fails loading (`unsupported_feature`), naming the type. |
| `model: <id>` shorthand, no harness | Agent kind comes from the plugin setting `defaultAgent` (default `claude`). |
| `model`, `harness.model`, `harness.reasoningLevel` | Warning `model_not_applied`: the agent uses the model configured in the user's own CLI. |
| `runner` | Warning `runner_not_applied`: the run uses a local worktree. |
| `harness.auth`, `model: router:…` | Rejected as unsupported. |

The mapping table lives in one module so a new harness is a one-line change.

## 3. Runs

### State

```ts
type Run = {
  id: string                      // time-sortable
  projectId: string
  task: string
  workspaceId?: string
  baseBranch?: string
  status: 'pending' | 'running' | 'scoring' | 'succeeded' | 'failed' | 'interrupted'
  stages: Record<string, {
    status: 'waiting' | 'running' | 'done' | 'failed'
    terminalId?: string
    outcome?: string              // mainAgent.outcome
    startedAt?: number; endedAt?: number
  }>
  current?: string                // stage name
  scores: { scorer: string; stage: string; label?: string; score?: number; passed: boolean; rationale?: string; error?: string }[]
  warnings: Warning[]
  error?: { code: string; message: string }
}
```

### Lifecycle

```text
ofs.run(task)
  → load factory            fail → refuse, show errors, create nothing
  → workspace.create        new branch + worktree, first stage's agent and prompt
  → stage running
      agent.status.changed(done, success)   → stage done
          → scorer for this stage?  → scoring → record verdict
          → to: <next>   → agent.launch in the same workspace → stage running
          → to: end      → run succeeded
      agent.status.changed(done, other)     → stage failed → run failed
```

- **Start.** The first stage starts through `workspace.create({ projectId, name, agent, prompt })`
  so that Orca's own workspace setup has run before the agent starts. Refuse a project whose
  `hostId` is not `local`.
- **Later stages.** `agent.launch({ workspaceId, agent, prompt })` opens a new terminal in the
  run's workspace. Every stage gets its own agent session, including consecutive stages of the
  same worker. This deviates from OFS §5.3, where same-worker stages share one session; it is
  listed in the conformance table.
- **Completion.** Match `agent.status.changed` to a stage by `terminalId`. Act only when
  `mainAgent.state` is `done`: outcome `success` completes the stage, any other outcome fails it
  and is stored. `blocked` and `waiting` mean the agent needs the person; the panel shows that and
  the engine waits. Handle a repeated `done` for the same terminal idempotently.
  Two observations from Orca 1.4.312 with Claude Code (issue #3): the agent reports `done` with no
  outcome before it takes its prompt, so a `done` counts only after the stage's agent reported
  `working`; and its real `done` carries no outcome either. A missing outcome is read as
  `unconfirmed`, and an `unconfirmed` stage counts as done when its output file
  (`.ofs/runs/<run-id>/<stage>.md`) exists, recorded as `confirmedBy: 'output'`; without the file
  it fails. Any other outcome than `success` fails the stage.
- **Workspace ids.** `workspace.create` may answer with an id `workspace.list` does not use, so the
  run also keeps the list row's id and path (found by the workspace name `ofs-<run-id>`) and
  reconciliation matches on any of them.
- **Driving the graph.** The plugin follows `to` itself. OFS has the foreman agent drive the
  scope and judge transitions; v0.1 supports only unconditional edges, so there is nothing to
  judge. This is the second listed deviation.
- **Restart.** Persist the run after every transition. In `activate`, load unfinished runs and
  reconcile each running stage with `workspace.list({ includeStatus: true })`: workspace gone →
  `interrupted`; otherwise keep waiting for the next event. The worker restarts on the next
  command, event or panel request, so a stage that finishes while it is stopped is picked up by
  that event.

### Stage outputs

The stage prompt tells the agent to write its result to
`.ofs/runs/<run-id>/<stage>.md` inside the workspace before finishing. The worker reads that file
with Node (`path` comes from `workspace.list`) and passes it to the next stage. A missing file
after a successful outcome is not a failure: the next stage is told no output was written, and
the run carries a warning.

### Prompt composition

One function, pure, snapshot-tested:

```text
<worker.md body>

## Stage: <stage name>
<stage prompt>

## Task
<task typed by the user>

## Input from the previous stage            (omitted for the first stage)
<contents of the previous stage's output file, or "none was written">

## Output
Expected: <stage.outputs, when declared>
Before you finish, write your result to .ofs/runs/<run-id>/<stage>.md
```

## 4. Scoring

For each scorer whose `stages` contains the completed stage: draw against `samplingRate`
(100 always, 0 never); if selected, set the run to `scoring` and start the judge with
`agent.launch` in the same workspace, using the `defaultAgent` setting.

The judge prompt contains the rubric (scorer body), the labels with their descriptions, the diff
of the workspace against the run's base branch (the worker runs `git diff` in the workspace
path), the stage output file, and at most the last lines of the stage terminal from
`terminal.read` (capped at 2,000 lines by the host; treat it as supporting evidence). It ends
with the instruction to write exactly one JSON object to
`.ofs/runs/<run-id>/scores/<scorer-slug>.json`:

```json
{ "label": "<one of the label values>", "rationale": "<short text>" }
```

When the judge is `done`: read and parse the file; the label must be one of the scorer's values.
`score` is that label's score; `passed` is `score >= passingScore`. A missing file, invalid JSON,
an unknown label or a judge outcome other than `success` records `passed: false` with `error`
set (FR-17). A failed scoring does not fail the run; it is shown on the stage.

## 5. Storage

Plugin storage (`storage:own`) holds JSON values by key:

| Key | Value |
| --- | --- |
| `runs:index` | Run ids, newest first, capped at 200; older runs are dropped |
| `run:<id>` | One `Run` |

Write `run:<id>` before `runs:index` when creating, and the index first when deleting, so a crash
never leaves an index entry without a run.

Settings (`settings:own`): `factoryPath` (string, default empty), `defaultAgent` (string, default
`claude`).

## 6. Panel

Protocol, declared once in `src/protocol.ts`:

| Direction | Name | Payload |
| --- | --- | --- |
| panel → worker | `factory.get` | `{ projectId? }` → `{ factory?: FlowModel; errors: LoadError[]; warnings: Warning[] }` |
| panel → worker | `runs.start` | `{ task }` → `{ id }` or the load errors |
| panel → worker | `runs.list` | `{}` → `Run[]` (summaries) |
| panel → worker | `runs.get` | `{ id }` → `Run` |
| panel → worker | `runs.openWorkspace` | `{ id }` → `{ opened: boolean }` |
| worker → panel | `run.changed` | `{ id }` (the panel re-reads the run) |

`FlowModel` is `{ nodes: { id, label, worker }[]; edges: { from, to }[] }` with `start` and `end`
as nodes. v0.1 blueprints are linear, so the layout is one row; keep layout in its own function
so a branching layout can replace it when conditional transitions arrive. Node state comes from
the selected run. State is carried by text and shape as well as colour. Posts are limited to 200
per 10 seconds and 256 KiB each, which is why `run.changed` carries only the id.

## 7. Commands

| Command | Does |
| --- | --- |
| `ofs.run` | Takes `{ task }` as its argument, validates the factory, starts a run in the focused workspace's project. Same code path as the panel's `runs.start` |
| `ofs.validate` | Loads the factory and reports errors and warnings without starting anything |

A worker command receives its arguments as `orca.commands.register(id, (args) => …)`, but no
Orca CLI passes arguments to a plugin command (checked on 1.4.312). So each command's function is
also a panel request: `runs.start` for `ofs.run` and `factory.validate` for `ofs.validate`, plus
`runs.get`; from a terminal, `orca plugin dev request . runs.start --data '{"task":"…"}'`.
`projectId` is the id `project.list` gives (on 1.4.312 the repository's UUID, not the
`github:<owner>/<repo>` id `orca project list` prints); without it the focused workspace's
project is used.

## 8. Errors

- Host calls reject with a `code`. Treat `unavailable` (Orca stopped) as "stop quietly, state is
  already persisted". Any other rejection fails the current stage with the code and message.
- Catch every rejection, including in background code: an unhandled one ends the worker.
- Nothing is retried automatically in v0.1. A failed run stays failed; the user starts a new one.

## 9. Testing

| Level | What | How |
| --- | --- | --- |
| Unit | Loader, subset check, resolution, prompt composition, verdict parsing | Fixture factories under `test/fixtures/`, no Orca |
| Scenario | The run engine against a scripted host | `mountWorker` and `mockHost` from `orca/testing`: feed `agent.status.changed` events, assert host calls and stored runs |
| Golden | 5 to 8 named scenarios that must never regress | Same harness, run in CI: happy path, failed stage, missing output, bad verdict, sampling 0, restart mid-run, unsupported factory, wrong version |
| Manual | One real run on `examples/minimal-factory/` | `orca plugin dev watch .`, then `orca plugin shot` for the panel |

Confirm the exact `orca/testing` API in `Orca: plugin-declarative-ui.md` before writing the
scenario harness.

`npm test` runs the tests under `test/` in plain Node, with no Orca. `orca plugin test .` runs
every `*.test.*` file in the plugin, including the ones that import `orca/testing`; that kit ships
only with Orca.

## 10. Conformance (the table README must carry)

| OFS area | v0.1 |
| --- | --- |
| `factory.yaml` core, `workerDefaults`, `scorerDefaults` | Supported |
| Workers: prompt, `workerRole`, `harness.type` | Supported |
| Workers: `model`, `reasoningLevel`, `runner` | Accepted, not applied (warning) |
| Blueprint: leaf stages, unconditional `to` | Supported; the plugin drives the graph, one session per stage |
| Blueprint: conditional `to`, gates, nested or imported scopes | Rejected |
| Scorers targeting `stages` | Supported, judged by a local agent |
| Scorers targeting `workers` or the task | Rejected |
| Automations, webhooks, runners, benchmarks, routers | Rejected |
| Shared components (`imports`, `extends`) | Rejected |
| Secrets, network policy, MCP servers, hooks | Rejected |

## 11. After v0.1

In the order they unlock the most: conditional transitions with the foreman as judge, human
gates, automations (Orca has `automation.create`), benchmarks with `configurations` to compare
agents, a flow editor.
