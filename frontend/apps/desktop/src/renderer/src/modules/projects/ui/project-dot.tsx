import { observer } from 'mobx-react-lite'
import { projectColorToken } from '@steady/task-sync/project'
import type { ProjectColor } from '@/shared/api'

type ProjectDotProps = { project: { color: ProjectColor | null } | null }

/**
 * The dot of a project in its colour, a ring for one without a colour, and a quiet dot for
 * «Входящие» with null. The name is always beside it.
 */
export const ProjectDot = observer(function ProjectDot({ project }: ProjectDotProps) {
  const token = project && projectColorToken(project.color)
  return (
    <i
      aria-hidden
      className="project-dot"
      data-uncoloured={(project && !token) || undefined}
      style={token ? { background: `var(--${token})` } : undefined}
    />
  )
})
