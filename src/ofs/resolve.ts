// Step 5 of the loading pipeline (FR-6): the effective factory the run engine uses. Runs only on a
// tree that passed validation, so it trusts shapes the schema and the cross-file rules guarantee.
//
// Inheritance follows OFS §4, on two independent chains:
//   workers:  factory.yaml workerDefaults (or its alias agentDefaults) -> workers/<name>/worker.md
//   scorers:  factory.yaml scorerDefaults -> scorers/<slug>/scorer.md (never workerDefaults)
import { agentForHarnessType, DEFAULT_AGENT } from './agents.ts'
import type {
  EffectiveFactory,
  EffectiveScorer,
  EffectiveWorker,
  FactoryTree,
  JsonObject,
  MarkdownResource,
  ScorerLabel,
  Stage,
  Warning
} from './types.ts'
import { isObject } from './types.ts'
import { pathFromStart } from './validate.ts'

export type ResolveOptions = {
  /** The Orca agent for a worker that names only a `model`, or nothing (setting `defaultAgent`). */
  defaultAgent?: string
}

/** A value and where the factory declared it, so that a warning can point at the line. */
type Sourced<T> = { value: T; file: string; key: string }

/** The model selection after inheritance: the `model` shorthand, or an explicit `harness`. */
type Selection =
  | { kind: 'none' }
  | { kind: 'model'; model: Sourced<string> }
  | {
      kind: 'harness'
      type?: Sourced<string>
      model?: Sourced<string>
      reasoningLevel?: Sourced<string>
    }

export function resolveFactory(tree: FactoryTree, options: ResolveOptions = {}): EffectiveFactory {
  const data = tree.factory.data
  const warnings = new WarningList()
  const defaultsKey = Object.hasOwn(data, 'agentDefaults') ? 'agentDefaults' : 'workerDefaults'
  const defaults = isObject(data[defaultsKey]) ? data[defaultsKey] : {}
  const scorerDefaults = isObject(data.scorerDefaults) ? data.scorerDefaults : {}

  const workers: Record<string, EffectiveWorker> = {}
  for (const worker of tree.workers) {
    workers[worker.name] = resolveWorker(
      worker,
      { file: tree.factory.file, at: defaultsKey, settings: defaults },
      options.defaultAgent ?? DEFAULT_AGENT,
      warnings
    )
  }

  return {
    name: data.name as string,
    workers,
    stages: resolveStages(tree),
    scorers: tree.scorers.map((scorer) =>
      resolveScorer(scorer, { file: tree.factory.file, at: 'scorerDefaults', settings: scorerDefaults }, warnings)
    ),
    warnings: warnings.list
  }
}

type Parent = { file: string; at: string; settings: JsonObject }

function resolveWorker(
  worker: MarkdownResource,
  parent: Parent,
  defaultAgent: string,
  warnings: WarningList
): EffectiveWorker {
  const own = worker.frontmatter
  const selection = resolveSelection(parent, { file: worker.file, settings: own })
  const runner = inherit(parent, { file: worker.file, settings: own }, 'runner')

  const declared: EffectiveWorker['declared'] = {}
  let agent = defaultAgent
  if (selection.kind === 'model') {
    declared.model = selection.model.value
    warnings.modelNotApplied(selection.model)
  }
  if (selection.kind === 'harness') {
    if (selection.type) {
      declared.harnessType = selection.type.value
      // The subset step refused every type without a mapping.
      agent = agentForHarnessType(selection.type.value) ?? defaultAgent
    }
    if (selection.model) {
      declared.model = selection.model.value
      warnings.modelNotApplied(selection.model)
    }
    if (selection.reasoningLevel) {
      declared.reasoningLevel = selection.reasoningLevel.value
      warnings.reasoningNotApplied(selection.reasoningLevel)
    }
  }
  if (runner) {
    declared.runner = runner.value
    warnings.runnerNotApplied(runner)
  }

  return {
    name: worker.name,
    role: typeof own.workerRole === 'string' ? own.workerRole : 'custom',
    systemPrompt: worker.body,
    agent,
    declared
  }
}

/**
 * OFS §4: an omitted or null `model` / `harness.type` / `harness.model` inherits; a null or empty
 * `harness.reasoningLevel` clears; `model` and `harness` are exclusive, so a worker that sets one
 * drops the other's inherited value.
 */
function resolveSelection(parent: Parent, own: { file: string; settings: JsonObject }): Selection {
  const ownModel = own.settings.model
  if (typeof ownModel === 'string') {
    return { kind: 'model', model: { value: ownModel, file: own.file, key: 'model' } }
  }
  const parentSelection = selectionOf(parent.file, parent.at, parent.settings)
  const ownHarness = own.settings.harness
  if (!isObject(ownHarness)) {
    return parentSelection
  }
  const inherited = parentSelection.kind === 'harness' ? parentSelection : { kind: 'harness' as const }
  const field = (name: 'type' | 'model'): Sourced<string> | undefined => {
    const value = ownHarness[name]
    if (typeof value === 'string') {
      return value === '' ? undefined : { value, file: own.file, key: `harness.${name}` }
    }
    return inherited[name]
  }
  let reasoningLevel = inherited.reasoningLevel
  if (Object.hasOwn(ownHarness, 'reasoningLevel')) {
    const value = ownHarness.reasoningLevel
    reasoningLevel =
      typeof value === 'string' && value !== '' ? { value, file: own.file, key: 'harness.reasoningLevel' } : undefined
  }
  return compact({ kind: 'harness', type: field('type'), model: field('model'), reasoningLevel })
}

