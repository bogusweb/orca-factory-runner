// The one place that maps an OFS harness type to an Orca agent kind (docs/specification.md 2.1).
// Supporting another harness is one more line here.

const AGENT_BY_HARNESS_TYPE: Record<string, string> = {
  'claude-code': 'claude',
  codex: 'codex',
  gemini: 'gemini',
  pi: 'pi'
}

/** The agent kind used when a worker names only a `model`, and the default of `defaultAgent`. */
export const DEFAULT_AGENT = 'claude'

/** The Orca agent kind for a harness type, or undefined when Orca has no agent for it. */
export function agentForHarnessType(type: string): string | undefined {
  return Object.hasOwn(AGENT_BY_HARNESS_TYPE, type) ? AGENT_BY_HARNESS_TYPE[type] : undefined
}

export function supportedHarnessTypes(): string[] {
  return Object.keys(AGENT_BY_HARNESS_TYPE)
}
