// The panel <-> worker contract, declared once: src/panel.tsx and worker/main.mjs both read it
// (docs/specification.md section 6). `orca plugin dev request . <name> --data '<json>'` reaches
// the same handlers from a terminal.
import type { LoadError, Warning } from './ofs/types.ts'
import type { Run } from './run/types.ts'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Starts a run, as the `ofs.run` command does. */
    'runs.start': { input: { task: string; projectId?: string }; output: { id: string; status: Run['status']; workspaceId?: string; warnings: Warning[]; error?: Run['error'] } }
    /** One stored run. */
    'runs.get': { input: { id: string }; output: Run | null }
    /** Loads the factory and reports, as the `ofs.validate` command does. */
    'factory.validate': { input: { projectId?: string }; output: { projectId: string; factoryRoot?: string; errors: LoadError[]; warnings: Warning[] } }
  }
  interface PluginPanelEvents {}
}
