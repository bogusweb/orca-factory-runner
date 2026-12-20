// The run engine (docs/specification.md section 3): starts a run's first stage, ends a stage on
// `agent.status.changed`, and reconciles unfinished runs when the worker starts. Every function
// takes the worker's `orca` and persists the run after each transition (FR-14).
//
// Issue #3 runs one stage. When that stage succeeds and its `to` names another stage, the run
// waits there; starting later stages with `agent.launch` is issue #4.
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, join, normalize, relative } from 'node:path'
import { DEFAULT_AGENT } from '../ofs/agents.ts'
import { loadFactory } from '../ofs/load.ts'
import type { EffectiveFactory, LoadError, Warning } from '../ofs/types.ts'
import { CodedError } from './host.ts'
import type { OrcaHost } from './host.ts'
import { composePrompt, stageOutputPath } from './prompt.ts'
import { saveRun, unfinishedRuns } from './store.ts'
import type { Run, StageRecord } from './types.ts'

export type Settings = { factoryPath: string; defaultAgent: string }

export type Project = { id: string; name: string; hostId: string | null; path: string }

/** What `ofs.validate` reports. */
export type ValidateReport = {
  projectId: string
  factoryRoot?: string
  errors: LoadError[]
  warnings: Warning[]
}

/** The `agent.status.changed` fields the engine reads. */
export type AgentStatusEvent = {
  terminalId?: string
  workspaceListId?: string
  state?: string
  mainAgent?: { state?: string; outcome?: string }
}

export async function readSettings(orca: OrcaHost): Promise<Settings> {
  const { settings } = await orca.host.call('settings.get', {})
  const factoryPath = typeof settings?.factoryPath === 'string' ? settings.factoryPath.trim() : ''
  const agent = typeof settings?.defaultAgent === 'string' ? settings.defaultAgent.trim() : ''
  return { factoryPath, defaultAgent: agent === '' ? DEFAULT_AGENT : agent }
}

/**
 * The project a command acts on: the one `projectId` names, else the focused workspace's project.
 * Only a local project is accepted; the worker always runs on this machine.
 */
export async function resolveProject(orca: OrcaHost, projectId?: unknown): Promise<Project> {
  let id = typeof projectId === 'string' && projectId !== '' ? projectId : undefined
  if (id === undefined) {
    const context = await orca.host.call('workspace.readContext', {})
    const workspaceId = context?.workspaceId
    if (typeof workspaceId !== 'string') {
      throw new CodedError('invalid_params', 'No workspace is focused: focus a workspace of the project, or pass projectId.')
    }
    const { workspaces } = await orca.host.call('workspace.list', {})
    const row = (workspaces as { id: string; projectId?: string | null }[]).find((each) => each.id === workspaceId)
    if (typeof row?.projectId !== 'string') {
      throw new CodedError('invalid_params', `The focused workspace ${workspaceId} belongs to no project Orca lists.`)
    }
    id = row.projectId
  }
  const { projects } = await orca.host.call('project.list', {})
  const project = (projects as Project[]).find((each) => each.id === id)
  if (project === undefined) {
    throw new CodedError('invalid_params', `Orca lists no project with id ${id}.`)
  }
  if (project.hostId !== 'local') {
    throw new CodedError(
      'not_permitted',
      `Project "${project.name}" runs on ${project.hostId ?? 'an unknown host'}; v0.1 runs local projects only (SSH and WSL are not supported).`
    )
  }
  return project
}

/**
 * Where the project's factory is (specification section 2): the project root when it holds a
 * `factory.yaml`, else the `factoryPath` directory, relative to the project root. Undefined when
 * neither has one.
 */
export function findFactoryRoot(projectPath: string, factoryPath: string): string | undefined {
  if (isFile(join(projectPath, 'factory.yaml'))) {
    return projectPath
  }
  if (factoryPath === '') {
    return undefined
  }
  const root = normalize(join(projectPath, factoryPath))
  const inside = relative(projectPath, root)
  if (isAbsolute(factoryPath) || inside.startsWith('..')) {
    return undefined
  }
  return isFile(join(root, 'factory.yaml')) ? root : undefined
}

function noFactoryMessage(project: Project, factoryPath: string): string {
  const where = factoryPath === '' ? 'the project root' : `the project root or in "${factoryPath}" (setting factoryPath)`
  return `No factory in project "${project.name}": no factory.yaml in ${where}.`
}

