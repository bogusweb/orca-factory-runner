// The run engine of issue #3 against a scripted host, in plain Node: factory lookup, refusals,
// the first stage, its completion and restart. worker/main.test.mjs runs the same flow through the
// real worker against Orca's mockHost.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { findFactoryRoot, handleAgentStatus, reconcileRuns, startRun, validateProject } from '../src/run/engine.ts'
import { readIndex, readRun } from '../src/run/store.ts'
import { EXAMPLE, addToFrontmatter, factoryWith, replace } from './helpers/factory.mjs'
import { fakeHost, projectDir } from './helpers/host.mjs'

const FACTORY_PATH = 'examples/minimal-factory'

function localProject(path, extra = {}) {
  return { id: 'p1', name: 'demo', kind: 'git', hostId: 'local', path, ...extra }
}

/** A host with one local project whose factory sits at examples/minimal-factory. */
function setup({ from, settings = { factoryPath: FACTORY_PATH }, project = {} } = {}) {
  const path = projectDir({ factoryAt: FACTORY_PATH, from })
  return fakeHost({ projects: [localProject(path, project)], settings })
}

const done = (terminalId, outcome) => ({
  workspaceId: 'wt-1',
  paneKey: 'tab-1:pane-1',
  terminalId,
  state: 'done',
  receivedAt: 1,
  mainAgent: { state: 'done', outcome, stateStartedAt: 1 }
})

const working = (terminalId) => ({
  ...done(terminalId),
  state: 'working',
  mainAgent: { state: 'working', stateStartedAt: 1 }
})

/** The agent starts working, then reports done with `outcome`. */
async function finish(orca, terminalId, outcome, now) {
  await handleAgentStatus(orca, working(terminalId))
  return handleAgentStatus(orca, done(terminalId, outcome), now)
}

test('the factory is looked up in the project root, then in factoryPath', () => {
  const atRoot = projectDir({ factoryAt: '.' })
  assert.equal(findFactoryRoot(atRoot, FACTORY_PATH), atRoot)
  const nested = projectDir({ factoryAt: FACTORY_PATH })
  assert.equal(findFactoryRoot(nested, FACTORY_PATH), join(nested, FACTORY_PATH))
  assert.equal(findFactoryRoot(nested, ''), undefined)
  assert.equal(findFactoryRoot(nested, 'elsewhere'), undefined)
  assert.equal(findFactoryRoot(nested, '../outside'), undefined)
})

test('a project without a factory is refused and nothing is created', async () => {
  const orca = fakeHost({ projects: [localProject(projectDir())], settings: { factoryPath: FACTORY_PATH } })
  await assert.rejects(startRun(orca, { task: 'do it', projectId: 'p1' }), {
    code: 'not_found',
    message: 'No factory in project "demo": no factory.yaml in the project root or in "examples/minimal-factory" (setting factoryPath).'
  })
  assert.deepEqual(orca.callsOf('workspace.create'), [])
  assert.deepEqual(orca.callsOf('storage.set'), [])
})

test('a factory that does not load is refused with its errors and nothing is created', async () => {
  const orca = setup({ from: factoryWith({ 'factory.yaml': replace('schemaVersion: "0.2.0"', 'schemaVersion: "0.1"') }) })
  await assert.rejects(startRun(orca, { task: 'do it', projectId: 'p1' }), (error) => {
    assert.equal(error.code, 'invalid_params')
    assert.equal(error.data.errors[0].code, 'unsupported_version')
    return true
  })
  assert.deepEqual(orca.callsOf('workspace.create'), [])
  assert.deepEqual(orca.callsOf('storage.set'), [])
})

test('ssh and WSL projects are refused; only hostId local runs', async () => {
  for (const hostId of ['ssh:build-box', 'runtime:wsl-ubuntu', null]) {
    const orca = setup({ project: { hostId } })
    await assert.rejects(startRun(orca, { task: 'do it', projectId: 'p1' }), { code: 'not_permitted' })
    assert.deepEqual(orca.callsOf('workspace.create'), [])
  }
})

