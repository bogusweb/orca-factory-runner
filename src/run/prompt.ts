// Prompt composition, docs/specification.md section 3 "Prompt composition" (FR-9). Pure: the
// same inputs always give the same text.
import type { EffectiveWorker, Stage } from '../ofs/types.ts'

export type PromptInput = {
  runId: string
  worker: EffectiveWorker
  stage: Stage
  task: string
  /**
   * The previous stage's output file: its text, `null` when that stage wrote none, `undefined`
   * for the first stage, which has no previous stage.
   */
  previousOutput?: string | null
}

/** Where a stage writes its result, relative to the workspace root (FR-12). */
export function stageOutputPath(runId: string, stage: string): string {
  return `.ofs/runs/${runId}/${stage}.md`
}

export function composePrompt(input: PromptInput): string {
  const { runId, worker, stage, task, previousOutput } = input
  const parts = [
    worker.systemPrompt.trim(),
    `## Stage: ${stage.name}\n${stage.prompt.trim()}`,
    `## Task\n${task.trim()}`
  ]
  if (previousOutput !== undefined) {
    const text = previousOutput === null ? 'none was written' : previousOutput.trim()
    parts.push(`## Input from the previous stage\n${text}`)
  }
  const output = ['## Output']
  if (stage.outputs !== undefined && stage.outputs.trim() !== '') {
    output.push(`Expected: ${stage.outputs.trim()}`)
  }
  output.push(`Before you finish, write your result to ${stageOutputPath(runId, stage.name)}`)
  parts.push(output.join('\n'))
  return `${parts.join('\n\n')}\n`
}
