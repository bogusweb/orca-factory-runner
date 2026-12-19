// The plugin's own worker. Orca starts it on a command, an event or a panel request, and may stop
// it at any time, so nothing here may live only in memory (AGENTS.md, "Keep the worker
// restartable"). It wires nothing yet: commands, events and panel handlers arrive with the loader
// and the run engine.

/** @type {import('orca/worker').Activate} */
export default function activate(_orca) {}
