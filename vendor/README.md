# Vendored code

Orca loads a plugin without a bundler and does not install its `node_modules`, so third-party code
ships inside the plugin as plain files (Orca: `plugin-authoring.md`, "copy the package's ESM files
into the plugin and import them by a relative path"). Every file here is an unmodified copy of a
published release; nothing is minified or obfuscated, and the source of each is in this folder.

Only `src/ofs/yaml.ts` imports `yaml/`, and only `src/ofs/schema.ts` imports
`cfworker-json-schema/` and reads `ofs-schemas/`.

## `ofs-schemas/`: Open Factory Spec JSON Schemas

| | |
| --- | --- |
| Upstream | https://github.com/warpdotdev/open-factory-spec |
| Version | spec 0.2.0, commit `131a6e04ef01c287967a0470a55a9cf48b05b907` (the pin in `docs/sources.md`) |
| Copied | `schemas/*.schema.json` and `LICENSE` |
| Licence | MIT, Copyright (c) 2026 Warp |

The loader validates `factory.yaml`, `worker.md` and `scorer.md` against `factory`, `worker` and
`scorer`; those reach `common` and `import` through `$ref`. The other schemas are kept so that the
folder is the upstream folder, whole. Update them only together with `docs/sources.md` and the
supported `schemaVersion` (AGENTS.md, "Pin the spec").

## `yaml/`: YAML parser

| | |
| --- | --- |
| Upstream | https://github.com/eemeli/yaml, documented at https://eemeli.org/yaml/ |
| Version | 2.9.1 (latest stable on 2026-12-19), tag `v2.9.1`, commit `1440ecd3d1bff41e4ac399f8f6839e810328bd16` |
| npm | `yaml@2.9.1`, integrity `sha512-3NxN8+78OdzbT7C/WjGsyfPAtJaN3FNDsWxv7Y7mcDsT/oOmgW8BpyQQFFBnvZE3j9Y2Sdz1ULFLezL7Eb2yFw==` |
| Copied | `browser/` (the package's ESM build), `package.json`, `LICENSE` |
| Licence | ISC, Copyright Eemeli Aro |
| Dependencies | none |

Used with `uniqueKeys: true`, so a duplicate mapping key is an error, as OFS §3 requires.

## `cfworker-json-schema/`: JSON Schema 2020-12 validator

| | |
| --- | --- |
| Upstream | https://github.com/cfworker/cfworker, package `packages/json-schema` |
| Version | 4.1.9 (latest on 2026-12-19), tag `@cfworker/json-schema@4.1.9`, commit `b9555653457eb36d68d417a78cacff6ff140eb17` |
| npm | `@cfworker/json-schema@4.1.9`, integrity `sha512-H7IlKgkw7PsiKYpvVEPPZgQAv7kEKuobC4LWVdOW3REgcedGVx214jIwIOWlLSIrKl7497rUlr8upIZG5YqPRQ==`, with an SLSA provenance attestation |
| Copied | `dist/esm/` (compiled JavaScript with its type declarations and source maps), `src/` (the TypeScript source), `package.json`, `README.md`, and the repository's `LICENSE.md` and `THIRD_PARTY_NOTICES.md` |
| Licence | MIT, Copyright (c) 2020 Jeremy Danyow; notices for code it adapts are in `THIRD_PARTY_NOTICES.md` |
| Dependencies | none |

It interprets schemas at run time (no generated code, no `eval`), supports drafts 4, 7, 2019-09 and
2020-12, and is tested against the JSON-Schema-Test-Suite.

## How these copies were made and checked

1. Install commands taken from each upstream README: `npm install yaml` (the README of the
   `v2.9.1` tag; the default branch documents the `next` pre-release) and the import path
   `@cfworker/json-schema` from the package README.
2. `npm install --ignore-scripts --save-exact yaml@2.9.1 @cfworker/json-schema@4.1.9` in an empty
   folder outside the repository.
3. The npm registry signature of each tarball was verified against the registry's published keys
   (`https://registry.npmjs.org/-/npm/v1/keys`).
4. `@cfworker/json-schema`'s `src/` in the tarball is identical to `packages/json-schema/src` at the
   upstream tag; `yaml`'s `LICENSE` is identical to the one at its tag.
5. The folders above were copied byte for byte (`diff -r` against the installed packages is empty).

To update: repeat these steps for the new release, replace the folder, and update this file.
