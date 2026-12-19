// `orca plugin test .` (npm run test:plugin) runs this in Node with the runtime Orca uses.
import { assert, mount, test } from 'orca/testing'
import * as panel from './panel'

test('the panel draws its empty state', async () => {
  const view = await mount(panel)

  assert.ok(view.find({ type: 'EmptyState', label: 'No factory loaded' }))
  assert.equal(view.findAll({ role: 'button' }).length, 0)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
