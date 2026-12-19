// FR-1: reads a factory tree from disk, and `loadFactory`, the one entry point that runs the whole
// pipeline of docs/specification.md section 2: Read, Schema, Subset, Cross-file, Resolve.
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { resolveFactory } from './resolve.ts'
import type { ResolveOptions } from './resolve.ts'
import type {
  FactoryTree,
  JsonObject,
  LoadError,
  LoadResult,
  MarkdownResource,
  PromptFile
} from './types.ts'
import { isObject } from './types.ts'
import { validateFactory } from './validate.ts'
import { parseYaml } from './yaml.ts'

/** Top-level paths that only a feature outside the v0.1 subset uses (requirements section 6). */
const UNSUPPORTED_PATHS: { path: string; feature: string }[] = [
  { path: 'imports', feature: 'imports/' },
  { path: 'automations', feature: 'automations' },
  { path: 'runners', feature: 'runners' },
  { path: 'webhooks', feature: 'webhooks' },
  { path: 'benchmarks', feature: 'benchmarks' },
  { path: 'routers', feature: 'model routers' }
]

/**
 * Loads the factory rooted at `root` (the directory of `factory.yaml`): either the effective
 * factory with its warnings, or every failure of the first pipeline step that failed.
 */
export function loadFactory(root: string, options: ResolveOptions = {}): LoadResult {
  const read = readFactoryTree(root)
  if (read.errors.length > 0) {
    return { ok: false, errors: read.errors }
  }
  const errors = validateFactory(read.tree)
  if (errors.length > 0) {
    return { ok: false, errors }
  }
  return { ok: true, factory: resolveFactory(read.tree, options) }
}

/** Step 1, Read. Parses every file the subset uses; applies no rule beyond "is it readable". */
export function readFactoryTree(root: string): { tree: FactoryTree; errors: LoadError[] } {
  const errors: LoadError[] = []
  const tree: FactoryTree = {
    factory: { file: 'factory.yaml', data: {} },
    workers: [],
    scorers: [],
    promptFiles: {},
    unsupportedFiles: []
  }

  const factoryText = readText(root, 'factory.yaml', errors)
  if (factoryText === undefined) {
    return { tree, errors }
  }
  const factory = parseYaml(factoryText)
  if (!factory.ok) {
    errors.push(invalid('factory.yaml', `is not valid YAML: ${factory.message}`))
  } else if (!isObject(factory.value)) {
    errors.push(invalid('factory.yaml', 'must be a YAML mapping'))
  } else {
    tree.factory.data = factory.value
  }

  for (const { path, feature } of UNSUPPORTED_PATHS) {
    if (entryKind(join(root, path)) !== 'missing') {
      tree.unsupportedFiles.push({ feature, file: `${path}/` })
    }
  }

  tree.workers = readResources(root, 'workers', 'worker.md', tree, errors)
  tree.scorers = readResources(root, 'scorers', 'scorer.md', tree, errors)

  for (const file of promptFilesOf(tree.factory.data)) {
    tree.promptFiles[file] = readPromptFile(root, file)
  }
  return { tree, errors }
}

/** Splits a `worker.md` or `scorer.md` into its frontmatter and its raw body (OFS §3). */
export function parseMarkdownResource(
  text: string
): { ok: true; frontmatter: JsonObject; body: string } | { ok: false; message: string } {
  const lines = normalizeLineEndings(text).split('\n')
  if (!isFence(lines[0])) {
    return { ok: false, message: 'must begin with a "---" line that opens the YAML frontmatter' }
  }
  const close = lines.findIndex((line, index) => index > 0 && isFence(line))
  if (close === -1) {
    return { ok: false, message: 'has no closing "---" line after its YAML frontmatter' }
  }
  const parsed = parseYaml(lines.slice(1, close).join('\n'))
  if (!parsed.ok) {
    return { ok: false, message: `has frontmatter that is not valid YAML: ${parsed.message}` }
  }
  // An empty frontmatter, or one holding only comments, is the empty mapping.
  const frontmatter = parsed.value === null || parsed.value === undefined ? {} : parsed.value
  if (!isObject(frontmatter)) {
    return { ok: false, message: 'has frontmatter that is not a YAML mapping' }
  }
  return { ok: true, frontmatter, body: lines.slice(close + 1).join('\n') }
}