/** `ofs.validate`: loads the factory and reports, starting nothing. */
export async function validateProject(orca: OrcaHost, args: { projectId?: unknown } = {}): Promise<ValidateReport> {
  const project = await resolveProject(orca, args.projectId)
  const settings = await readSettings(orca)
  const root = findFactoryRoot(project.path, settings.factoryPath)
  if (root === undefined) {
    return {
      projectId: project.id,
      errors: [{ file: 'factory.yaml', code: 'not_found', message: noFactoryMessage(project, settings.factoryPath) }],
      warnings: []
    }
  }
  const result = loadFactory(root, { defaultAgent: settings.defaultAgent })
  return result.ok
    ? { projectId: project.id, factoryRoot: root, errors: [], warnings: result.factory.warnings }
    : { projectId: project.id, factoryRoot: root, errors: result.errors, warnings: [] }
}

/**
 * `ofs.run`: loads the factory and starts its first stage in a new workspace. A project without a
 * factory, or with one that does not load, is refused before anything is created.
 */
export async function startRun(
  orca: OrcaHost,
  args: { task?: unknown; projectId?: unknown },
  now: () => number = Date.now
): Promise<Run> {
  const task = typeof args.task === 'string' ? args.task.trim() : ''
  if (task === '') {
    throw new CodedError('invalid_params', 'ofs.run needs a task: { "task": "<what to do>" }.')
  }
  const project = await resolveProject(orca, args.projectId)
  const settings = await readSettings(orca)
  const root = findFactoryRoot(project.path, settings.factoryPath)
  if (root === undefined) {
    throw new CodedError('not_found', noFactoryMessage(project, settings.factoryPath))
  }
  const loaded = loadFactory(root, { defaultAgent: settings.defaultAgent })
  if (!loaded.ok) {
    throw new CodedError(
      'invalid_params',
      `The factory in ${root} does not load (${loaded.errors.length} error(s)); nothing was started.`,
      { errors: loaded.errors }
    )
  }
  const factory = loaded.factory
  const run = newRun(project.id, task, root, factory, now())
  for (const warning of run.warnings) {
    orca.log?.(`run ${run.id}: warning ${warning.code} at ${warning.file} ${warning.key}: ${warning.message}`)
  }
  await saveRun(orca, run)
  return startFirstStage(orca, run, factory, now)
}

async function startFirstStage(orca: OrcaHost, run: Run, factory: EffectiveFactory, now: () => number): Promise<Run> {
  const stage = factory.stages[0]
  const worker = factory.workers[stage.worker]
  const prompt = composePrompt({ runId: run.id, worker, stage, task: run.task })
  let created: { workspaceId: string; terminalId?: string }
  try {
    created = await orca.host.call('workspace.create', {
      projectId: run.projectId,
      name: `ofs-${run.id}`,
      agent: worker.agent,
      prompt
    })
  } catch (error) {
    return fail(orca, run, stage.name, error, now)
  }
  run.workspaceId = created.workspaceId
  if (typeof created.terminalId !== 'string') {
    return fail(orca, run, stage.name, new CodedError('action_failed', `workspace.create started no ${worker.agent} agent`), now)
  }
  await locateWorkspace(orca, run)
  run.status = 'running'
  run.current = stage.name
  run.stages[stage.name] = { status: 'running', terminalId: created.terminalId, startedAt: now() }
  await saveRun(orca, run)
  orca.log?.(`run ${run.id}: stage ${stage.name} started (${worker.agent}, terminal ${created.terminalId})`)
  return run
}

/**
 * Ends the stage whose terminal reported `done` (FR-10). A repeated `done` for a stage that has
 * already ended changes nothing. Returns the run it changed, if any.
 */
export async function handleAgentStatus(
  orca: OrcaHost,
  event: AgentStatusEvent,
  now: () => number = Date.now
): Promise<Run | undefined> {
  const state = event.mainAgent?.state
  if ((state !== 'done' && state !== 'working') || typeof event.terminalId !== 'string') {
    return undefined
  }
  for (const run of await unfinishedRuns(orca)) {
    const name = Object.keys(run.stages).find((stage) => {
      const record = run.stages[stage]
      return record.status === 'running' && record.terminalId === event.terminalId
    })
    if (name === undefined) {
      continue
    }
    const record = run.stages[name]
    if (run.workspaceListId === undefined && typeof event.workspaceListId === 'string') {
      run.workspaceListId = event.workspaceListId
    }
    if (state === 'working') {
      if (record.working) {
        return undefined
      }
      record.working = true
      await saveRun(orca, run)
      return run
    }
    if (!record.working) {
      // The CLI reports done while it waits for its first prompt; the stage has not begun.
      orca.log?.(`run ${run.id}: stage ${name} reported done before it was working; still waiting`)
      return undefined
    }
    orca.log?.(`run ${run.id}: stage ${name} done event ${JSON.stringify(event)}`)
    const outcome = event.mainAgent?.outcome ?? 'unconfirmed'
    record.outcome = outcome
    record.endedAt = now()
    if (outcome === 'unconfirmed' && outputWritten(run, name)) {
      // Orca could not tell how the agent ended (Claude Code on Orca 1.4.312 reports no outcome),
      // but the agent wrote the stage output the prompt asked for: the stage finished.
      record.confirmedBy = 'output'
    } else if (outcome !== 'success') {
      record.status = 'failed'
      run.status = 'failed'
      run.error = { code: 'stage_failed', message: `stage ${name} ended with outcome ${outcome}` }
      await saveRun(orca, run)
      orca.log?.(`run ${run.id}: stage ${name} failed (${outcome})`)
      return run
    }
    record.status = 'done'
    const next = nextStage(run, name)
    if (next === 'end') {
      run.status = 'succeeded'
      run.current = undefined
    } else {
      // Issue #4 starts it with agent.launch; until then the run waits at that stage.
      run.current = next
    }
    await saveRun(orca, run)
    orca.log?.(`run ${run.id}: stage ${name} done (${outcome}), next ${next}`)
    return run
  }
  return undefined
}

