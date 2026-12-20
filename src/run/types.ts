// The run record of docs/specification.md section 3, kept in plugin storage (section 5).
import type { LoadError, Warning } from '../ofs/types.ts'

export type RunStatus = 'pending' | 'running' | 'scoring' | 'succeeded' | 'failed' | 'interrupted'

export type StageStatus = 'waiting' | 'running' | 'done' | 'failed'

export type StageRecord = {
  status: StageStatus
  terminalId?: string
  /**
   * The agent reported `working` at least once. A `done` before that is the CLI idling before it
   * took the prompt, not the end of the stage.
   */
  working?: boolean
  /** `mainAgent.outcome` of the `agent.status.changed` event that ended the stage. */
  outcome?: string
  /**
   * Set when the outcome was `unconfirmed` (Orca could not tell how the agent ended) and the stage
   * counts as done because its output file exists.
   */
  confirmedBy?: 'output'
  startedAt?: number
  endedAt?: number
}

export type ScoreRecord = {
  scorer: string
  stage: string
  label?: string
  score?: number
  passed: boolean
  rationale?: string
  error?: string
}

export type Run = {
  /** Time-sortable. */
  id: string
  projectId: string
  task: string
  /** The factory root the run was loaded from, absolute. */
  factoryRoot: string
  /** The id `workspace.create` returned. */
  workspaceId?: string
  /** The same workspace's id and path in `workspace.list`, which names it differently. */
  workspaceListId?: string
  workspacePath?: string
  baseBranch?: string
  status: RunStatus
  /** Stage name to its state, in blueprint order. */
  stages: Record<string, StageRecord>
  /** Each stage's unconditional `to`: a stage name or `end`, as the factory declared it. */
  transitions: Record<string, string>
  /** The stage the run is at. */
  current?: string
  scores: ScoreRecord[]
  /** FR-13: what the factory declared and the plugin cannot apply. */
  warnings: Warning[]
  error?: { code: string; message: string }
  createdAt: number
}

/** Statuses a run can still leave on its own. */
export const UNFINISHED: readonly RunStatus[] = ['pending', 'running', 'scoring']

/** Why `ofs.run` did not start a run. Nothing was created when `errors` is set. */
export type Refusal = { code: string; message: string; errors?: LoadError[] }
