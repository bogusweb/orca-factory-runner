// Shared types of the factory loader. Every module in src/ofs takes data in and returns data out;
// none of them imports `orca`, so they run in plain Node (docs/specification.md, section 1).

/** The only Open Factory Spec revision this plugin loads (FR-4). */
export const SUPPORTED_SCHEMA_VERSION = '0.2.0'

export type FailureCode =
  | 'schema_invalid'
  | 'unsupported_version'
  | 'unsupported_feature'
  | 'rule_violation'
  | 'not_found'

/** Why a factory did not load. `file` is relative to the factory root, `/` separated. */
export type LoadError = { file: string; key?: string; code: FailureCode; message: string }

export type WarningCode = 'model_not_applied' | 'runner_not_applied'

/** A declared field the plugin accepts and cannot honour (FR-13). */
export type Warning = { file: string; key: string; code: WarningCode; message: string }

export type JsonObject = Record<string, unknown>

/** A `worker.md` or `scorer.md`: YAML frontmatter plus a raw Markdown body. */
export type MarkdownResource = {
  /** The directory name: the worker's name or the scorer's slug. */
  name: string
  file: string
  frontmatter: JsonObject
  body: string
}

/** A stage prompt file, keyed in the tree by the path exactly as `factory.yaml` wrote it. */
export type PromptFile = { ok: true; text: string } | { ok: false; reason: string }

/** A factory tree as read from disk, before any rule was applied to it. */
export type FactoryTree = {
  factory: { file: string; data: JsonObject }
  workers: MarkdownResource[]
  scorers: MarkdownResource[]
  promptFiles: Record<string, PromptFile>
  /** Files that only a feature outside the v0.1 subset uses, such as `runners/<name>.yaml`. */
  unsupportedFiles: { feature: string; file: string }[]
}

export type EffectiveWorker = {
  /** The directory name; identity is path-derived (OFS §2). */
  name: string
  /** `workerRole`, `custom` when omitted or null. */
  role: string
  /** The `worker.md` body. */
  systemPrompt: string
  /** The Orca agent kind that runs this worker's stages. */
  agent: string
  /** What the factory declared after inheritance. Only `harnessType` changes behaviour. */
  declared: { harnessType?: string; model?: string; reasoningLevel?: string; runner?: string }
}

export type Stage = {
  name: string
  worker: string
  prompt: string
  inputs?: string
  outputs?: string
  /** A stage name, or `end`. */
  to: string
}

export type ScorerLabel = { value: string; score: number; description?: string }

export type EffectiveScorer = {
  slug: string
  name: string
  stages: string[]
  labels: ScorerLabel[]
  passingScore: number
  samplingRate: number
  /** The `scorer.md` body. */
  rubric: string
  /** What the factory declared after inheritance from `scorerDefaults`. Not applied to the judge. */
  declared: { model?: string; runner?: string }
}

export type EffectiveFactory = {
  name: string
  workers: Record<string, EffectiveWorker>
  /** The path from `start` to `end` first, in order; stages `start` does not reach come after. */
  stages: Stage[]
  scorers: EffectiveScorer[]
  warnings: Warning[]
}

export type LoadResult =
  | { ok: true; factory: EffectiveFactory }
  | { ok: false; errors: LoadError[] }

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * A key path as failures and warnings print it: `blueprint.stages.implement.to`,
 * `labels[1].score`, `blueprint.stages["code review"].worker`.
 */
export function formatKey(path: readonly (string | number)[]): string {
  let key = ''
  for (const segment of path) {
    if (typeof segment === 'number') {
      key += `[${segment}]`
    } else if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(segment)) {
      key += key === '' ? segment : `.${segment}`
    } else {
      key += `[${JSON.stringify(segment)}]`
    }
  }
  return key
}
