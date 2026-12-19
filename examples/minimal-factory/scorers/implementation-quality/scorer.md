---
name: Implementation quality
description: Grades whether the implement stage produced a focused, verified change.
stages:
  - implement
labels:
  - value: approve
    score: 1.0
    description: The change does the task, stays in scope, and its tests ran and passed.
  - value: insufficient_evidence
    score: 0.5
    description: The change looks right, but the tests were not run or do not cover it.
  - value: block
    score: 0.0
    description: The change is wrong, out of scope, or breaks a test.
passingScore: 0.8
samplingRate: 100
---
Grade the completed implement stage as a strict maintainer.

1. Check that the diff does what the task asks and nothing unrelated.
2. Check that the stage output lists the tests it ran and that they passed.
3. Answer approve only when the change could be merged as it is; insufficient_evidence when the
   verification is missing or incomplete; block on a correctness or scope problem.
