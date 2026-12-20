// Steps 2 to 4 of the loading pipeline (docs/specification.md section 2): the version and the
// schemas (FR-2, FR-4), then the v0.1 subset (FR-5), then the cross-file rules (FR-3). Each step
// runs only when the one before it passed, so an invalid file is reported as invalid, never as
// unsupported, and a rule is checked only on a tree the plugin could run.
import { agentForHarnessType, supportedHarnessTypes } from './agents.ts'
import { validateAgainstSchema } from './schema.ts'
import type { FactoryTree, JsonObject, LoadError, MarkdownResource } from './types.ts'
import { formatKey, isObject, SUPPORTED_SCHEMA_VERSION } from './types.ts'

type Path = (string | number)[]

export function validateFactory(tree: FactoryTree): LoadError[] {
  const version = checkVersion(tree)
  if (version) {
    return [version]
  }
  for (const step of [checkSchemas, checkSubset, checkCrossFileRules]) {
    const errors = step(tree)
    if (errors.length > 0) {
      return errors
    }
  }
  return []
}

// ---------------------------------------------------------------------------------------------
// FR-4: only schemaVersion "0.2.0". Checked before the schemas, because OFS §1 has a tool select
// the schema by the declared version, and the plugin has none for any other.

function checkVersion(tree: FactoryTree): LoadError | undefined {
  const { file, data } = tree.factory
  if (!Object.hasOwn(data, 'schemaVersion')) {
    return undefined // The schema step reports the missing key.
  }
  const declared = data.schemaVersion
  if (declared === SUPPORTED_SCHEMA_VERSION) {
    return undefined
  }
  return {
    file,
    key: 'schemaVersion',
    code: 'unsupported_version',
    message: `schemaVersion ${JSON.stringify(declared)} is not supported: this plugin loads only Open Factory Spec schemaVersion "${SUPPORTED_SCHEMA_VERSION}"`
  }
}

// ---------------------------------------------------------------------------------------------
// FR-2: every file against its vendored schema.

function checkSchemas(tree: FactoryTree): LoadError[] {
  const failures = [validateAgainstSchema('factory', tree.factory.file, tree.factory.data)]
  for (const worker of tree.workers) {
    failures.push(validateAgainstSchema('worker', worker.file, worker.frontmatter))
  }
  for (const scorer of tree.scorers) {
    failures.push(validateAgainstSchema('scorer', scorer.file, scorer.frontmatter))
  }
  return failures.filter((failure) => failure !== undefined)
}

// ---------------------------------------------------------------------------------------------
// FR-5: everything outside the v0.1 subset (requirements section 6, specification section 2.1).

