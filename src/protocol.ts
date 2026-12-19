// The panel <-> worker contract, declared once: src/panel.tsx and worker/main.mjs both read it.
// It is empty until the first request arrives with the loader (docs/specification.md section 6).
export {}

declare module 'orca' {
  interface PluginRequests {}
  interface PluginPanelEvents {}
}
