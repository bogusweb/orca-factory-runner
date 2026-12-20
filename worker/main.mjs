// The plugin's own worker. Orca starts it on a command, an event or a panel request, and may stop
// it at any time, so nothing here lives only in memory (AGENTS.md, "Keep the worker restartable"):
// every run is in plugin storage, and `activate` reconciles the unfinished ones.
import { handleAgentStatus, reconcileRuns, startRun, validateProject } from '../src/run/engine.ts'
import { readRun } from '../src/run/store.ts'

/** @param {import('orca/worker').OrcaWorkerApi} orca */
export default async function activate(orca) {
  // Storage writes are read-modify-write: run one engine step at a time.
  let queue = Promise.resolve()
  const serial = (step) => {
    const result = queue.then(step)
    queue = result.catch(() => {})
    return result
  }

  // A command and its panel request share one function, so the panel, the palette and
  // `orca plugin dev request` all take the same path (specification sections 6 and 7).
  const run = (args) =>
    serial(async () => {
      try {
        const started = await startRun(orca, args ?? {})
        // Answers must be JSON: no undefined fields.
        return JSON.parse(JSON.stringify({
          id: started.id,
          status: started.status,
          workspaceId: started.workspaceId,
          warnings: started.warnings,
          error: started.error
        }))
      } catch (error) {
        orca.log(`ofs.run refused: ${describe(error)}`)
        throw error
      }
    })

  const validate = (args) =>
    serial(async () => {
      const report = await validateProject(orca, args ?? {})
      for (const error of report.errors) {
        orca.log(`ofs.validate: error ${error.code} at ${error.file}${error.key ? ` ${error.key}` : ''}: ${error.message}`)
      }
      for (const warning of report.warnings) {
        orca.log(`ofs.validate: warning ${warning.code} at ${warning.file} ${warning.key}: ${warning.message}`)
      }
      orca.log(`ofs.validate: ${report.errors.length} error(s), ${report.warnings.length} warning(s)`)
      return report
    })

  orca.commands.register('ofs.run', (args) => run(args))
  orca.commands.register('ofs.validate', (args) => validate(args))
  orca.panels.handle('runs.start', (input) => run(input))
  orca.panels.handle('factory.validate', (input) => validate(input))
  orca.panels.handle('runs.get', async ({ id }) => (await readRun(orca, id)) ?? null)

  orca.events.on('agent.status.changed', (event) =>
    serial(() => handleAgentStatus(orca, event)).catch((error) => {
      orca.log(`agent.status.changed not handled: ${describe(error)}`)
    })
  )

  await serial(() => reconcileRuns(orca)).catch((error) => {
    orca.log(`could not reconcile unfinished runs: ${describe(error)}`)
  })
}

function describe(error) {
  return error && typeof error === 'object' && 'code' in error ? `${error.code}: ${error.message}` : String(error)
}