/** The selection a defaults block makes on its own. */
function selectionOf(file: string, at: string, settings: JsonObject): Selection {
  if (typeof settings.model === 'string') {
    return { kind: 'model', model: { value: settings.model, file, key: `${at}.model` } }
  }
  if (!isObject(settings.harness)) {
    return { kind: 'none' }
  }
  const harness = settings.harness
  const sourced = (name: string): Sourced<string> | undefined => {
    const value = harness[name]
    return typeof value === 'string' && value !== '' ? { value, file, key: `${at}.harness.${name}` } : undefined
  }
  return compact({ kind: 'harness', type: sourced('type'), model: sourced('model'), reasoningLevel: sourced('reasoningLevel') })
}

function compact(selection: Extract<Selection, { kind: 'harness' }>): Selection {
  const result: Extract<Selection, { kind: 'harness' }> = { kind: 'harness' }
  if (selection.type) result.type = selection.type
  if (selection.model) result.model = selection.model
  if (selection.reasoningLevel) result.reasoningLevel = selection.reasoningLevel
  return result
}

/** A nullable override (`runner`, scorer `model`): omitted or null inherits from the parent. */
function inherit(parent: Parent, own: { file: string; settings: JsonObject }, key: string): Sourced<string> | undefined {
  const value = own.settings[key]
  if (typeof value === 'string') {
    return { value, file: own.file, key }
  }
  const inherited = parent.settings[key]
  return typeof inherited === 'string' ? { value: inherited, file: parent.file, key: `${parent.at}.${key}` } : undefined
}

function resolveScorer(scorer: MarkdownResource, parent: Parent, warnings: WarningList): EffectiveScorer {
  const own = scorer.frontmatter
  const declared: EffectiveScorer['declared'] = {}
  const model = inherit(parent, { file: scorer.file, settings: own }, 'model')
  if (model) {
    declared.model = model.value
    warnings.modelNotApplied(model)
  }
  const runner = inherit(parent, { file: scorer.file, settings: own }, 'runner')
  if (runner) {
    declared.runner = runner.value
    warnings.runnerNotApplied(runner)
  }
  return {
    slug: scorer.name,
    name: own.name as string,
    stages: [...(own.stages as string[])],
    labels: (own.labels as JsonObject[]).map((label) => {
      const resolved: ScorerLabel = { value: label.value as string, score: label.score as number }
      if (typeof label.description === 'string') {
        resolved.description = label.description
      }
      return resolved
    }),
    passingScore: own.passingScore as number,
    samplingRate: typeof own.samplingRate === 'number' ? own.samplingRate : 100,
    rubric: scorer.body,
    declared
  }
}

/** Stages on the path from `start` first, in order; then any the path does not reach. */
function resolveStages(tree: FactoryTree): Stage[] {
  const blueprint = tree.factory.data.blueprint as JsonObject
  const stages = blueprint.stages as Record<string, JsonObject>
  const onPath = pathFromStart((blueprint.start as JsonObject).to as string, stages).filter(
    (name) => name !== 'end'
  )
  const order = [...onPath, ...Object.keys(stages).filter((name) => !onPath.includes(name))]
  return order.map((name) => {
    const stage = stages[name]
    const prompt = stage.prompt
    const promptFile = isObject(prompt) ? tree.promptFiles[prompt.file as string] : undefined
    const resolved: Stage = {
      name,
      worker: stage.worker as string,
      prompt: promptFile?.ok ? promptFile.text : (prompt as string),
      to: stage.to as string
    }
    if (typeof stage.inputs === 'string') resolved.inputs = stage.inputs
    if (typeof stage.outputs === 'string') resolved.outputs = stage.outputs
    return resolved
  })
}

/** FR-13: one warning per declaration, however many workers inherit it. */
class WarningList {
  readonly list: Warning[] = []

  modelNotApplied(model: Sourced<string>): void {
    this.add(model, 'model_not_applied', `model "${model.value}" is accepted but not applied: Orca starts the agent with the model set in that agent's own CLI`)
  }

  reasoningNotApplied(level: Sourced<string>): void {
    this.add(level, 'model_not_applied', `reasoningLevel "${level.value}" is accepted but not applied: Orca starts the agent with the settings of that agent's own CLI`)
  }

  runnerNotApplied(runner: Sourced<string>): void {
    this.add(runner, 'runner_not_applied', `runner "${runner.value}" is accepted but not applied: the run uses a local worktree`)
  }

  private add(at: Sourced<string>, code: Warning['code'], message: string): void {
    if (!this.list.some((each) => each.file === at.file && each.key === at.key && each.code === code)) {
      this.list.push({ file: at.file, key: at.key, code, message })
    }
  }
}
