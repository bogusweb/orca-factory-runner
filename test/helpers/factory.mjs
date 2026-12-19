// Builds test factories as small mutations of examples/minimal-factory/ in a temporary directory.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after } from 'node:test'
import { loadFactory } from '../../src/ofs/load.ts'

export const EXAMPLE = fileURLToPath(new URL('../../examples/minimal-factory/', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'ofs-test-'))
let count = 0
after(() => rmSync(scratch, { recursive: true, force: true }))

/**
 * A copy of the example factory with `edits` applied, keyed by path relative to the root: a string
 * replaces the file, a function maps its text, `null` deletes it. Returns the root.
 */
export function factoryWith(edits = {}) {
  const root = join(scratch, `factory-${++count}`)
  cpSync(EXAMPLE, root, { recursive: true })
  for (const [file, edit] of Object.entries(edits)) {
    const path = join(root, file)
    if (edit === null) {
      rmSync(path, { recursive: true, force: true })
      continue
    }
    mkdirSync(dirname(path), { recursive: true })
    const text = typeof edit === 'function' ? edit(readFileSync(path, 'utf8')) : edit
    writeFileSync(path, text)
  }
  return root
}

/** A text edit that must find `from`, so a test never passes because its mutation missed. */
export function replace(from, to) {
  return (text) => {
    assert.ok(text.includes(from), `the mutation expects ${JSON.stringify(from)} in the file`)
    return text.replace(from, to)
  }
}

/** Appends lines to a YAML file or a frontmatter block (before its closing fence). */
export function addToFrontmatter(lines) {
  return (text) => {
    const close = text.indexOf('\n---', 3)
    return `${text.slice(0, close)}\n${lines}${text.slice(close)}`
  }
}

export function load(edits, options) {
  return loadFactory(factoryWith(edits), options)
}

/** Loads a factory that must fail, and returns its failures. */
export function failures(edits, options) {
  const result = load(edits, options)
  assert.equal(result.ok, false, `expected the factory to fail loading, got ${JSON.stringify(result)}`)
  for (const failure of result.errors) {
    assertFailureShape(failure)
  }
  return result.errors
}

/** Loads a factory that must load, and returns the effective factory. */
export function loaded(edits, options) {
  const result = load(edits, options)
  assert.equal(result.ok, true, `expected the factory to load, got ${JSON.stringify(result)}`)
  return result.factory
}

const CODES = ['schema_invalid', 'unsupported_version', 'unsupported_feature', 'rule_violation', 'not_found']

export function assertFailureShape(failure) {
  for (const key of Object.keys(failure)) {
    assert.ok(['file', 'key', 'code', 'message'].includes(key), `unexpected failure field ${key}`)
  }
  assert.equal(typeof failure.file, 'string')
  assert.ok(failure.key === undefined || typeof failure.key === 'string')
  assert.ok(CODES.includes(failure.code), `unknown code ${failure.code}`)
  assert.equal(typeof failure.message, 'string')
  assert.ok(failure.message.length > 0)
}

/** Asserts exactly one failure, matching `expected` field by field (`message` may be a RegExp). */
export function assertOnlyFailure(errors, expected) {
  assert.equal(errors.length, 1, `expected one failure, got ${JSON.stringify(errors, null, 2)}`)
  const [failure] = errors
  for (const [field, value] of Object.entries(expected)) {
    if (value instanceof RegExp) {
      assert.match(failure[field], value)
    } else {
      assert.equal(failure[field], value, `${field} of ${JSON.stringify(failure)}`)
    }
  }
  return failure
}

/** Appends top-level YAML to factory.yaml. */
export function append(lines) {
  return (text) => `${text.trimEnd()}\n${lines}\n`
}
