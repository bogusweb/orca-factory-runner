// FR-4, FR-5 and FR-13: the version, every feature outside the v0.1 subset, and the fields the
// plugin accepts with a warning. Each case is a small mutation of examples/minimal-factory/.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addToFrontmatter, append, assertOnlyFailure, failures, loaded, replace } from './helpers/factory.mjs'

const FACTORY = 'factory.yaml'
const IMPLEMENTER = 'workers/implementer/worker.md'
const SCORER = 'scorers/implementation-quality/scorer.md'

// FR-4

test('schemaVersion "0.1" is rejected, naming the supported version', () => {
  assertOnlyFailure(failures({ [FACTORY]: replace('schemaVersion: "0.2.0"', 'schemaVersion: "0.1"') }), {
    file: FACTORY,
    key: 'schemaVersion',
    code: 'unsupported_version',
    message: /schemaVersion "0\.1" is not supported: this plugin loads only Open Factory Spec schemaVersion "0\.2\.0"/
  })
})

test('a newer schemaVersion is rejected as well, before any schema runs', () => {
  assertOnlyFailure(
    failures({
      [FACTORY]: (text) => replace('schemaVersion: "0.2.0"', 'schemaVersion: "0.3.0"')(text) + 'newKey: true\n'
    }),
    { code: 'unsupported_version', message: /"0\.3\.0" is not supported/ }
  )
})

// FR-5: one case per feature of requirements section 6 and specification section 2.1.

/** Asserts that `edits` fail with exactly one `unsupported in v0.1: <feature>` at file and key. */
function assertUnsupported(edits, { file, key, feature }) {
  const failure = assertOnlyFailure(failures(edits), { file, code: 'unsupported_feature' })
  assert.equal(failure.key, key)
  assert.ok(
    failure.message.startsWith(`unsupported in v0.1: ${feature}`),
    `${JSON.stringify(failure.message)} names ${feature}`
  )
}

