import { useRef, type Ref } from 'react'
import { Plus } from 'lucide-react'
import { hasQuickAdd, listHeading, listProject } from '@steady/task-sync/task-list'
import { ProjectHeading, ProjectHeadingMenu } from '@/modules/projects'
import { ProjectWeek } from '@/modules/report'
import { Button } from '@/shared/ui/button'
import { dateCaption } from '../model/date-caption'
import { ListsMenu } from './task-sidebar'
import { useTasks } from './tasks-provider'

type ListHeadingProps = {
  /** «Новая задача»; none while there is no space to add tasks to. */
  addTask?: { ref: Ref<HTMLButtonElement>; open: () => void }
  /** The opened project was sent to the archive from here, and its menu is gone. */
  onArchived?: () => void
}

/**
 * The lists menu when the sidebar is away, the date caption and the heading of the list with
 * «Новая задача», with what narrows it. A project has its name and its menu there, and an archived one takes no tasks.
 */
export function ListHeading({ addTask, onArchived }: ListHeadingProps) {
  const { list, filter, today, sidebarHidden, space, openProjectReport } = useTasks()
  const menu = useRef<HTMLButtonElement>(null)
  const project = space?.project ?? null
  const { title, narrowed } = listHeading(list, filter, {
    project,
    labels: space?.labels.all ?? [],
  })
  const context = narrowed.length > 0 && (
    <span className="heading-context"> · {narrowed.join(' · ')}</span>
  )
  return (
    <header className="workspace-heading">
      <div className="min-w-0">
        <div className="lists-menu" data-shown={sidebarHidden || undefined}>
          <ListsMenu />
        </div>
        {space && project ? (
          <>
            <ProjectHeading
              project={project}
              projects={space.projects}
              narrowed={context}
              menu={menu}
            />
            <ProjectWeek
              scope={space.scope}
              opening={space.opening}
              project={project.id}
              today={today}
              onOpen={() => openProjectReport(project.id)}
            />
          </>
        ) : (
          <>
            <p className="meta-line">
              {listProject(list) === null ? dateCaption(today) : 'Проект'}
            </p>
            {/* The name of a project shows once it is read. */}
            <h1>
              {listProject(list) === null && title}
              {listProject(list) === null && context}
            </h1>
          </>
        )}
      </div>
      <div className="heading-actions">
        {space && project && !project.archived && (
          <ProjectHeadingMenu
            project={project}
            projects={space.projects}
            menu={menu}
            onArchived={() => onArchived?.()}
          />
        )}
        {addTask && (listProject(list) === null || hasQuickAdd(list, project)) && (
          <Button
            ref={addTask.ref}
            type="button"
            size="sm"
            className="workspace-add"
            title="Новая задача (⌘N)"
            onClick={addTask.open}
          >
            <Plus /> <span>Новая задача</span>
          </Button>
        )}
      </div>
    </header>
  )
}