function checkSubset(tree: FactoryTree): LoadError[] {
  const failures: LoadError[] = []
  const unsupported = (file: string, path: Path, feature: string, detail?: string): void => {
    failures.push({
      file,
      ...(path.length > 0 ? { key: formatKey(path) } : {}),
      code: 'unsupported_feature',
      message: `unsupported in v0.1: ${feature}${detail ? ` (${detail})` : ''}`
    })
  }

  for (const { file, feature } of tree.unsupportedFiles) {
    unsupported(file, [], feature)
  }

  const { file, data } = tree.factory
  for (const key of ['secrets', 'mcpServers', 'hooks', 'integrations', 'cloudProviders']) {
    if (isUsed(data[key])) {
      unsupported(file, [key], key)
    }
  }
  if (data.networkPolicy !== undefined && data.networkPolicy !== null) {
    unsupported(file, ['networkPolicy'], 'networkPolicy')
  }
  if (Object.hasOwn(data, 'extends')) {
    unsupported(file, ['extends'], 'extends')
  }
  const defaultsKey = Object.hasOwn(data, 'agentDefaults') ? 'agentDefaults' : 'workerDefaults'
  if (isObject(data[defaultsKey])) {
    checkExecutionSettings(file, [defaultsKey], data[defaultsKey], unsupported)
  }
  if (isObject(data.scorerDefaults)) {
    checkExecutionSettings(file, ['scorerDefaults'], data.scorerDefaults, unsupported)
  }
  if (isObject(data.blueprint)) {
    checkBlueprint(file, data.blueprint, unsupported)
  } else {
    unsupported(file, ['blueprint'], 'a factory without a blueprint', 'v0.1 runs the stages of a blueprint')
  }

  for (const worker of tree.workers) {
    const settings = worker.frontmatter
    if (Object.hasOwn(settings, 'extends')) {
      unsupported(worker.file, ['extends'], 'extends')
    }
    if (Object.hasOwn(settings, 'spawnableBy')) {
      unsupported(worker.file, ['spawnableBy'], 'spawnableBy')
    }
    if (settings.networkPolicy !== undefined && settings.networkPolicy !== null) {
      unsupported(worker.file, ['networkPolicy'], 'networkPolicy')
    }
    checkExecutionSettings(worker.file, [], settings, unsupported)
  }

  for (const scorer of tree.scorers) {
    const settings = scorer.frontmatter
    if (Object.hasOwn(settings, 'extends')) {
      unsupported(scorer.file, ['extends'], 'extends')
    }
    if (Object.hasOwn(settings, 'workers')) {
      unsupported(scorer.file, ['workers'], 'scorers that target workers', 'v0.1 scorers target stages')
    }
    if (Object.hasOwn(settings, 'scopeMode')) {
      unsupported(scorer.file, ['scopeMode'], 'scorers with scopeMode: task', 'v0.1 scorers target stages')
    }
    checkExecutionSettings(scorer.file, [], settings, unsupported)
  }
  return failures
}

type Unsupported = (file: string, path: Path, feature: string, detail?: string) => void

/** `model`, `harness`, `secrets`, `mcpServers`, `hooks` wherever they may appear. */
function checkExecutionSettings(file: string, at: Path, settings: JsonObject, unsupported: Unsupported): void {
  for (const key of ['secrets', 'mcpServers', 'hooks']) {
    if (isUsed(settings[key])) {
      unsupported(file, [...at, key], key)
    }
  }
  if (typeof settings.model === 'string' && settings.model.startsWith('router:')) {
    unsupported(file, [...at, 'model'], 'model routers', settings.model)
  }
  const harness = settings.harness
  if (!isObject(harness)) {
    return
  }
  if (harness.auth !== undefined && harness.auth !== null) {
    unsupported(file, [...at, 'harness', 'auth'], 'harness.auth', 'agents sign in through their own CLI')
  }
  if (typeof harness.type === 'string' && agentForHarnessType(harness.type) === undefined) {
    unsupported(
      file,
      [...at, 'harness', 'type'],
      `harness type ${JSON.stringify(harness.type)}`,
      `Orca has no agent for it; supported types: ${supportedHarnessTypes().join(', ')}`
    )
  }
}

function checkBlueprint(file: string, blueprint: JsonObject, unsupported: Unsupported): void {
  const at: Path = ['blueprint']
  if (Object.hasOwn(blueprint, 'extends')) {
    unsupported(file, [...at, 'extends'], 'imported scopes')
    return
  }
  if (typeof blueprint.worker === 'string' && blueprint.worker.includes('/')) {
    unsupported(file, [...at, 'worker'], 'shared worker references')
  }
  if (isObject(blueprint.start) && Array.isArray(blueprint.start.to)) {
    unsupported(file, [...at, 'start', 'to'], 'conditional transitions')
  }
  const stages = isObject(blueprint.stages) ? blueprint.stages : {}
  for (const [name, stage] of Object.entries(stages)) {
    if (!isObject(stage)) {
      continue
    }
    const stageAt: Path = [...at, 'stages', name]
    if (Object.hasOwn(stage, 'extends')) {
      unsupported(file, [...stageAt, 'extends'], 'imported scopes')
    }
    if (Object.hasOwn(stage, 'stages') || Object.hasOwn(stage, 'start')) {
      unsupported(file, [...stageAt, Object.hasOwn(stage, 'stages') ? 'stages' : 'start'], 'nested scopes')
    }
    if (Object.hasOwn(stage, 'gates')) {
      unsupported(file, [...stageAt, 'gates'], 'gates')
    }
    if (Array.isArray(stage.to)) {
      unsupported(file, [...stageAt, 'to'], 'conditional transitions')
    }
    if (typeof stage.worker === 'string' && stage.worker.includes('/')) {
      unsupported(file, [...stageAt, 'worker'], 'shared worker references')
    }
  }
}