test('a run needs a task', async () => {
  const orca = setup()
  await assert.rejects(startRun(orca, { projectId: 'p1' }), { code: 'invalid_params' })
  await assert.rejects(startRun(orca, { task: '  ', projectId: 'p1' }), { code: 'invalid_params' })
  assert.deepEqual(orca.calls, [])
})

test('ofs.run creates a workspace that starts the mapped agent with the composed prompt', async () => {
  const orca = setup()
  const run = await startRun(orca, { task: 'Add a line to README.md', projectId: 'p1' }, () => 1000)

  const [create] = orca.callsOf('workspace.create')
  assert.deepEqual(Object.keys(create), ['projectId', 'name', 'agent', 'prompt'])
  assert.equal(create.projectId, 'p1')
  assert.equal(create.name, `ofs-${run.id}`)
  assert.equal(create.agent, 'claude') // harness.type claude-code
  const workerBody = readFileSync(join(EXAMPLE, 'workers/implementer/worker.md'), 'utf8').split('---\n')[2].trim()
  const stagePrompt = readFileSync(join(EXAMPLE, 'stages/implement.md'), 'utf8').trim()
  assert.ok(create.prompt.startsWith(`${workerBody}\n\n## Stage: implement\n${stagePrompt}\n\n## Task\nAdd a line to README.md\n`))

  const stored = await readRun(orca, run.id)
  assert.deepEqual(stored, run)
  assert.equal(stored.status, 'running')
  assert.equal(stored.current, 'implement')
  assert.equal(stored.workspaceId, 'wt-1')
  assert.deepEqual(stored.stages, {
    implement: { status: 'running', terminalId: 'term-1', startedAt: 1000 },
    review: { status: 'waiting' }
  })
  assert.deepEqual(await readIndex(orca), [run.id])
})

test('the project defaults to the focused workspace\'s project', async () => {
  const path = projectDir({ factoryAt: FACTORY_PATH })
  const orca = fakeHost({
    projects: [localProject(path, { id: 'p2' })],
    workspaces: [{ id: 'wt-main', projectId: 'p2', hostId: 'local', path, kind: 'worktree', name: 'main', branch: 'main' }],
    focused: 'wt-main',
    settings: { factoryPath: FACTORY_PATH }
  })
  await startRun(orca, { task: 'do it' })
  assert.equal(orca.callsOf('workspace.create')[0].projectId, 'p2')
})

