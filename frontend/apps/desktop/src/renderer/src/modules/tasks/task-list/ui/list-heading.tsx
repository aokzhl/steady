import { useRef, type ReactNode, type Ref } from 'react'
import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { hasQuickAdd, listHeading, listProject } from '@steady/task-sync/task-list'
import { ProjectHeading, ProjectHeadingMenu } from '@/modules/projects'
import { ProjectWeek } from '@/modules/report'
import { Button } from '@/shared/ui/button'
import { dateCaption } from '../model/date-caption'
import type { ListSpace } from '../model/list-space'
import { useWindowPlace } from '../../commons/model/place-context'

type ListHeadingProps = {
  /** Null while there is none, as when the account cannot be read. */
  space: ListSpace | null
  /** «Списки и проекты», which shows while the sidebar is away. */
  menu: ReactNode
  /** «Новая задача»; none while there is no space to add tasks to. */
  addTask?: { ref: Ref<HTMLButtonElement>; open: () => void }
  /** The opened project was sent to the archive from here, and its menu is gone. */
  onArchived?: () => void
}

/**
 * The lists menu when the sidebar is away, the date caption and the heading of the list with
 * «Новая задача», with what narrows it. A project has its name and its menu there, and an archived one takes no tasks.
 */
export const ListHeading = observer(function ListHeading({
  space,
  menu: lists,
  addTask,
  onArchived,
}: ListHeadingProps) {
  const { list, filter, today, sidebarHidden, place } = useWindowPlace()
  const menu = useRef<HTMLButtonElement>(null)
  const project = space?.list.project ?? null
  const { title, narrowed } = listHeading(list, filter, {
    project,
    labels: space?.stores.labels.all ?? [],
  })
  const context = narrowed.length > 0 && (
    <span className="heading-context"> · {narrowed.join(' · ')}</span>
  )
  return (
    <header className="workspace-heading">
      <div className="min-w-0">
        <div className="lists-menu" data-shown={sidebarHidden || undefined}>
          {lists}
        </div>
        {space && project ? (
          <>
            <ProjectHeading project={project.id} narrowed={context} menu={menu} />
            <ProjectWeek
              scope={space.opening.scope}
              opening={space.opening.count}
              project={project.id}
              today={today}
              onOpen={() => place.openProjectReport(project.id)}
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
            project={project.id}
            session={space.tools.projectSession}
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
})
