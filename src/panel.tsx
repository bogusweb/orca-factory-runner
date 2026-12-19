// No build step: Orca strips the types and compiles the JSX when the panel loads.
import { EmptyState } from 'orca'

export default function Panel() {
  return (
    <EmptyState
      icon="blocks"
      title="No factory loaded"
      description="This panel will draw the factory in this project as a flow and list its runs."
    />
  )
}