/** A list or map counts once it has an entry: `[]` and `{}` only clear an inherited value. */
function isUsed(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0
  }
  return isObject(value) ? Object.keys(value).length > 0 : value !== undefined && value !== null
}

// ---------------------------------------------------------------------------------------------
// FR-3: the rules that span files. Stage names that are empty, contain "/", or are `start`, `end`
// or `foreman` never reach this step: the factory schema's `blueprintStageName` rejects them, and
// a repeated name is a duplicate YAML key, which the Read step rejects. Global uniqueness across
// nested scopes needs no check while nested scopes are refused.

function checkCrossFileRules(tree: FactoryTree): LoadError[] {
  const failures: LoadError[] = []
  const { file } = tree.factory
  const blueprint = tree.factory.data.blueprint as JsonObject
  const stages = blueprint.stages as Record<string, JsonObject>
  const workers = new Map(tree.workers.map((worker) => [worker.name, worker]))

  // Exactly one foreman (OFS §5.2), and it drives the root scope (OFS §5.3).
  const foremen = tree.workers.filter((worker) => worker.frontmatter.workerRole === 'foreman')
  if (foremen.length === 0) {
    failures.push({
      file: 'workers/',
      code: 'rule_violation',
      message: 'no worker has workerRole: foreman; exactly one worker must'
    })
  }
  for (const extra of foremen.slice(1)) {
    failures.push({
      file: extra.file,
      key: 'workerRole',
      code: 'rule_violation',
      message: `a second foreman: ${foremen[0].file} already has workerRole: foreman, and exactly one worker may`
    })
  }
  const root = blueprint.worker as string
  if (!workers.has(root)) {
    failures.push(missingWorker(file, ['blueprint', 'worker'], root))
  } else if (workers.get(root)?.frontmatter.workerRole !== 'foreman') {
    failures.push({
      file,
      key: 'blueprint.worker',
      code: 'rule_violation',
      message: `the blueprint's worker must be the foreman; "${root}" does not have workerRole: foreman`
    })
  }

  // Every stage's worker, prompt file and transition target exists.
  for (const [name, stage] of Object.entries(stages)) {
    const at: Path = ['blueprint', 'stages', name]
    const worker = stage.worker as string
    if (!workers.has(worker)) {
      failures.push(missingWorker(file, [...at, 'worker'], worker))
    }
    if (isObject(stage.prompt)) {
      const promptFile = stage.prompt.file as string
      const read = tree.promptFiles[promptFile]
      if (!read?.ok) {
        failures.push({
          file,
          key: formatKey([...at, 'prompt', 'file']),
          code: read?.reason === 'outside' ? 'rule_violation' : 'not_found',
          message: promptFileProblem(promptFile, read?.ok === false ? read.reason : 'missing')
        })
      }
    }
    const to = stage.to as string
    if (to !== 'end' && !Object.hasOwn(stages, to)) {
      failures.push({
        file,
        key: formatKey([...at, 'to']),
        code: 'not_found',
        message: `"${to}" is not a stage of this blueprint; a transition targets a sibling stage or end`
      })
    }
  }

  // start.to targets a sibling stage, never end; end is reachable from start (OFS §5.3).
  const entry = (blueprint.start as JsonObject).to as string
  if (entry === 'end') {
    failures.push({
      file,
      key: 'blueprint.start.to',
      code: 'rule_violation',
      message: 'start.to must name a stage of this blueprint, not end'
    })
  } else if (!Object.hasOwn(stages, entry)) {
    failures.push({
      file,
      key: 'blueprint.start.to',
      code: 'not_found',
      message: `"${entry}" is not a stage of this blueprint`
    })
  } else {
    const path = pathFromStart(entry, stages)
    if (path.at(-1) !== 'end' && !failures.some((failure) => failure.key?.endsWith('.to'))) {
      failures.push({
        file,
        key: 'blueprint.start.to',
        code: 'rule_violation',
        message: `end is not reachable from start: ${['start', ...path].join(' -> ')} repeats`
      })
    }
  }

  failures.push(...checkScorers(tree.scorers, stages))
  return failures
}

