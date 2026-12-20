// Prompt composition (docs/specification.md section 3, FR-9).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { composePrompt, stageOutputPath } from '../src/run/prompt.ts'

const worker = { name: 'implementer', role: 'implement', systemPrompt: 'You are the implementer.\n', agent: 'claude', declared: {} }
const stage = { name: 'implement', worker: 'implementer', prompt: 'Implement the task.\n', outputs: 'A summary.', to: 'review' }

test('the first stage: worker prompt, stage, task and output, in that order', () => {
  assert.equal(
    composePrompt({ runId: 'r1', worker, stage, task: '  Add a README line. ' }),
    [
      'You are the implementer.',
      '',
      '## Stage: implement',
      'Implement the task.',
      '',
      '## Task',
      'Add a README line.',
      '',
      '## Output',
      'Expected: A summary.',
      'Before you finish, write your result to .ofs/runs/r1/implement.md',
      ''
    ].join('\n')
  )
})

test('a later stage gets the previous output, or is told none was written', () => {
  assert.match(composePrompt({ runId: 'r1', worker, stage, task: 't', previousOutput: 'did it' }), /## Input from the previous stage\ndid it\n/)
  assert.match(composePrompt({ runId: 'r1', worker, stage, task: 't', previousOutput: null }), /## Input from the previous stage\nnone was written\n/)
})

test('no Expected line when the stage declares no outputs', () => {
  const text = composePrompt({ runId: 'r1', worker, stage: { ...stage, outputs: undefined }, task: 't' })
  assert.doesNotMatch(text, /Expected:/)
  assert.equal(stageOutputPath('r1', 'review'), '.ofs/runs/r1/review.md')
})