const cases = [
  {
    name: 'conditional to lists',
    edits: {
      [FACTORY]: replace(
        '      to: review\n',
        '      to:\n        - stage: review\n          when: The change is ready.\n'
      )
    },
    expect: { file: FACTORY, key: 'blueprint.stages.implement.to', feature: 'conditional transitions' }
  },
  {
    name: 'a conditional start.to',
    edits: { [FACTORY]: replace('    to: implement\n', '    to:\n      - stage: implement\n        when: Always.\n') },
    expect: { file: FACTORY, key: 'blueprint.start.to', feature: 'conditional transitions' }
  },
  {
    name: 'gates',
    edits: {
      [FACTORY]: replace(
        '      to: review\n',
        '      gates:\n        signoff:\n          prompt: Approve the change?\n          outputs: approved or revise\n      to: review\n'
      )
    },
    expect: { file: FACTORY, key: 'blueprint.stages.implement.gates', feature: 'gates' }
  },
  {
    name: 'nested scopes',
    edits: {
      [FACTORY]: replace(
        '      prompt: >-',
        '      start:\n        to: inner\n      stages:\n        inner:\n          worker: reviewer\n          prompt: Look.\n          to: end\n      x-was-prompt: >-'
      )
    },
    expect: { file: FACTORY, key: 'blueprint.stages.review.stages', feature: 'nested scopes' }
  },
  {
    name: 'imported scopes (a stage that extends a shared blueprint)',
    edits: {
      [FACTORY]: (text) =>
        text.replace(/    review:\n[\s\S]*$/, '    review:\n      extends: shared/review-loop\n      to: end\n')
    },
    expect: { file: FACTORY, key: 'blueprint.stages.review.extends', feature: 'imported scopes' }
  },
  {
    name: 'imported scopes (a blueprint that extends a shared blueprint)',
    edits: { [FACTORY]: (text) => text.replace(/blueprint:\n[\s\S]*$/, 'blueprint:\n  extends: shared/flow\n') },
    expect: { file: FACTORY, key: 'blueprint.extends', feature: 'imported scopes' }
  },
  {
    name: 'spawnableBy',
    edits: { [IMPLEMENTER]: addToFrontmatter('spawnableBy: [foreman]') },
    expect: { file: IMPLEMENTER, key: 'spawnableBy', feature: 'spawnableBy' }
  },
  {
    name: 'automations',
    edits: { 'automations/nightly/automation.md': '---\n---\nRun.\n' },
    expect: { file: 'automations/', key: undefined, feature: 'automations' }
  },
  {
    name: 'webhooks',
    edits: { 'webhooks/deploy.yaml': 'name: deploy\n' },
    expect: { file: 'webhooks/', key: undefined, feature: 'webhooks' }
  },
  {
    name: 'runners',
    edits: { 'runners/linux.yaml': 'name: linux\n' },
    expect: { file: 'runners/', key: undefined, feature: 'runners' }
  },
  {
    name: 'benchmarks',
    edits: { 'benchmarks/smoke/suite.yaml': 'name: smoke\n' },
    expect: { file: 'benchmarks/', key: undefined, feature: 'benchmarks' }
  },
  {
    name: 'model routers (model: router:…)',
    edits: { [IMPLEMENTER]: addToFrontmatter('model: router:shared/fast') },
    expect: { file: IMPLEMENTER, key: 'model', feature: 'model routers' }
  },
  {
    name: 'model routers in workerDefaults',
    edits: { [FACTORY]: replace('  harness:\n    type: claude-code\n    model: ""\n', '  model: router:shared/fast\n') },
    expect: { file: FACTORY, key: 'workerDefaults.model', feature: 'model routers' }
  },
  {
    name: 'model router files (routers/)',
    edits: { 'routers/@shared/fast.yaml': 'name: fast\n' },
    expect: { file: 'routers/', key: undefined, feature: 'model routers' }
  },
  {
    name: 'imports/',
    edits: { 'imports/shared.yaml': 'repository: x\n' },
    expect: { file: 'imports/', key: undefined, feature: 'imports/' }
  },
  {
    name: 'extends in factory.yaml',
    edits: { [FACTORY]: append('extends: shared/settings') },
    expect: { file: FACTORY, key: 'extends', feature: 'extends' }
  },
  {
    name: 'extends in a worker',
    edits: { [IMPLEMENTER]: addToFrontmatter('extends: shared/coder') },
    expect: { file: IMPLEMENTER, key: 'extends', feature: 'extends' }
  },
  {
    name: 'extends in a scorer',
    edits: { [SCORER]: addToFrontmatter('extends: shared/quality') },
    expect: { file: SCORER, key: 'extends', feature: 'extends' }
  },
  {
    name: '@<alias>/<name> overrides of a worker',
    edits: { 'workers/@shared/coder/worker.md': '---\n---\nOverride.\n' },
    expect: { file: 'workers/@shared/', key: undefined, feature: '@<alias>/<name> overrides' }
  },
  {
    name: '@<alias>/<name> overrides of a scorer',
    edits: { 'scorers/@shared/quality/scorer.md': '---\nname: q\n---\nOverride.\n' },
    expect: { file: 'scorers/@shared/', key: undefined, feature: '@<alias>/<name> overrides' }
  },
  {
    name: 'secrets',
    edits: { [FACTORY]: append('secrets:\n  - NPM_TOKEN') },
    expect: { file: FACTORY, key: 'secrets', feature: 'secrets' }
  },
  {
    name: 'secrets on a worker',
    edits: { [IMPLEMENTER]: addToFrontmatter('secrets: [NPM_TOKEN]') },
    expect: { file: IMPLEMENTER, key: 'secrets', feature: 'secrets' }
  },
  {
    name: 'networkPolicy (an empty policy denies egress, so it counts)',
    edits: { [FACTORY]: append('networkPolicy: {}') },
    expect: { file: FACTORY, key: 'networkPolicy', feature: 'networkPolicy' }
  },
  {
    name: 'networkPolicy on a worker',
    edits: { [IMPLEMENTER]: addToFrontmatter('networkPolicy:\n  allowedHosts: [example.com]') },
    expect: { file: IMPLEMENTER, key: 'networkPolicy', feature: 'networkPolicy' }
  },
  {
    name: 'mcpServers',
    edits: { [FACTORY]: append('mcpServers:\n  linear:\n    url: https://mcp.example.com/sse') },
    expect: { file: FACTORY, key: 'mcpServers', feature: 'mcpServers' }
  },
  {
    name: 'mcpServers in scorerDefaults',
    edits: { [FACTORY]: append('scorerDefaults:\n  mcpServers:\n    tool:\n      command: tool') },
    expect: { file: FACTORY, key: 'scorerDefaults.mcpServers', feature: 'mcpServers' }
  },
  {
    name: 'hooks',
    edits: { [FACTORY]: append('hooks:\n  - format: cursor\n    path: /etc/hooks') },
    expect: { file: FACTORY, key: 'hooks', feature: 'hooks' }
  },
  {
    name: 'hooks in workerDefaults',
    edits: { [FACTORY]: replace('    model: ""\n', '    model: ""\n  hooks:\n    - format: cursor\n      path: /etc/hooks\n') },
    expect: { file: FACTORY, key: 'workerDefaults.hooks', feature: 'hooks' }
  },
  {
    name: 'cloudProviders',
    edits: { [FACTORY]: append('cloudProviders:\n  aws:\n    roleArn: arn:aws:iam::1:role/x') },
    expect: { file: FACTORY, key: 'cloudProviders', feature: 'cloudProviders' }
  },
  {
    name: 'integrations',
    edits: { [FACTORY]: append('integrations:\n  - type: slack') },
    expect: { file: FACTORY, key: 'integrations', feature: 'integrations' }
  },
  {
    name: 'scorers that target workers',
    edits: { [SCORER]: replace('stages:\n  - implement', 'workers:\n  - implementer') },
    expect: { file: SCORER, key: 'workers', feature: 'scorers that target workers' }
  },
  {
    name: 'scorers with scopeMode: task',
    edits: { [SCORER]: replace('stages:\n  - implement', 'scopeMode: task') },
    expect: { file: SCORER, key: 'scopeMode', feature: 'scorers with scopeMode: task' }
  },
  {
    name: 'harness.auth',
    edits: { [IMPLEMENTER]: addToFrontmatter('harness:\n  auth:\n    source: environment') },
    expect: { file: IMPLEMENTER, key: 'harness.auth', feature: 'harness.auth' }
  },
  {
    name: 'a harness.type with no Orca agent',
    edits: { [IMPLEMENTER]: addToFrontmatter('harness:\n  type: oz') },
    expect: { file: IMPLEMENTER, key: 'harness.type', feature: 'harness type "oz"' }
  },
  {
    name: 'a harness.type with no Orca agent in workerDefaults',
    edits: { [FACTORY]: replace('type: claude-code', 'type: oz') },
    expect: { file: FACTORY, key: 'workerDefaults.harness.type', feature: 'harness type "oz"' }
  },
  {
    name: 'shared worker references in a stage',
    edits: { [FACTORY]: replace('worker: reviewer', 'worker: shared/reviewer') },
    expect: { file: FACTORY, key: 'blueprint.stages.review.worker', feature: 'shared worker references' }
  },
  {
    name: 'a factory without a blueprint',
    edits: { [FACTORY]: (text) => text.replace(/blueprint:\n[\s\S]*$/, '') },
    expect: { file: FACTORY, key: 'blueprint', feature: 'a factory without a blueprint' }
  }
]

