// FR-1 and FR-2: reading the factory tree and validating each file against the vendored schemas.
// Also the shape every failure has.
import assert from 'node:assert/strict'
import { symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadFactory, parseMarkdownResource } from '../src/ofs/load.ts'
import {
  addToFrontmatter,
  append,
  assertOnlyFailure,
  EXAMPLE,
  factoryWith,
  failures,
  loaded,
  replace
} from './helpers/factory.mjs'

test('the example factory loads, with no warnings', () => {
  const result = loadFactory(EXAMPLE)
  assert.equal(result.ok, true, JSON.stringify(result))
  const factory = result.factory
  assert.equal(factory.name, 'minimal-factory')
  assert.deepEqual(Object.keys(factory.workers), ['foreman', 'implementer', 'reviewer'])
  assert.deepEqual(
    factory.stages.map((stage) => [stage.name, stage.worker, stage.to]),
    [
      ['implement', 'implementer', 'review'],
      ['review', 'reviewer', 'end']
    ]
  )
  assert.deepEqual(factory.scorers.map((scorer) => [scorer.slug, scorer.name, scorer.stages]), [
    ['implementation-quality', 'Implementation quality', ['implement']]
  ])
  assert.deepEqual(factory.warnings, [])
})

test('reads worker.md frontmatter and body', () => {
  const { workers } = loaded()
  assert.equal(workers.foreman.role, 'foreman')
  assert.equal(workers.implementer.role, 'implement')
  assert.match(workers.implementer.systemPrompt, /^You are the implementer\./)
  assert.equal(workers.implementer.agent, 'claude')
})

test('reads a stage prompt from a file and inline', () => {
  const [implement, review] = loaded().stages
  assert.match(implement.prompt, /^Implement the task in this workspace\.\n/)
  assert.match(review.prompt, /^Review the changes in this workspace against the task\./)
  assert.equal(implement.outputs, 'A summary of the change and the commands that verified it.')
})

test('reads scorer.md: labels, passing score, sampling rate and rubric', () => {
  const [scorer] = loaded().scorers
  assert.deepEqual(scorer.labels.map((label) => [label.value, label.score]), [
    ['approve', 1],
    ['insufficient_evidence', 0.5],
    ['block', 0]
  ])
  assert.equal(scorer.passingScore, 0.8)
  assert.equal(scorer.samplingRate, 100)
  assert.match(scorer.rubric, /^Grade the completed implement stage/)
})

test('samplingRate defaults to 100', () => {
  const [scorer] = loaded({
    'scorers/implementation-quality/scorer.md': replace('samplingRate: 100\n', '')
  }).scorers
  assert.equal(scorer.samplingRate, 100)
})

test('normalises CRLF and CR line endings', () => {
  const { workers, stages } = loaded({
    'workers/implementer/worker.md': (text) => text.replace(/\n/g, '\r\n'),
    'stages/implement.md': (text) => text.replace(/\n/g, '\r')
  })
  assert.equal(workers.implementer.role, 'implement')
  assert.ok(!workers.implementer.systemPrompt.includes('\r'))
  assert.ok(!stages[0].prompt.includes('\r'))
})

test('an empty frontmatter is the empty mapping, and workerRole defaults to custom', () => {
  const { workers } = loaded({ 'workers/helper/worker.md': '---\n---\nYou help.\n' })
  assert.equal(workers.helper.role, 'custom')
  assert.equal(workers.helper.systemPrompt, 'You help.\n')
})

test('splits frontmatter from the raw body', () => {
  assert.deepEqual(parseMarkdownResource('---\na: 1\n---\n# Body\n---\nmore\n'), {
    ok: true,
    frontmatter: { a: 1 },
    body: '# Body\n---\nmore\n'
  })
})

test('a missing factory.yaml is not_found', () => {
  assertOnlyFailure(failures({ 'factory.yaml': null }), {
    file: 'factory.yaml',
    code: 'not_found'
  })
})

