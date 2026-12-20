// Smoke test of the skeleton: the manifest keeps the shape docs/specification.md section 1 fixes.
// Plain node:test with no `orca` import, so `npm test` runs it without Orca installed.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('orca-plugin.json', root), 'utf8'))

test('targets manifest format 2, the trusted-worker profile and host API 1', () => {
  assert.equal(manifest.manifestVersion, 2)
  assert.equal(manifest.execution, 'trusted-worker')
  assert.equal(manifest.pluginApi, 1)
})

test('requests exactly the eight capabilities of the specification (NFR-3)', () => {
  assert.deepEqual(
    manifest.capabilities.map((capability) => capability.kind),
    [
      'workspace:read',
      'workspace:create',
      'workspace:write',
      'agent:launch',
      'agent:read',
      'terminal:read',
      'storage:own',
      'settings:own'
    ]
  )
  for (const capability of manifest.capabilities) {
    assert.deepEqual(Object.keys(capability), ['kind'])
  }
})

test('names files that exist', () => {
  const named = [manifest.main, ...manifest.contributes.panels.map((panel) => panel.entry)]
  for (const file of named) {
    assert.ok(existsSync(new URL(file, root)), `${file} exists`)
  }
})

test('is MIT-licensed, in the manifest and in LICENSE', () => {
  assert.equal(manifest.license, 'MIT')
  assert.match(readFileSync(new URL('LICENSE', root), 'utf8'), /^MIT License\n/)
})

test('declares the commands, the event and the settings the worker answers (issue #3)', () => {
  assert.deepEqual(manifest.contributes.commands.map((command) => command.id), ['ofs.run', 'ofs.validate'])
  assert.deepEqual(manifest.contributes.events, [{ on: 'agent.status.changed' }])
  assert.deepEqual(
    manifest.contributes.settings.map(({ key, type, default: value }) => [key, type, value]),
    [
      ['factoryPath', 'string', ''],
      ['defaultAgent', 'string', 'claude']
    ]
  )
  const worker = readFileSync(new URL(manifest.main, root), 'utf8')
  for (const command of manifest.contributes.commands) {
    assert.ok(worker.includes(`orca.commands.register('${command.id}'`), `the worker registers ${command.id}`)
  }
})
