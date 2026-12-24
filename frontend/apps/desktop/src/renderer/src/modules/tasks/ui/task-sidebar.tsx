import { useId, useState, type ReactNode } from 'react'
import {
  Archive,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  CircleDot,
  Hash,
  Inbox,
  Layers,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { noFilter } from '@steady/task-sync/list-filter'
import {
  listHeading,
  listKey,
  listLabel,
  listProject,
  listTitle,
} from '@steady/task-sync/task-list'
import { LabelsSection } from '@/modules/labels'
import { ProjectDot, ProjectsSection } from '@/modules/projects'
import type { TaskList, ViewModule } from '@/shared/api'
import { moving } from '@/shared/lib/motion'
import { Button } from '@/shared/ui/button'
import { Mark } from '@/shared/ui/motion'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { AppNotice } from './app-notice'
import { LeaveDialog } from './leave-dialog'
import { useRestoredTasks, useTasks } from './tasks-provider'

const slides = moving({
  to: { translate: '-100% 0' },
  motion: '--motion-sheet',
  // Another space has a sidebar of its own.
  unless: '.sidebar:not([data-copy])',
})

/** The lists of open tasks at the top of the sidebar and the lists menu. */
const openLists: readonly TaskList[] = ['all', 'today', 'tomorrow', 'next7', 'inbox']
/** The lists below them, under a line. */
const archiveLists: readonly TaskList[] = ['completed', 'deleted']

const icons: Record<TaskList, LucideIcon> = {
  all: Layers,
  today: CircleDot,
  tomorrow: CalendarDays,
  next7: CalendarRange,
  inbox: Inbox,
  completed: Archive,
  deleted: Trash2,
}

/**
 * The window of the tasks: the sidebar column goes away while the sidebar is hidden, and leaving
 * the window waits for input that is not saved.
 */
export function TasksWindow({ children }: { children: ReactNode }) {
  const tasks = useRestoredTasks()
  return (
    <div
      className="today-window"
      data-window=""
      data-sidebar-hidden={tasks?.sidebarHidden || undefined}
    >
      {children}
      <LeaveDialog />
    </div>
  )
}

/** «Скрыть боковую панель» / «Показать боковую панель» in the title bar. */
export function SidebarToggle() {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  const { sidebarHidden, toggleSidebar } = tasks
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      type="button"
      className="sidebar-toggle"
      aria-label={sidebarHidden ? 'Показать боковую панель' : 'Скрыть боковую панель'}
      aria-expanded={!sidebarHidden}
      onClick={toggleSidebar}
    >
      {sidebarHidden ? <PanelLeftOpen /> : <PanelLeftClose />}
    </Button>
  )
}

/** The open list stays marked beside the calendar, which is what the window shows then. */
const listMark = (module: ViewModule) => (module === 'tasks' ? 'page' : 'true')

function SidebarLink({ list }: { list: TaskList }) {
  const { list: current, showList, module, space } = useTasks()
  const id = useId()
  const Icon = icons[list]
  // «Выполненные» and «Удалённые» show no count.
  const open = list === 'completed' || list === 'deleted' ? 0 : (space?.counts?.[list] ?? 0)
  return (
    <button
      type="button"
      className="side-link"
      aria-current={list === current ? listMark(module) : undefined}
      aria-labelledby={id + 'name'}
      aria-describedby={open ? id + 'count' : undefined}
      onClick={() => showList(list)}
    >
      <Icon aria-hidden />
      <span id={id + 'name'}>{listTitle(list)}</span>
      {open > 0 && <small id={id + 'count'}>{open}</small>}
    </button>
  )
}

/**
 * The sidebar with the lists, the projects and the labels and the number of open tasks of each; «Выполненные» and
 * «Удалённые» scroll with them at the end. None while it is hidden, and blank until the place of the user is known.
 */
export function TaskSidebar() {
  const tasks = useRestoredTasks()
  /** Whether it was hidden, so that it comes back and is not just there with the window. */
  const [wasHidden, setWasHidden] = useState(false)
  if (tasks?.sidebarHidden && !wasHidden) setWasHidden(true)
  if (!tasks) return <div className="sidebar" />
  if (tasks.sidebarHidden) return null
  const { list, showList, module, space } = tasks
  return (
    <aside
      ref={slides}
      aria-label="Списки и проекты"
      className="sidebar"
      data-placed={!wasHidden || undefined}
    >
      <Mark className="side-mark" at=".side-link[aria-current]" of={listKey(list)} />
      <nav aria-label="Списки" className="sidebar-nav">
        {openLists.map((list) => (
          <SidebarLink key={list} list={list} />
        ))}
      </nav>
      {space && (
        <ProjectsSection
          session={space.projectSession}
          current={listProject(list)}
          mark={listMark(module)}
          onOpen={(project) => showList({ project })}
        />
      )}
      {space && (
        <LabelsSection
          current={listLabel(list)}
          mark={listMark(module)}
          onOpen={(label) => showList({ label })}
          onDelete={space.removeLabel}
          notice={(focus) =>
            space.notice.notice?.near === 'sidebar' && (
              <AppNotice notice={space.notice} focusBack={focus} />
            )
          }
        />
      )}
      <nav aria-label="Архив" className="sidebar-nav sidebar-archive">
        {archiveLists.map((list) => (
          <SidebarLink key={list} list={list} />
        ))}
      </nav>
    </aside>
  )
}

/**
 * «Списки и проекты» above the list heading: the lists of the sidebar, while it is hidden or the
 * window is narrower than 780 px, where the sidebar never shows.
 */
export function ListsMenu() {
  const { list, showList, space } = useTasks()
  const projects = space?.projects.all?.filter(({ archived }) => !archived) ?? []
  const labels = space?.labels.all ?? []
  const { title } = listHeading(list, noFilter, { project: space?.project ?? null, labels })
  const item = (offered: TaskList) => {
    const Icon = icons[offered]
    return (
      <DropdownMenuItem key={offered} onSelect={() => showList(offered)}>
        <Icon aria-hidden />
        {listTitle(offered)}
      </DropdownMenuItem>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          className="gap-2"
          aria-label={'Списки и проекты: ' + title}
        >
          <List aria-hidden />
          <span className="max-w-30 truncate">{title}</span>
          <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-72 min-w-50">
        {openLists.map(item)}
        {projects.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Проекты</DropdownMenuLabel>
            {projects.map((project) => (
              <DropdownMenuItem key={project.id} onSelect={() => showList({ project: project.id })}>
                <ProjectDot project={project} />
                <span className="truncate">{project.name}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
        {labels.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Метки</DropdownMenuLabel>
            {labels.map((label) => (
              <DropdownMenuItem key={label.id} onSelect={() => showList({ label: label.id })}>
                <Hash aria-hidden />
                <span className="truncate">{label.name}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        {archiveLists.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
