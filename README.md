# orca-factory-runner

An [Orca](https://github.com/stablyai/orca) plugin that runs a subset of the
[Open Factory Spec](https://github.com/warpdotdev/open-factory-spec) (v0.2.0) on your own
machine: it reads a factory definition from a project, drives a task through the blueprint's
stages on your Orca agents, grades the result with a scorer, and shows the run as a flow.

**Status: in development. Nothing is released yet.** The first version is planned for
2026-12-27.

This is an independent project. It is not made or endorsed by Warp or by the Orca team, and it
does not claim full conformance with the specification.

## Documentation

- [Requirements](docs/requirements.md): what v0.1 does and what it refuses.
- [Specification](docs/specification.md): the design.
- [Sources](docs/sources.md): the upstream documents, pinned.
- [AGENTS.md](AGENTS.md): working rules for coding agents.

Work is tracked in the repository's issues, #1 to #9.

## Licence

MIT (the licence file arrives with issue #1).
