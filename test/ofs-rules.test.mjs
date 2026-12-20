// FR-3: the cross-file rules, one case each, as mutations of examples/minimal-factory/.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addToFrontmatter, assertOnlyFailure, failures, loaded, replace } from './helpers/factory.mjs'

const FACTORY = 'factory.yaml'
const SCORER = 'scorers/implementation-quality/scorer.md'

// Exactly one foreman.

test('no foreman is a rule violation', () => {
  assertOnlyFailure(
    failures({
      'workers/foreman/worker.md': replace('workerRole: foreman', 'workerRole: custom')
    }).filter((failure) => failure.file === 'workers/'),
    { code: 'rule_violation', message: /no worker has workerRole: foreman/ }
  )
})

test('a second foreman is a rule violation, on the second worker', () => {
  assertOnlyFailure(failures({ 'workers/reviewer/worker.md': replace('workerRole: review', 'workerRole: foreman') }), {
    file: 'workers/reviewer/worker.md',
    key: 'workerRole',
    code: 'rule_violation',
    message: /a second foreman: workers\/foreman\/worker\.md already has workerRole: foreman/
  })
})

test("the blueprint's worker must be the foreman (OFS §5.3)", () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('  worker: foreman\n', '  worker: reviewer\n') }), {
    file: FACTORY,
    key: 'blueprint.worker',
    code: 'rule_violation',
    message: /must be the foreman/
  })
})

// Stage names: unique, non-empty, no "/", not start, end or foreman. The schema and the YAML
// parser enforce these, before the cross-file step; the failure still names the stage.

for (const name of ['start', 'end', 'foreman', 'a/b', '""', '"  "']) {
  test(`a stage named ${name} is rejected`, () => {
    const failure = assertOnlyFailure(failures({ [FACTORY]: replace('    review:\n', `    ${name}:\n`) }), {
      file: FACTORY,
      code: 'schema_invalid',
      message: /is not allowed here/
    })
    assert.match(failure.key, /^blueprint\.stages/)
  })
}

test('two stages with the same name are rejected', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('    review:\n', '    implement:\n') }), {
    file: FACTORY,
    code: 'schema_invalid',
    message: /Map keys must be unique/
  })
})

// Transitions.

test('start.to must not target end', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('    to: implement\n', '    to: end\n') }), {
    file: FACTORY,
    key: 'blueprint.start.to',
    code: 'rule_violation',
    message: /not end/
  })
})

test('start.to must target a sibling stage that exists', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('    to: implement\n', '    to: design\n') }), {
    file: FACTORY,
    key: 'blueprint.start.to',
    code: 'not_found',
    message: /"design" is not a stage/
  })
})

test('a stage to must target a stage that exists, or end', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('      to: review\n', '      to: reveiw\n') }), {
    file: FACTORY,
    key: 'blueprint.stages.implement.to',
    code: 'not_found'
  })
})

test('end must be reachable from start', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('      to: end\n', '      to: implement\n') }), {
    file: FACTORY,
    key: 'blueprint.start.to',
    code: 'rule_violation',
    message: /end is not reachable from start: start -> implement -> review -> implement repeats/
  })
})

test('a stage start does not reach is allowed (OFS §5.3), and comes after the path', () => {
  const factory = loaded({
    [FACTORY]: replace('    review:\n', '    hotfix:\n      worker: implementer\n      prompt: Fix it.\n      to: end\n    review:\n')
  })
  assert.deepEqual(factory.stages.map((stage) => stage.name), ['implement', 'review', 'hotfix'])
})

// References.

test('every worker a stage references exists', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('worker: reviewer', 'worker: auditor') }), {
    file: FACTORY,
    key: 'blueprint.stages.review.worker',
    code: 'not_found',
    message: /there is no workers\/auditor\/worker\.md/
  })
})

test('the blueprint worker exists', () => {
  const errors = failures({ 'workers/foreman': null, 'workers/reviewer/worker.md': replace('workerRole: review', 'workerRole: foreman') })
  assertOnlyFailure(errors, { file: FACTORY, key: 'blueprint.worker', code: 'not_found' })
})

test('every prompt file a stage references exists', () => {
  assertOnlyFailure(failures({ 'stages/implement.md': null }), {
    file: FACTORY,
    key: 'blueprint.stages.implement.prompt.file',
    code: 'not_found',
    message: /the prompt file "stages\/implement\.md" does not exist/
  })
})

test('a prompt file outside the factory root is refused', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('file: stages/implement.md', 'file: ../outside.md') }), {
    file: FACTORY,
    key: 'blueprint.stages.implement.prompt.file',
    code: 'rule_violation',
    message: /outside the factory root/
  })
})

test('every stage a scorer targets exists', () => {
  assertOnlyFailure(failures({ [SCORER]: replace('  - implement', '  - implementation') }), {
    file: SCORER,
    key: 'stages[0]',
    code: 'not_found'
  })
})

// Scorers (OFS §5.7).

test('a scorer needs a label at or above passingScore', () => {
  assertOnlyFailure(failures({ [SCORER]: (text) => replace('score: 1.0', 'score: 0.9')(replace('passingScore: 0.8', 'passingScore: 0.95')(text)) }), {
    file: SCORER,
    key: 'labels',
    code: 'rule_violation',
    message: /no label scores at or above passingScore 0\.95/
  })
})

test('a scorer needs a label below passingScore', () => {
  assertOnlyFailure(failures({ [SCORER]: replace('passingScore: 0.8', 'passingScore: 0') }), {
    file: SCORER,
    key: 'labels',
    code: 'rule_violation',
    message: /no label scores below passingScore 0/
  })
})

test('scorer label values are unique', () => {
  assertOnlyFailure(failures({ [SCORER]: replace('value: block', 'value: approve') }), {
    file: SCORER,
    key: 'labels[2].value',
    code: 'rule_violation',
    message: /appears twice/
  })
})

test('a scorer has a rubric', () => {
  assertOnlyFailure(failures({ [SCORER]: (text) => text.slice(0, text.indexOf('\n---\n') + 5) }), {
    file: SCORER,
    code: 'rule_violation',
    message: /the rubric is empty/
  })
})

test('scorer names are unique', () => {
  assertOnlyFailure(
    failures({
      'scorers/second/scorer.md':
        '---\nname: Implementation quality\nstages: [review]\nlabels:\n  - {value: ok, score: 1}\n  - {value: bad, score: 0}\npassingScore: 0.5\n---\nGrade it.\n'
    }),
    { file: 'scorers/second/scorer.md', key: 'name', code: 'rule_violation' }
  )
})

test('rules are checked only once the subset passed', () => {
  const errors = failures({
    [FACTORY]: replace('worker: reviewer', 'worker: auditor'),
    'workers/implementer/worker.md': addToFrontmatter('spawnableBy: []')
  })
  assert.deepEqual(errors.map((error) => error.code), ['unsupported_feature'])
})
