// A scripted stand-in for the worker's `orca` object, for the run engine in plain Node. The
// scenario tests in worker/main.test.mjs run the same code against Orca's own mockHost.
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'
import { EXAMPLE } from './factory.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'ofs-project-'))
let count = 0
after(() => rmSync(scratch, { recursive: true, force: true }))

/**
 * A project directory; `factoryAt` copies a factory there (the example, or the root `from` names,
 * such as one factoryWith() built), relative to the project root.
 */
export function projectDir({ factoryAt, from = EXAMPLE } = {}) {
  const root = join(scratch, `project-${++count}`)
  mkdirSync(root, { recursive: true })
  if (factoryAt !== undefined) {
    cpSync(from, join(root, factoryAt), { recursive: true })
  }
  return root
}

export function fakeHost({ projects = [], workspaces = [], focused, settings = {}, storage = {}, create } = {}) {
  const store = new Map(Object.entries(storage))
  const state = { workspaces: [...workspaces] }
  const calls = []
  const logs = []
  let terminals = 0
  const methods = {
    'settings.get': () => ({ settings }),
    'storage.get': ({ key }) => ({ value: store.has(key) ? structuredClone(store.get(key)) : null }),
    'storage.set': ({ key, value }) => (store.set(key, structuredClone(value)), { ok: true }),
    'storage.delete': ({ key }) => (store.delete(key), { ok: true }),
    'project.list': () => ({ projects, truncated: false }),
    'workspace.list': () => ({ workspaces: state.workspaces, truncated: false }),
    'workspace.readContext': () => (focused === undefined ? null : { workspaceId: focused, branch: 'main', displayName: 'main', terminals: [] }),
    'workspace.create': (params) => {
      if (create) {
        return create(params)
      }
      const workspaceId = `wt-${state.workspaces.length + 1}`
      state.workspaces.push({ id: workspaceId, projectId: params.projectId, path: '/tmp/x', hostId: 'local', kind: 'worktree', name: params.name, branch: params.name })
      return { workspaceId, terminalId: `term-${++terminals}` }
    }
  }
  return {
    calls,
    logs,
    store,
    state,
    callsOf: (method) => calls.filter((call) => call.method === method).map((call) => call.params),
    log: (message) => logs.push(message),
    host: {
      async call(method, params) {
        calls.push({ method, params })
        const handler = methods[method]
        if (!handler) {
          throw Object.assign(new Error(`not scripted: ${method}`), { code: 'unknown_method' })
        }
        return handler(params ?? {})
      }
    }
  }
}