/** The stages `start` passes through in order, ending with `end`, or with the stage that loops. */
export function pathFromStart(entry: string, stages: Record<string, JsonObject>): string[] {
  const path: string[] = []
  let current = entry
  while (current !== 'end' && Object.hasOwn(stages, current) && !path.includes(current)) {
    path.push(current)
    current = stages[current].to as string
  }
  path.push(current)
  return path
}

function checkScorers(scorers: MarkdownResource[], stages: Record<string, JsonObject>): LoadError[] {
  const failures: LoadError[] = []
  const seenNames = new Map<string, string>()
  for (const scorer of scorers) {
    const settings = scorer.frontmatter
    const fail = (key: string | undefined, code: 'rule_violation' | 'not_found', message: string): void => {
      failures.push({ file: scorer.file, ...(key === undefined ? {} : { key }), code, message })
    }
    const name = settings.name as string
    const earlier = seenNames.get(name)
    if (earlier !== undefined) {
      fail('name', 'rule_violation', `the scorer name "${name}" is already used by ${earlier}; names are unique`)
    } else {
      seenNames.set(name, scorer.file)
    }
    if (scorer.body.trim() === '') {
      fail(undefined, 'rule_violation', 'the rubric is empty: write it as the body below the frontmatter')
    }
    ;(settings.stages as string[]).forEach((stage, index) => {
      if (!Object.hasOwn(stages, stage)) {
        fail(formatKey(['stages', index]), 'not_found', `"${stage}" is not a stage of the blueprint`)
      }
    })

    // OFS §5.7: unique values, at least one label at or above passingScore and one below it.
    const labels = settings.labels as { value: string; score: number }[]
    const passingScore = settings.passingScore as number
    const values = new Set<string>()
    labels.forEach((label, index) => {
      if (values.has(label.value)) {
        fail(formatKey(['labels', index, 'value']), 'rule_violation', `the label value "${label.value}" appears twice; values are unique`)
      }
      values.add(label.value)
    })
    if (!labels.some((label) => label.score >= passingScore)) {
      fail('labels', 'rule_violation', `no label scores at or above passingScore ${passingScore}, so no verdict could pass`)
    }
    if (!labels.some((label) => label.score < passingScore)) {
      fail('labels', 'rule_violation', `no label scores below passingScore ${passingScore}, so no verdict could fail`)
    }
  }
  return failures
}

function missingWorker(file: string, path: Path, worker: string): LoadError {
  return {
    file,
    key: formatKey(path),
    code: 'not_found',
    message: `the worker "${worker}" does not exist: there is no workers/${worker}/worker.md`
  }
}

function promptFileProblem(file: string, reason: string): string {
  switch (reason) {
    case 'outside':
      return `the prompt file "${file}" is outside the factory root`
    case 'missing':
      return `the prompt file "${file}" does not exist`
    case 'symlink':
      return `the prompt file "${file}" is a symbolic link; links are not followed`
    default:
      return `the prompt file "${file}" is not a regular file`
  }
}