/** The stage output file exists in the run's workspace (specification section 3, "Stage outputs"). */
function outputWritten(run: Run, stage: string): boolean {
  return run.workspacePath !== undefined && isFile(join(run.workspacePath, stageOutputPath(run.id, stage)))
}

type WorkspaceRow = { id: string; name?: string; path?: string }

/**
 * `workspace.create` answers with an id that `workspace.list` does not use, so the run also keeps
 * the list's id and path for the row named after it.
 */
async function locateWorkspace(orca: OrcaHost, run: Run): Promise<void> {
  try {
    const { workspaces } = await orca.host.call('workspace.list', {})
    const row = (workspaces as WorkspaceRow[]).find((each) => isRunWorkspace(run, each))
    if (row !== undefined) {
      run.workspaceListId = row.id
      run.workspacePath = row.path
    }
  } catch (error) {
    orca.log?.(`run ${run.id}: could not look the workspace up: ${(error as Error).message}`)
  }
}

function isRunWorkspace(run: Run, row: WorkspaceRow): boolean {
  return (
    row.id === run.workspaceId ||
    (run.workspaceListId !== undefined && row.id === run.workspaceListId) ||
    (run.workspacePath !== undefined && row.path === run.workspacePath) ||
    row.name === `ofs-${run.id}`
  )
}

/**
 * FR-14, on worker start: an unfinished run whose workspace is gone is `interrupted`; any other
 * keeps waiting at its stage for the next `agent.status.changed`.
 */
export async function reconcileRuns(orca: OrcaHost, now: () => number = Date.now): Promise<Run[]> {
  const runs = await unfinishedRuns(orca)
  if (runs.length === 0) {
    return []
  }
  const { workspaces } = await orca.host.call('workspace.list', { includeStatus: true })
  const rows = workspaces as WorkspaceRow[]
  const changed: Run[] = []
  for (const run of runs) {
    if (run.workspaceId !== undefined && rows.some((row) => isRunWorkspace(run, row))) {
      continue
    }
    run.status = 'interrupted'
    run.error = {
      code: 'workspace_gone',
      message: run.workspaceId === undefined
        ? 'the worker stopped before the run had a workspace'
        : `workspace ${run.workspaceId} no longer exists`
    }
    for (const record of Object.values(run.stages)) {
      if (record.status === 'running') {
        record.endedAt = now()
      }
    }
    await saveRun(orca, run)
    orca.log?.(`run ${run.id}: interrupted (${run.error.message})`)
    changed.push(run)
  }
  return changed
}

function newRun(projectId: string, task: string, factoryRoot: string, factory: EffectiveFactory, at: number): Run {
  const stages: Record<string, StageRecord> = {}
  const order: Record<string, string> = {}
  for (const stage of factory.stages) {
    stages[stage.name] = { status: 'waiting' }
    order[stage.name] = stage.to
  }
  return {
    id: newRunId(at),
    projectId,
    task,
    factoryRoot,
    status: 'pending',
    stages,
    transitions: order,
    scores: [],
    warnings: factory.warnings,
    createdAt: at
  }
}

function nextStage(run: Run, stage: string): string {
  return run.transitions[stage] ?? 'end'
}

/** Sorts by creation time as a string: a fixed-width base-36 timestamp, then randomness. */
export function newRunId(at: number): string {
  const time = at.toString(36).padStart(9, '0')
  const random = Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0')
  return `${time}-${random}`
}

async function fail(orca: OrcaHost, run: Run, stage: string, error: unknown, now: () => number): Promise<Run> {
  const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'action_failed'
  const message = error instanceof Error ? error.message : String(error)
  run.status = 'failed'
  run.current = stage
  run.stages[stage] = { ...run.stages[stage], status: 'failed', endedAt: now() }
  run.error = { code, message }
  await saveRun(orca, run)
  orca.log?.(`run ${run.id}: stage ${stage} could not start: ${code}: ${message}`)
  return run
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile()
}