for (const { name, edits, expect } of cases) {
  test(`unsupported: ${name}`, () => assertUnsupported(edits, expect))
}

test('an unmapped harness type names the supported types', () => {
  const [failure] = failures({ [IMPLEMENTER]: addToFrontmatter('harness:\n  type: oz') })
  assert.match(failure.message, /supported types: claude-code, codex, gemini, pi/)
})

test('every unsupported feature is reported, not only the first', () => {
  const errors = failures({
    [FACTORY]: append('secrets: [A]\nintegrations:\n  - type: slack'),
    [IMPLEMENTER]: addToFrontmatter('spawnableBy: []')
  })
  assert.deepEqual(errors.map((error) => error.key), ['secrets', 'integrations', 'spawnableBy'])
})

test('empty lists and maps only clear inherited values, so they are accepted', () => {
  loaded({ [FACTORY]: append('secrets: []\nmcpServers: {}\nhooks: []\nnetworkPolicy: null') })
})

test('the subset check runs after the schema check: an invalid file is reported as invalid', () => {
  const errors = failures({
    [FACTORY]: append('secrets: [A]'),
    [IMPLEMENTER]: addToFrontmatter('spawnableBy: [foreman]\nworkerRole: boss')
  })
  assert.deepEqual(
    errors.map((error) => [error.file, error.code]),
    [[IMPLEMENTER, 'schema_invalid']]
  )
})

test('a schema-invalid use of an unsupported feature is schema_invalid', () => {
  assertOnlyFailure(failures({ [FACTORY]: append('secrets: NPM_TOKEN') }), {
    file: FACTORY,
    key: 'secrets',
    code: 'schema_invalid'
  })
})

// FR-13: accepted, with a warning.

test('a worker model is accepted with model_not_applied', () => {
  const factory = loaded({ [IMPLEMENTER]: addToFrontmatter('model: claude-opus-4-6') })
  assert.deepEqual(factory.warnings.map(({ file, key, code }) => ({ file, key, code })), [
    { file: IMPLEMENTER, key: 'model', code: 'model_not_applied' }
  ])
  assert.match(factory.warnings[0].message, /model "claude-opus-4-6" is accepted but not applied/)
})

test('harness.model and harness.reasoningLevel are accepted with model_not_applied', () => {
  const factory = loaded({
    [IMPLEMENTER]: addToFrontmatter('harness:\n  type: codex\n  model: gpt-5\n  reasoningLevel: high')
  })
  assert.deepEqual(factory.warnings.map(({ key, code }) => [key, code]), [
    ['harness.model', 'model_not_applied'],
    ['harness.reasoningLevel', 'model_not_applied']
  ])
})

test('a runner is accepted with runner_not_applied, once however many workers inherit it', () => {
  const factory = loaded({ [FACTORY]: replace('    model: ""\n', '    model: ""\n  runner: linux-standard\n') })
  assert.deepEqual(factory.warnings.map(({ file, key, code }) => ({ file, key, code })), [
    { file: FACTORY, key: 'workerDefaults.runner', code: 'runner_not_applied' }
  ])
  assert.match(factory.warnings[0].message, /the run uses a local worktree/)
  for (const worker of Object.values(factory.workers)) {
    assert.equal(worker.declared.runner, 'linux-standard')
  }
})

test('a scorer model and runner are accepted with warnings too', () => {
  const factory = loaded({ [FACTORY]: append('scorerDefaults:\n  model: claude-haiku-4-5\n  runner: small') })
  assert.deepEqual(factory.warnings.map(({ key, code }) => [key, code]), [
    ['scorerDefaults.model', 'model_not_applied'],
    ['scorerDefaults.runner', 'runner_not_applied']
  ])
})
