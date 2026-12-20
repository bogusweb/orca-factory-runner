// FR-2: validates parsed files against the OFS v0.2.0 JSON Schemas vendored under
// vendor/ofs-schemas/, with the JSON Schema 2020-12 validator vendored under
// vendor/cfworker-json-schema/ (provenance of both in vendor/README.md).
import { readFileSync } from 'node:fs'
import { Validator } from '../../vendor/cfworker-json-schema/dist/esm/index.js'
import type { LoadError } from './types.ts'
import { formatKey } from './types.ts'

export type SchemaName = 'factory' | 'worker' | 'scorer'

// The schemas have no `$id`; their `$ref`s are relative (`common.schema.json#/$defs/...`). Each is
// registered under this base so those refs resolve. The host is reserved and is never fetched.
const SCHEMA_BASE = 'https://ofs-schemas.invalid/0.2.0/'
const SCHEMA_DIRECTORY = new URL('../../vendor/ofs-schemas/', import.meta.url)
// Schemas that the three documents reach through `$ref`.
const REFERENCED_SCHEMAS = ['common.schema.json', 'import.schema.json']

type OutputUnit = { instanceLocation: string; keyword: string; error: string }

const validators = new Map<SchemaName, Validator>()

/** Validates one document; returns no failure, or the one that best says what is wrong. */
export function validateAgainstSchema(
  schema: SchemaName,
  file: string,
  value: unknown
): LoadError | undefined {
  const result = validatorFor(schema).validate(value)
  if (result.valid) {
    return undefined
  }
  return describe(file, result.errors)
}

function validatorFor(schema: SchemaName): Validator {
  const existing = validators.get(schema)
  if (existing) {
    return existing
  }
  const name = `${schema}.schema.json`
  // Short-circuit off: with it on, `oneOf` and `not` stop early and the deepest error is lost.
  const validator = new Validator({ ...readSchema(name), $id: SCHEMA_BASE + name }, '2020-12', false)
  for (const referenced of REFERENCED_SCHEMAS) {
    validator.addSchema(readSchema(referenced), SCHEMA_BASE + referenced)
  }
  validators.set(schema, validator)
  return validator
}

function readSchema(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(name, SCHEMA_DIRECTORY), 'utf8'))
}

/**
 * The validator reports every enclosing subschema that failed; the error with the deepest
 * instance location is the one a person can act on.
 */
function describe(file: string, errors: OutputUnit[]): LoadError {
  let deepest = errors[0]
  for (const error of errors) {
    if (pathOf(error.instanceLocation).length > pathOf(deepest.instanceLocation).length) {
      deepest = error
    }
  }
  const path = pathOf(deepest.instanceLocation)
  const last = path.at(-1)
  const key = path.length > 0 ? formatKey(path) : undefined
  return { file, ...(key === undefined ? {} : { key }), code: 'schema_invalid', message: messageFor(deepest, last, errors) }
}

function messageFor(error: OutputUnit, last: string | number | undefined, all: OutputUnit[]): string {
  const parent = error.instanceLocation.slice(0, error.instanceLocation.lastIndexOf('/'))
  const nameRejected = all.some(
    (each) => each.keyword === 'propertyNames' && each.instanceLocation === parent
  )
  if (nameRejected) {
    return `the name ${JSON.stringify(last)} is not allowed here`
  }
  if (error.keyword === 'false') {
    return `${JSON.stringify(last)} is not allowed here (only keys of the OFS schema, and x- extension keys, are)`
  }
  const required = /^Instance does not have required property "(.*)"\.$/.exec(error.error)
  if (required) {
    return `${JSON.stringify(required[1])} is required here`
  }
  return error.error.replace(/^Instance /, 'Value ')
}

/** A JSON pointer fragment as the validator writes it (`#/blueprint/stages/a%20b`), as keys. */
function pathOf(instanceLocation: string): (string | number)[] {
  const pointer = instanceLocation.replace(/^#/, '')
  if (pointer === '') {
    return []
  }
  return pointer
    .slice(1)
    .split('/')
    .map((segment) => decodeURI(segment).replace(/%23/g, '#').replace(/~1/g, '/').replace(/~0/g, '~'))
    .map((segment) => (/^(0|[1-9][0-9]*)$/.test(segment) ? Number(segment) : segment))
}
