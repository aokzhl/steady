import { useRef, type Ref } from 'react'
import { Plus } from 'lucide-react'
import { hasQuickAdd, listTitle } from '@steady/task-sync/task-list'
import { ProjectHeading, ProjectHeadingMenu } from '@/modules/projects'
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
 * «Новая задача». A project has its name and its menu there, and an archived one takes no tasks.
 */
export function ListHeading({ addTask, onArchived }: ListHeadingProps) {
  const { list, today, sidebarHidden, space } = useTasks()
  const menu = useRef<HTMLButtonElement>(null)
  const project = space?.project ?? null
  return (
    <header className="workspace-heading">
      <div className="min-w-0">
        <div className="lists-menu" data-shown={sidebarHidden || undefined}>
          <ListsMenu />
        </div>
        {space && project ? (
          <ProjectHeading project={project} projects={space.projects} menu={menu} />
        ) : (
          <>
            <p className="meta-line">{typeof list === 'string' ? dateCaption(today) : 'Проект'}</p>
            <h1>{typeof list === 'string' && listTitle(list)}</h1>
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
        {addTask && (typeof list === 'string' || hasQuickAdd(list, project)) && (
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
