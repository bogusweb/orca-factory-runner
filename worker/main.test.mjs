// Scenario tests of the worker against Orca's mock host. `orca plugin test .` (npm run
// test:plugin) runs them with the runtime Orca uses; plain `npm test` does not.
import { fileURLToPath } from 'node:url'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './main.mjs'

// This repository is the project; its example factory is found through factoryPath.
const REPO = fileURLToPath(new URL('../', import.meta.url))
const FACTORY_PATH = 'examples/minimal-factory'

function host({ hostId = 'local', workspaces = [], storage } = {}) {
  let created = 0
  const listed = [...workspaces]
  return mockHost({
    settings: { factoryPath: FACTORY_PATH },
    storage,
    results: {
      'project.list': { projects: [{ id: 'p1', name: 'orca-factory-runner', kind: 'git', hostId, path: REPO }], truncated: false },
      'workspace.list': () => ({ workspaces: listed, truncated: false }),
      'workspace.create': ({ projectId, name }) => {
        created += 1
        listed.push({ id: `wt-${created}`, kind: 'worktree', name, projectId, path: `/tmp/${name}`, branch: name, hostId: 'local' })
        return { workspaceId: `wt-${created}`, terminalId: `term-${created}` }
      }
    }
  })
}

const working = (terminalId) => ({
  workspaceId: 'wt-1',
  paneKey: 'tab-1:pane-1',
  terminalId,
  state: 'working',
  receivedAt: Date.now(),
  mainAgent: { state: 'working', stateStartedAt: Date.now() }
})

const done = (terminalId, outcome) => ({
  workspaceId: 'wt-1',
  paneKey: 'tab-1:pane-1',
  terminalId,
  state: 'done',
  receivedAt: Date.now(),
  mainAgent: { state: 'done', outcome, stateStartedAt: Date.now() }
})

async function storedRun(worker, id) {
  return worker.host.data().storage[`run:${id}`]
}

test('ofs.run starts the first stage in a new workspace and ofs.validate starts nothing', async () => {
  const worker = await mountWorker(main, { host: host() })

  const report = await worker.command('ofs.validate', { projectId: 'p1' })
  assert.deepEqual(report.errors, [])
  assert.equal(worker.host.callsOf('workspace.create').length, 0)

  const started = await worker.command('ofs.run', { task: 'Add a line to README.md', projectId: 'p1' })
  assert.equal(started.status, 'running')
  const [create] = worker.host.callsOf('workspace.create')
  assert.equal(create.projectId, 'p1')
  assert.equal(create.agent, 'claude')
  assert.match(create.prompt, /^You are the implementer\./)
  assert.match(create.prompt, /## Stage: implement\n/)
  assert.match(create.prompt, /## Task\nAdd a line to README\.md\n/)

  const run = await storedRun(worker, started.id)
  assert.equal(run.stages.implement.status, 'running')
  assert.equal(run.stages.implement.terminalId, 'term-1')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('agent.status.changed done records mainAgent.outcome; working and blocked do not end the stage', async () => {
  const worker = await mountWorker(main, { host: host() })
  const { id } = await worker.command('ofs.run', { task: 'do it', projectId: 'p1' })

  // A done before the agent was ever working is the CLI idling before its prompt.
  const { outcome: _, ...early } = done('term-1').mainAgent
  await worker.emit('agent.status.changed', { ...done('term-1'), mainAgent: early })
  assert.equal((await storedRun(worker, id)).stages.implement.status, 'running')
  await worker.emit('agent.status.changed', working('term-1'))

  await worker.emit('agent.status.changed', { ...done('term-1'), state: 'blocked', mainAgent: { state: 'blocked', stateStartedAt: Date.now() } })
  assert.equal((await storedRun(worker, id)).stages.implement.status, 'running')

  await worker.emit('agent.status.changed', done('term-1', 'success'))
  await worker.emit('agent.status.changed', done('term-1', 'success'))
  const run = await storedRun(worker, id)
  assert.equal(run.stages.implement.status, 'done')
  assert.equal(run.stages.implement.outcome, 'success')
  assert.equal(run.current, 'review')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a non-local project is refused and nothing is created', async () => {
  const worker = await mountWorker(main, { host: host({ hostId: 'ssh:build-box' }) })
  await assert.rejects(worker.command('ofs.run', { task: 'do it', projectId: 'p1' }), /local projects only/)
  assert.equal(worker.host.callsOf('workspace.create').length, 0)
  await worker.deactivate()
})

test('a restarted worker keeps a run whose workspace exists and interrupts one whose workspace is gone', async () => {
  const first = await mountWorker(main, { host: host() })
  const { id } = await first.command('ofs.run', { task: 'do it', projectId: 'p1' })
  const { storage } = first.host.data()
  const workspaces = first.host.callsOf('workspace.create').map((_, index) => ({
    id: `wt-${index + 1}`, kind: 'worktree', name: 'x', projectId: 'p1', path: '/tmp/x', branch: 'x', hostId: 'local'
  }))
  await first.deactivate()

  const kept = await mountWorker(main, { host: host({ storage, workspaces }) })
  assert.equal((await storedRun(kept, id)).status, 'running')
  await kept.emit('agent.status.changed', working('term-1'))
  await kept.emit('agent.status.changed', done('term-1', 'success'))
  assert.equal((await storedRun(kept, id)).stages.implement.status, 'done')
  await kept.deactivate()

  const gone = await mountWorker(main, { host: host({ storage }) })
  const run = await storedRun(gone, id)
  assert.equal(run.status, 'interrupted')
  assert.equal(run.error.code, 'workspace_gone')
  await gone.deactivate()
})

test('the panel requests runs.start, runs.get and factory.validate take the command paths', async () => {
  const worker = await mountWorker(main, { host: host() })
  const report = await worker.request('factory.validate', { projectId: 'p1' })
  assert.deepEqual(report.errors, [])
  const { id } = await worker.request('runs.start', { task: 'do it', projectId: 'p1' })
  const run = await worker.request('runs.get', { id })
  assert.equal(run.stages.implement.status, 'running')
  assert.equal(await worker.request('runs.get', { id: 'missing' }), null)
  assert.equal(worker.host.callsOf('workspace.create').length, 1)
  await worker.deactivate()
})
