// `orca plugin test .` (npm run test:plugin) runs activate(orca) with the orca object Orca
// passes, over a mock host.
import { assert, mountWorker, test } from 'orca/testing'
import * as main from './main.mjs'

test('the worker activates without calling the host', async () => {
  const worker = await mountWorker(main)

  assert.deepEqual(worker.host.calls, [])
  assert.deepEqual(worker.posts, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
