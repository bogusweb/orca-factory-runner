// FR-6: model and harness resolution, workerDefaults -> worker.md and scorerDefaults -> scorer.md
// (OFS §4). Each case is a mutation of examples/minimal-factory/.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addToFrontmatter, append, assertOnlyFailure, failures, loaded, replace } from './helpers/factory.mjs'

const FACTORY = 'factory.yaml'
const IMPLEMENTER = 'workers/implementer/worker.md'
const SCORER = 'scorers/implementation-quality/scorer.md'

/** workerDefaults replaced by `yaml` (indented two spaces under the key). */
const defaults = (yaml) => ({
  [FACTORY]: replace('workerDefaults:\n  harness:\n    type: claude-code\n    model: ""\n', `workerDefaults:\n${yaml}`)
})

test('a worker that declares nothing inherits the harness of workerDefaults', () => {
  const { workers } = loaded(defaults('  harness:\n    type: codex\n    model: gpt-5\n'))
  assert.equal(workers.reviewer.agent, 'codex')
  assert.deepEqual(workers.reviewer.declared, { harnessType: 'codex', model: 'gpt-5' })
})

test('a harness type maps to its Orca agent: claude-code, codex, gemini, pi', () => {
  for (const [type, agent] of [['claude-code', 'claude'], ['codex', 'codex'], ['gemini', 'gemini'], ['pi', 'pi']]) {
    const { workers } = loaded({ [IMPLEMENTER]: addToFrontmatter(`harness:\n  type: ${type}`) })
    assert.equal(workers.implementer.agent, agent, type)
  }
})

test('a worker model replaces an inherited harness (model and harness are exclusive)', () => {
  const { workers } = loaded({ [IMPLEMENTER]: addToFrontmatter('model: claude-opus-4-6') })
  assert.deepEqual(workers.implementer.declared, { model: 'claude-opus-4-6' })
  assert.equal(workers.implementer.agent, 'claude', 'the model shorthand runs on the default agent')
  assert.deepEqual(workers.reviewer.declared, { harnessType: 'claude-code' }, 'other workers keep the default')
})

test('the model shorthand runs on the defaultAgent setting', () => {
  const { workers } = loaded({ [IMPLEMENTER]: addToFrontmatter('model: gpt-5') }, { defaultAgent: 'codex' })
  assert.equal(workers.implementer.agent, 'codex')
  assert.equal(workers.reviewer.agent, 'claude', 'a declared harness type wins over the setting')
})

test('a worker harness replaces an inherited model', () => {
  const { workers } = loaded({
    ...defaults('  model: claude-sonnet-4-6\n'),
    [IMPLEMENTER]: addToFrontmatter('harness:\n  type: gemini')
  })
  assert.deepEqual(workers.implementer.declared, { harnessType: 'gemini' })
  assert.equal(workers.implementer.agent, 'gemini')
  assert.deepEqual(workers.reviewer.declared, { model: 'claude-sonnet-4-6' })
})

test('a sparse harness override inherits the fields it omits', () => {
  const { workers } = loaded({
    ...defaults('  harness:\n    type: codex\n    model: gpt-5\n'),
    [IMPLEMENTER]: addToFrontmatter('harness:\n  reasoningLevel: high')
  })
  assert.deepEqual(workers.implementer.declared, { harnessType: 'codex', model: 'gpt-5', reasoningLevel: 'high' })
  assert.equal(workers.implementer.agent, 'codex')
})

test('null on model and on harness.type inherits', () => {
  const { workers } = loaded({
    ...defaults('  harness:\n    type: codex\n    model: gpt-5\n'),
    [IMPLEMENTER]: addToFrontmatter('model: null'),
    'workers/reviewer/worker.md': addToFrontmatter('harness:\n  type: null\n  model: gpt-5-mini')
  })
  assert.deepEqual(workers.implementer.declared, { harnessType: 'codex', model: 'gpt-5' })
  assert.deepEqual(workers.reviewer.declared, { harnessType: 'codex', model: 'gpt-5-mini' })
})

test('null or empty harness.reasoningLevel clears the inherited value', () => {
  const { workers } = loaded({
    ...defaults('  harness:\n    type: codex\n    model: gpt-5\n    reasoningLevel: high\n'),
    [IMPLEMENTER]: addToFrontmatter('harness:\n  reasoningLevel: null'),
    'workers/reviewer/worker.md': addToFrontmatter('harness:\n  reasoningLevel: ""')
  })
  assert.deepEqual(workers.implementer.declared, { harnessType: 'codex', model: 'gpt-5' })
  assert.deepEqual(workers.reviewer.declared, { harnessType: 'codex', model: 'gpt-5' })
  assert.equal(workers.foreman.declared.reasoningLevel, 'high')
})

test('a runner inherits, and a worker runner overrides it', () => {
  const { workers } = loaded({
    [FACTORY]: replace('    model: ""\n', '    model: ""\n  runner: linux-standard\n'),
    [IMPLEMENTER]: addToFrontmatter('runner: linux-large')
  })
  assert.equal(workers.implementer.declared.runner, 'linux-large')
  assert.equal(workers.reviewer.declared.runner, 'linux-standard')
})

test('agentDefaults, the deprecated alias of workerDefaults, works the same', () => {
  const { workers } = loaded({ [FACTORY]: replace('workerDefaults:', 'agentDefaults:') })
  assert.equal(workers.reviewer.declared.harnessType, 'claude-code')
})

test('model and harness on one worker is invalid', () => {
  assertOnlyFailure(failures({ [IMPLEMENTER]: addToFrontmatter('model: gpt-5\nharness:\n  type: codex') }), {
    file: IMPLEMENTER,
    code: 'schema_invalid'
  })
})

test('model and harness in workerDefaults is invalid', () => {
  assertOnlyFailure(failures(defaults('  model: gpt-5\n  harness:\n    type: codex\n    model: gpt-5\n')), {
    file: FACTORY,
    key: 'workerDefaults',
    code: 'schema_invalid'
  })
})

test('scorers inherit model from scorerDefaults', () => {
  const [scorer] = loaded({ [FACTORY]: append('scorerDefaults:\n  model: claude-haiku-4-5') }).scorers
  assert.deepEqual(scorer.declared, { model: 'claude-haiku-4-5' })
})

test('a scorer model overrides scorerDefaults', () => {
  const [scorer] = loaded({
    [FACTORY]: append('scorerDefaults:\n  model: claude-haiku-4-5'),
    [SCORER]: addToFrontmatter('model: claude-sonnet-4-6')
  }).scorers
  assert.deepEqual(scorer.declared, { model: 'claude-sonnet-4-6' })
})

test('scorers do not inherit model from workerDefaults', () => {
  const factory = loaded(defaults('  model: claude-sonnet-4-6\n'))
  assert.deepEqual(factory.scorers[0].declared, {})
  assert.deepEqual(factory.warnings.map((warning) => warning.key), ['workerDefaults.model'])
})