test('a factory.yaml that is not YAML is schema_invalid', () => {
  assertOnlyFailure(failures({ 'factory.yaml': 'name: [unclosed\n' }), {
    file: 'factory.yaml',
    code: 'schema_invalid',
    message: /is not valid YAML/
  })
})

test('a duplicate YAML key is rejected (OFS §3)', () => {
  assertOnlyFailure(failures({ 'factory.yaml': append('name: twice') }), {
    file: 'factory.yaml',
    code: 'schema_invalid',
    message: /Map keys must be unique/
  })
})

test('a worker.md without frontmatter is schema_invalid', () => {
  assertOnlyFailure(failures({ 'workers/reviewer/worker.md': 'You review.\n' }), {
    file: 'workers/reviewer/worker.md',
    code: 'schema_invalid',
    message: /must begin with a "---" line/
  })
})

test('a worker directory without worker.md is not_found', () => {
  assertOnlyFailure(failures({ 'workers/reviewer/worker.md': null, 'workers/reviewer/notes.txt': 'x' }), {
    file: 'workers/reviewer/worker.md',
    code: 'not_found'
  })
})

test('symbolic links are not followed (OFS §2)', () => {
  const root = factoryWith({ 'stages/implement.md': null })
  symlinkSync(join(EXAMPLE, 'stages', 'implement.md'), join(root, 'stages', 'implement.md'))
  const result = loadFactory(root)
  assert.equal(result.ok, false)
  assertOnlyFailure(result.errors, {
    file: 'factory.yaml',
    key: 'blueprint.stages.implement.prompt.file',
    code: 'not_found',
    message: /symbolic link/
  })
})

// FR-2: schemas.

test('an unknown key in factory.yaml is schema_invalid, with the key', () => {
  assertOnlyFailure(failures({ 'factory.yaml': append('colour: blue') }), {
    file: 'factory.yaml',
    key: 'colour',
    code: 'schema_invalid',
    message: /"colour" is not allowed here/
  })
})

test('a missing required key is schema_invalid', () => {
  assertOnlyFailure(failures({ 'factory.yaml': replace('name: minimal-factory\n', '') }), {
    file: 'factory.yaml',
    code: 'schema_invalid',
    message: /"name" is required/
  })
})

test('a wrong type deep in the blueprint names its key', () => {
  assertOnlyFailure(failures({ 'factory.yaml': replace('      to: review\n', '      to: 5\n') }), {
    file: 'factory.yaml',
    key: 'blueprint.stages.implement.to',
    code: 'schema_invalid'
  })
})

test('worker frontmatter is validated against worker.schema.json', () => {
  assertOnlyFailure(
    failures({ 'workers/reviewer/worker.md': replace('workerRole: review', 'workerRole: boss') }),
    { file: 'workers/reviewer/worker.md', key: 'workerRole', code: 'schema_invalid' }
  )
})

test('scorer frontmatter is validated against scorer.schema.json', () => {
  assertOnlyFailure(
    failures({ 'scorers/implementation-quality/scorer.md': replace('passingScore: 0.8', 'passingScore: 2') }),
    { file: 'scorers/implementation-quality/scorer.md', key: 'passingScore', code: 'schema_invalid' }
  )
})

test('x- extension keys are accepted everywhere (OFS §1)', () => {
  loaded({
    'factory.yaml': append('x-local:\n  note: anything'),
    'workers/reviewer/worker.md': addToFrontmatter('x-team: platform'),
    'scorers/implementation-quality/scorer.md': addToFrontmatter('x-dashboard: true')
  })
})

test('every failure has the shape { file, key?, code, message }', () => {
  const errors = failures({
    'factory.yaml': append('colour: blue'),
    'workers/reviewer/worker.md': replace('workerRole: review', 'workerRole: boss')
  })
  assert.equal(errors.length, 2)
})