function readResources(
  root: string,
  directory: 'workers' | 'scorers',
  fileName: string,
  tree: FactoryTree,
  errors: LoadError[]
): MarkdownResource[] {
  const kind = entryKind(join(root, directory))
  if (kind === 'missing') {
    return []
  }
  if (kind !== 'directory') {
    errors.push(notFound(`${directory}/`, `must be a directory${linkNote(kind)}`))
    return []
  }
  const resources: MarkdownResource[] = []
  for (const name of readdirSync(join(root, directory)).sort()) {
    const entryPath = `${directory}/${name}`
    const entry = entryKind(join(root, directory, name))
    if (name.startsWith('@')) {
      tree.unsupportedFiles.push({ feature: '@<alias>/<name> overrides', file: `${entryPath}/` })
      continue
    }
    if (entry === 'symlink') {
      errors.push(notFound(`${entryPath}/`, 'is a symbolic link; links are not followed'))
      continue
    }
    if (entry !== 'directory') {
      continue // A stray file such as workers/README.md is not a resource.
    }
    const file = `${entryPath}/${fileName}`
    const text = readText(root, file, errors)
    if (text === undefined) {
      continue
    }
    const parsed = parseMarkdownResource(text)
    if (!parsed.ok) {
      errors.push(invalid(file, parsed.message))
      continue
    }
    resources.push({ name, file, frontmatter: parsed.frontmatter, body: parsed.body })
  }
  return resources
}

/** Every `prompt: { file }` path the blueprint names, nested scopes included. */
function promptFilesOf(factory: JsonObject): string[] {
  const files = new Set<string>()
  const visitStages = (stages: unknown): void => {
    if (!isObject(stages)) {
      return
    }
    for (const stage of Object.values(stages)) {
      if (!isObject(stage)) {
        continue
      }
      if (isObject(stage.prompt) && typeof stage.prompt.file === 'string') {
        files.add(stage.prompt.file)
      }
      visitStages(stage.stages)
    }
  }
  if (isObject(factory.blueprint)) {
    visitStages(factory.blueprint.stages)
  }
  return [...files]
}

function readPromptFile(root: string, file: string): PromptFile {
  const normalized = posix.normalize(file.replace(/\\/g, '/'))
  if (posix.isAbsolute(normalized) || normalized === '..' || normalized.startsWith('../')) {
    return { ok: false, reason: 'outside' }
  }
  const kind = entryKind(join(root, ...normalized.split('/')))
  if (kind !== 'file') {
    return { ok: false, reason: kind }
  }
  return { ok: true, text: normalizeLineEndings(readFileSync(join(root, normalized), 'utf8')) }
}

type EntryKind = 'file' | 'directory' | 'symlink' | 'other' | 'missing'

/** What is at `path`, without following a symbolic link (OFS §2). */
function entryKind(path: string): EntryKind {
  try {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) {
      return 'symlink'
    }
    return stat.isFile() ? 'file' : stat.isDirectory() ? 'directory' : 'other'
  } catch {
    return 'missing'
  }
}

function readText(root: string, file: string, errors: LoadError[]): string | undefined {
  const kind = entryKind(join(root, ...file.split('/')))
  if (kind !== 'file') {
    errors.push(
      notFound(file, kind === 'missing' ? 'does not exist' : `is not a regular file${linkNote(kind)}`)
    )
    return undefined
  }
  return readFileSync(join(root, ...file.split('/')), 'utf8').replace(/^\uFEFF/, '')
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function isFence(line: string | undefined): boolean {
  return line !== undefined && /^---[ \t]*$/.test(line)
}

function linkNote(kind: EntryKind): string {
  return kind === 'symlink' ? ' (it is a symbolic link; links are not followed)' : ''
}

function invalid(file: string, message: string): LoadError {
  return { file, code: 'schema_invalid', message }
}

function notFound(file: string, message: string): LoadError {
  return { file, code: 'not_found', message }
}
