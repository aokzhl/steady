import { observer } from 'mobx-react-lite'
import { projectLabel } from '@steady/task-sync/project'
import { ProjectDot } from '@/modules/projects'
import { useProjects } from '@/modules/space'

type ProjectNameProps = {
  /** The id of the project; null is «Входящие». */
  project: string | null
}

/** The project of a task in a card. */
export const ProjectName = observer(function ProjectName({ project: id }: ProjectNameProps) {
  const project = useProjects().find(id)
  return (
    <>
      <ProjectDot project={project} />
      {project ? projectLabel(project) : 'Входящие'}
    </>
  )
})