test('model, reasoningLevel and runner are warnings on the run, never dropped (FR-13)', async () => {
  const orca = setup({
    from: factoryWith({
      'factory.yaml': replace('    model: ""\n', '    model: claude-opus-4-6\n    reasoningLevel: high\n  runner: linux-large\n')
    })
  })
  const run = await startRun(orca, { task: 'do it', projectId: 'p1' })
  assert.deepEqual(
    run.warnings.map(({ key, code }) => [key, code]),
    [
      ['workerDefaults.harness.model', 'model_not_applied'],
      ['workerDefaults.harness.reasoningLevel', 'model_not_applied'],
      ['workerDefaults.runner', 'runner_not_applied']
    ]
  )
  assert.match(run.warnings[0].message, /not applied: Orca starts the agent with the model set in that agent's own CLI/)
  assert.match(run.warnings[2].message, /not applied: the run uses a local worktree/)
  assert.equal(orca.logs.filter((line) => line.includes('warning')).length, 3)
  assert.deepEqual((await readRun(orca, run.id)).warnings, run.warnings)
})

test('done with success ends the stage and stores mainAgent.outcome; a repeat changes nothing', async () => {
  const orca = setup()
  const { id } = await startRun(orca, { task: 'do it', projectId: 'p1' }, () => 1000)

  // Seen on Orca 1.4.312: the CLI reports done, with no outcome, before it takes the prompt.
  assert.equal(await handleAgentStatus(orca, done('term-1')), undefined)
  assert.equal((await readRun(orca, id)).stages.implement.status, 'running')

  await handleAgentStatus(orca, working('term-1'))
  assert.equal(await handleAgentStatus(orca, { ...done('term-1'), state: 'blocked', mainAgent: { state: 'blocked', stateStartedAt: 1 } }), undefined)
  assert.equal(await handleAgentStatus(orca, done('term-other', 'success')), undefined)

  await handleAgentStatus(orca, done('term-1', 'success'), () => 2000)
  const run = await readRun(orca, id)
  assert.deepEqual(run.stages.implement, { status: 'done', terminalId: 'term-1', working: true, outcome: 'success', startedAt: 1000, endedAt: 2000 })
  assert.equal(run.status, 'running') // waits at review; starting it is issue #4
  assert.equal(run.current, 'review')

  const writes = orca.callsOf('storage.set').length
  assert.equal(await handleAgentStatus(orca, done('term-1', 'success')), undefined)
  assert.equal(orca.callsOf('storage.set').length, writes)
})

test('a stage whose to is end makes the run succeed', async () => {
  const orca = setup({ from: factoryWith({ 'factory.yaml': replace('      to: review\n', '      to: end\n') }) })
  const { id } = await startRun(orca, { task: 'do it', projectId: 'p1' })
  await finish(orca, 'term-1', 'success')
  const run = await readRun(orca, id)
  assert.equal(run.status, 'succeeded')
  assert.equal(run.current, undefined)
})

test('any other outcome fails the stage and the run, and is stored', async () => {
  const orca = setup()
  const { id } = await startRun(orca, { task: 'do it', projectId: 'p1' })
  await finish(orca, 'term-1', 'cancellation')
  const run = await readRun(orca, id)
  assert.equal(run.stages.implement.status, 'failed')
  assert.equal(run.stages.implement.outcome, 'cancellation')
  assert.equal(run.status, 'failed')
  assert.deepEqual(run.error, { code: 'stage_failed', message: 'stage implement ended with outcome cancellation' })
})

test('an unconfirmed outcome counts as done only when the stage output file was written', async () => {
  for (const wrote of [true, false]) {
    const workspace = projectDir()
    const orca = fakeHost({
      projects: [localProject(projectDir({ factoryAt: FACTORY_PATH }))],
      settings: { factoryPath: FACTORY_PATH },
      create: ({ name }) => {
        orca.state.workspaces.push({ id: 'wt-1', projectId: 'p1', path: workspace, hostId: 'local', kind: 'worktree', name, branch: name })
        return { workspaceId: 'wt-1', terminalId: 'term-1' }
      }
    })
    const { id } = await startRun(orca, { task: 'do it', projectId: 'p1' })
    if (wrote) {
      mkdirSync(join(workspace, '.ofs/runs', id), { recursive: true })
      writeFileSync(join(workspace, '.ofs/runs', id, 'implement.md'), 'Added the line.\n')
    }
    await finish(orca, 'term-1', undefined)
    const stage = (await readRun(orca, id)).stages.implement
    assert.equal(stage.outcome, 'unconfirmed')
    assert.equal(stage.status, wrote ? 'done' : 'failed')
    assert.equal(stage.confirmedBy, wrote ? 'output' : undefined)
  }
})

test('a workspace.create rejection fails the run with its code', async () => {
  const failing = fakeHost({
    projects: [localProject(projectDir({ factoryAt: FACTORY_PATH }))],
    settings: { factoryPath: FACTORY_PATH },
    create: () => {
      throw Object.assign(new Error('not a git repository'), { code: 'action_failed' })
    }
  })
  const run = await startRun(failing, { task: 'do it', projectId: 'p1' })
  assert.equal(run.status, 'failed')
  assert.deepEqual(run.error, { code: 'action_failed', message: 'not a git repository' })
  assert.deepEqual((await readRun(failing, run.id)).stages.implement.status, 'failed')
})

test('after a restart an unfinished run keeps waiting, then finishes on the next event (FR-14)', async () => {
  const before = setup()
  const { id } = await startRun(before, { task: 'do it', projectId: 'p1' })

  // A new worker: same storage and Orca state, nothing in memory.
  const after = fakeHost({ projects: [], workspaces: before.state.workspaces, storage: Object.fromEntries(before.store) })
  assert.deepEqual(await reconcileRuns(after), [])
  assert.equal((await readRun(after, id)).status, 'running')

  await finish(after, 'term-1', 'success')
  assert.equal((await readRun(after, id)).stages.implement.status, 'done')
})

test('a workspace that workspace.list names by another id is still found after a restart', async () => {
  // Orca 1.4.312: workspace.create answers identity:wt2:local:<uuid>, workspace.list <project>::<path>.
  const path = projectDir({ factoryAt: FACTORY_PATH })
  const before = fakeHost({
    projects: [localProject(path)],
    settings: { factoryPath: FACTORY_PATH },
    create: ({ name }) => {
      before.state.workspaces.push({ id: `p1::/ws/${name}`, projectId: 'p1', path: `/ws/${name}`, hostId: 'local', kind: 'worktree', name, branch: name })
      return { workspaceId: 'identity:wt2:local:abc', terminalId: 'term-1' }
    }
  })
  const { id } = await startRun(before, { task: 'do it', projectId: 'p1' })
  const stored = await readRun(before, id)
  assert.equal(stored.workspaceId, 'identity:wt2:local:abc')
  assert.equal(stored.workspaceListId, `p1::/ws/ofs-${id}`)
  assert.equal(stored.workspacePath, `/ws/ofs-${id}`)

  const after = fakeHost({ workspaces: before.state.workspaces, storage: Object.fromEntries(before.store) })
  assert.deepEqual(await reconcileRuns(after), [])
  assert.equal((await readRun(after, id)).status, 'running')
})

test('after a restart a run whose workspace is gone is interrupted (FR-14)', async () => {
  const before = setup()
  const { id } = await startRun(before, { task: 'do it', projectId: 'p1' })

  const after = fakeHost({ workspaces: [], storage: Object.fromEntries(before.store) })
  const [changed] = await reconcileRuns(after, () => 5000)
  assert.equal(changed.id, id)
  const run = await readRun(after, id)
  assert.equal(run.status, 'interrupted')
  assert.deepEqual(run.error, { code: 'workspace_gone', message: 'workspace wt-1 no longer exists' })
  assert.equal(run.stages.implement.endedAt, 5000)
  assert.deepEqual(after.callsOf('workspace.list'), [{ includeStatus: true }])
})

test('ofs.validate reports errors and warnings and starts nothing', async () => {
  const good = setup({ from: factoryWith({ 'workers/reviewer/worker.md': addToFrontmatter('runner: linux-large') }) })
  const report = await validateProject(good, { projectId: 'p1' })
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.warnings.map((warning) => warning.code), ['runner_not_applied'])

  const bad = setup({ from: factoryWith({ 'factory.yaml': replace('schemaVersion: "0.2.0"', 'schemaVersion: "0.1"') }) })
  const failed = await validateProject(bad, { projectId: 'p1' })
  assert.equal(failed.errors[0].code, 'unsupported_version')

  const none = fakeHost({ projects: [localProject(projectDir())], settings: {} })
  assert.equal((await validateProject(none, { projectId: 'p1' })).errors[0].code, 'not_found')

  for (const orca of [good, bad, none]) {
    assert.deepEqual(orca.callsOf('workspace.create'), [])
    assert.deepEqual(orca.callsOf('storage.set'), [])
  }
})
