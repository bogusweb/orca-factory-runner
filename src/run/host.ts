// The part of the worker's `orca` object the run code uses. The worker passes its own `orca`, the
// plain-Node tests a scripted stand-in. Host methods are always named by string literal at the
// call site (AGENTS.md), so `orca plugin validate` sees every method this code calls.
export type OrcaHost = {
  host: { call(method: string, params?: unknown): Promise<any> }
  log?(message: string): void
}

/** An error with the `code` Orca's host errors carry, so a command or request rejects with it. */
export class CodedError extends Error {
  readonly code: string
  readonly data?: unknown

  constructor(code: string, message: string, data?: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}
