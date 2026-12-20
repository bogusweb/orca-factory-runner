// Runs in plugin storage (docs/specification.md section 5, FR-14). `runs:index` holds run ids,
// newest first, at most 200; `run:<id>` holds one Run. A run is written before the index names it,
// and the index drops an id before its run is deleted, so the index never names a missing run.
import type { OrcaHost } from './host.ts'
import type { Run } from './types.ts'
import { UNFINISHED } from './types.ts'

export const INDEX_KEY = 'runs:index'
export const MAX_RUNS = 200

export function runKey(id: string): string {
  return `run:${id}`
}

export async function readIndex(orca: OrcaHost): Promise<string[]> {
  const { value } = await orca.host.call('storage.get', { key: INDEX_KEY })
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

export async function readRun(orca: OrcaHost, id: string): Promise<Run | undefined> {
  const { value } = await orca.host.call('storage.get', { key: runKey(id) })
  return value === null || value === undefined ? undefined : (value as Run)
}

/** Writes a run; a run the index does not name yet is added to its front. */
export async function saveRun(orca: OrcaHost, run: Run): Promise<void> {
  await orca.host.call('storage.set', { key: runKey(run.id), value: run })
  const index = await readIndex(orca)
  if (index.includes(run.id)) {
    return
  }
  const next = [run.id, ...index]
  const dropped = next.splice(MAX_RUNS)
  await orca.host.call('storage.set', { key: INDEX_KEY, value: next })
  for (const id of dropped) {
    await orca.host.call('storage.delete', { key: runKey(id) })
  }
}

/** Every run the index names that has not finished, newest first. */
export async function unfinishedRuns(orca: OrcaHost): Promise<Run[]> {
  const runs: Run[] = []
  for (const id of await readIndex(orca)) {
    const run = await readRun(orca, id)
    if (run !== undefined && UNFINISHED.includes(run.status)) {
      runs.push(run)
    }
  }
  return runs
}
