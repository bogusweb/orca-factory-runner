# Sources

The design in `docs/specification.md` rests on two upstream projects. Both move fast: read the
upstream file at the pinned commit when you implement against it, and check the current version
before a release.

Checked on 2026-12-19.

## Open Factory Spec (OFS)

- Repository: https://github.com/warpdotdev/open-factory-spec
- Pinned commit: `131a6e04ef01c287967a0470a55a9cf48b05b907` (2026-12-18), spec version **0.2.0**
- Licence: MIT

| Question | File |
| --- | --- |
| Directory layout, identity, file formats | `SPEC.md` §2, §3 |
| Versioning, `x-` extensions | `SPEC.md` §1 |
| Inheritance, `model` vs `harness` | `SPEC.md` §4 |
| `factory.yaml` rules | `SPEC.md` §5.1, `docs/factory.md` |
| Workers, foreman, `spawnableBy` | `SPEC.md` §5.2, `docs/workers.md` |
| Blueprint: stages, transitions, gates, execution model | `SPEC.md` §5.3, `docs/blueprints.md` |
| Scorers: targets, labels, `passingScore`, `samplingRate` | `SPEC.md` §5.7, `docs/scorers.md` |
| Field types and single-file constraints | `schemas/*.schema.json` (JSON Schema 2020-12) |
| Harness and model definitions | `schemas/common.schema.json` (`harnessCommon`, `modelDefault`) |
| Out of scope in v0.1, for reference | `SPEC.md` §5.4 to §5.6, §5.8, §4.1; `docs/automations.md`, `runners.md`, `webhooks.md`, `benchmarks.md` |

Complete example factories: https://github.com/warpdotdev/warp-factory-examples

Vendoring: copy `schemas/` at the pinned commit to `vendor/ofs-schemas/`, with the upstream
`LICENSE`. When the pin changes, update this file, the vendored schemas and the supported
`schemaVersion` in one pull request.

The YAML parser and the JSON Schema validator are vendored as well, under `vendor/`;
`vendor/README.md` records each one's upstream, release, npm integrity and licence.

The v0.1 revision of the spec lives at commit `a2e08ab586c0c962b19a74cec89781c8bd6f88fa` and uses
`schemaVersion: "0.1"`. This plugin does not load it.

## Orca plugin platform

- Repository: https://github.com/stablyai/orca
- Read at commit: `45d40dc55e8ae4dc8aeea70992bcb63ac1174f30`, host API **1.10** (`"pluginApi": 1`)
- Status: plugins are in Alpha. Stable: manifest format 2, capability names, execution profiles,
  host API 1. Experimental: the worker process model (Node version, lifecycle) and the
  `agent.status.changed` payload (`paneKey`).

All paths are under `docs/reference/`:

| Question | File |
| --- | --- |
| Writing a plugin, worker `activate(orca)`, commands, events, panels, limits | `plugin-authoring.md` |
| Every host method: params, result, capability, surface | `plugin-host-api.md` |
| Event payloads (`agent.status.changed`) | `plugin-host-api.md`, section Events |
| Manifest fields, capabilities, `contributes.*` | `plugin-manifest.md` |
| Components panels, `orca/testing` (`mountWorker`, `mockHost`) | `plugin-declarative-ui.md` |
| Sandboxed frames | `plugin-isolated-frames.md` |
| Theme tokens for the panel | `plugin-theme-tokens.md` |
| Directory rules: free, source available, no binaries | `plugin-listing-policy.md` |
| Catalog format | `plugin-catalog.md` |

Starting point for the code: `examples/plugins/hello-worker-panel/` (a TSX panel with its own
worker, a shared `src/protocol.ts`, storage, settings and agent events).

Host methods this plugin calls, with the capability each needs and the host API minor it arrived
in. Read from `plugin-host-api.md` and the `Capability` table of `plugin-manifest.md` at the commit
above, and compared with `main` on 2026-12-19 (no difference):

| Host method or event | Capability | Host API |
| --- | --- | --- |
| `project.list` | `workspace:read` | 1.7 |
| `workspace.list` (`includeStatus`: 1.7) | `workspace:read` | 1.3 |
| `workspace.create` | `workspace:create`, plus `agent:launch` for its `agent` | 1.8 |
| `workspace.open` | `workspace:write` | 1.3 |
| `agent.launch` | `agent:launch` | 1.3 |
| `terminal.read` | `terminal:read` | 1.3 |
| `storage.get`, `storage.set`, `storage.delete`, `storage.keys` | `storage:own` | 1.0 |
| `settings.get`, `settings.set` | `settings:own` | 1.0 |
| event `agent.status.changed` | `agent:read` | |

`engines.orca` is `>=1.4.259`: the first release with host API 1.8, and so with the
`workspace:create` capability. Every other field and capability the manifest uses is older.

Directory and listing pages:

- How to list a plugin: https://orca.dev/plugins/add
- This plugin's listing, once published: https://orca.dev/plugins/bogusweb/orca-factory-runner

## Background

- Warp, announcement of the Open Factory Spec:
  https://www.warp.dev/blog/introducing-the-open-factory-spec-an-open-specification-for-software-factories
- Warp, "factory as code": https://www.warp.dev/blog/software-factory-as-code
- Warp Factories documentation (the reference runtime's behaviour): https://docs.warp.dev/factories/

Warp Factories is the only runtime the spec repository names. Where the spec leaves behaviour to
the runtime (how a sandbox starts, how a task reaches it), this plugin's answer is in
`docs/specification.md`, not in the spec.
