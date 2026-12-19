# orca-factory-runner

An Orca plugin that runs a subset of the Open Factory Spec (OFS) v0.2.0 on the local machine:
it reads a factory tree from a project, drives one task through the blueprint's stages on Orca
agents, grades the result with an OFS scorer, and shows the run as a flow in a sidebar panel.

## Read before you write code

- `docs/requirements.md`: what v0.1 must do, what it must refuse, and the definition of done.
- `docs/specification.md`: the design. Run lifecycle, how each OFS concept maps to an Orca host
  call, prompt composition, storage, panel protocol, errors.
- `docs/sources.md`: the upstream documents this design rests on, pinned to commits, and which
  file answers which question. Read the upstream file itself whenever you touch a host call, the
  manifest, or an OFS rule. This repository caches only what the design depends on.

## Work order

Work comes from the GitHub issues of this repository, #1 to #9, in order. Each issue lists its
acceptance criteria and the issues that block it. One issue is one branch and one pull request;
the pull request body names the issue and quotes each acceptance criterion with how it was met.

An issue is done when every acceptance criterion is demonstrated by a test or a command whose
output is in the pull request. "Implemented" without that evidence is not done.

## Rules that are not obvious from the code

- **Refuse, never approximate.** A factory that uses anything outside the supported subset fails
  loading with `unsupported in v0.1: <feature>`. A field the plugin cannot honour (a worker's
  `model`, `harness.reasoningLevel`, `runner`) is reported as a visible warning on the run.
- **Pin the spec.** Only `schemaVersion: "0.2.0"` loads. The JSON Schemas are vendored under
  `vendor/ofs-schemas/` from the commit named in `docs/sources.md`; update them only together
  with that file.
- **Call the host by literal name.** Write `orca.host.call('workspace.create', …)` with a string
  literal. `orca plugin validate` scans for literal names and the directory rejects a plugin that
  calls a method the latest Orca release lacks.
- **Keep the worker restartable.** Orca may stop the worker at any time. Persist run state to
  plugin storage after every transition and rebuild in-memory state from it in `activate`.
- **Local projects only.** The worker always runs on the desktop machine. Accept a project only
  when its `hostId` is `local`.
- **Source ships.** The directory rejects binaries and obfuscated code. Bundled dependencies are
  fine when their source is in the repository.

## Verify before you say it works

```sh
npm test                        # tests under test/: plain Node, no Orca needed
orca plugin test .              # every *.test.* file, including those that import orca/testing
orca plugin validate .          # exit 0 required
orca plugin dev watch . --check # loads the plugin and re-checks on every change
```

Run all four before every pull request. Only `npm test` runs on a machine without Orca (a cloud
session, for example): there, say in the pull request which of the other three were not run, and
never report them as passed.

`npm test` needs Node 22.18 or later: the tests import the TypeScript modules under `src/` with
Node's built-in type stripping, so those modules use only erasable syntax (no `enum`, no
`namespace`, no parameter properties), import types with `import type`, and name relative imports
with their `.ts` extension.

A test under `test/` is a `.test.mjs` file that must not import `orca` or `orca/testing`, so that
plain Node runs it. A test that needs Orca's testing kit sits beside the file it tests
(`src/panel.test.tsx`, `worker/main.test.mjs`).
