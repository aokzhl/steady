import {
  memo,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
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
import type { Label } from '@steady/stores'
import { noFilter } from '@steady/task-sync/list-filter'
import {
  listHeading,
  listKey,
  listLabel,
  listProject,
  listTitle,
} from '@steady/task-sync/task-list'
import { LabelsSection } from '@/modules/labels'
import { ProjectDot, ProjectsSection, type ProjectSession } from '@/modules/projects'
import type { ListContext, TaskList, TaskListCounts, ViewModule } from '@/shared/api'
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
export const TasksWindow = ({ children }: { children: ReactNode }) => {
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
export const SidebarToggle = () => {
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

type SidebarLinkProps = {
  list: TaskList
  /** What marks it as the open list; undefined for the other ones. */
  current: 'page' | 'true' | undefined
  /** The number of its open tasks; 0 shows none. */
  open: number
  onOpen: (list: ListContext) => void
}

const SidebarLink = memo(function SidebarLink({ list, current, open, onOpen }: SidebarLinkProps) {
  const id = useId()
  const Icon = icons[list]
  return (
    <button
      type="button"
      className="side-link"
      aria-current={current}
      aria-labelledby={id + 'name'}
      aria-describedby={open ? id + 'count' : undefined}
      onClick={() => onOpen(list)}
    >
      <Icon aria-hidden />
      <span id={id + 'name'}>{listTitle(list)}</span>
      {open > 0 && <small id={id + 'count'}>{open}</small>}
    </button>
  )
})

/** The commands of the sidebar: they stay the same functions and do what the window does now. */
function useSidebarCommands() {
  const tasks = useRestoredTasks()
  const latest = useRef(tasks)
  useLayoutEffect(() => {
    latest.current = tasks
  })
  return useMemo(
    () => ({
      showList: (list: ListContext) => latest.current?.showList(list),
      openSession: () => void latest.current?.space?.openSession(),
      removeLabel: async (label: Label) =>
        (await latest.current?.space?.removeLabel(label)) ?? false,
    }),
    [],
  )
}

/** The sidebar at the place of the user. None while it is hidden, and blank until that place is known. */
export const TaskSidebar = () => {
  const tasks = useRestoredTasks()
  const commands = useSidebarCommands()
  /** Whether it was hidden, so that it comes back and is not just there with the window. */
  const [wasHidden, setWasHidden] = useState(false)
  if (tasks?.sidebarHidden && !wasHidden) setWasHidden(true)
  if (!tasks) return <div className="sidebar" />
  if (tasks.sidebarHidden) return null
  const { list, module, space } = tasks
  return (
    <SidebarLists
      list={list}
      module={module}
      hasSpace={space !== null}
      counts={space?.counts ?? null}
      working={space?.projectSession.project ?? null}
      notice={space?.notice.notice?.near === 'sidebar' ? space.notice : null}
      commands={commands}
      isPlaced={!wasHidden}
    />
  )
}

type SidebarListsProps = {
  list: ListContext
  module: ViewModule
  /** Whether there is a space, which has the projects and the labels. */
  hasSpace: boolean
  counts: TaskListCounts | null
  /** The project of the session. */
  working: ProjectSession['project']
  /** What the last command here did. */
  notice: ComponentProps<typeof AppNotice>['notice'] | null
  commands: ReturnType<typeof useSidebarCommands>
  /** Whether it is there with the window, and has not come back. */
  isPlaced: boolean
}

/**
 * The lists, the projects and the labels with the number of open tasks of each; «Выполненные» and «Удалённые»
 * scroll with them at the end. Drawn again only with what it shows, not with each change of a task.
 */
const SidebarLists = memo(function SidebarLists({
  list,
  module,
  hasSpace,
  counts,
  working,
  notice,
  commands,
  isPlaced,
}: SidebarListsProps) {
  const { showList, openSession, removeLabel } = commands
  const mark = listMark(module)
  const session = useMemo(() => ({ project: working, open: openSession }), [working, openSession])
  const link = (offered: TaskList) => (
    <SidebarLink
      key={offered}
      list={offered}
      current={offered === list ? mark : undefined}
      // «Выполненные» and «Удалённые» show no count.
      open={offered === 'completed' || offered === 'deleted' ? 0 : (counts?.[offered] ?? 0)}
      onOpen={showList}
    />
  )
  return (
    <aside
      ref={slides}
      aria-label="Списки и проекты"
      className="sidebar"
      data-placed={isPlaced || undefined}
    >
      <Mark className="side-mark" at=".side-link[aria-current]" of={listKey(list)} />
      <nav aria-label="Списки" className="sidebar-nav">
        {openLists.map(link)}
      </nav>
      {hasSpace && (
        <ProjectsSection
          session={session}
          current={listProject(list)}
          mark={mark}
          onOpen={(project) => showList({ project })}
        />
      )}
      {hasSpace && (
        <LabelsSection
          current={listLabel(list)}
          mark={mark}
          onOpen={(label) => showList({ label })}
          onDelete={removeLabel}
          notice={(focus) => notice && <AppNotice notice={notice} focusBack={focus} />}
        />
      )}
      <nav aria-label="Архив" className="sidebar-nav sidebar-archive">
        {archiveLists.map(link)}
      </nav>
    </aside>
  )
})

/**
 * «Списки и проекты» above the list heading: the lists of the sidebar, while it is hidden or the
 * window is narrower than 780 px, where the sidebar never shows.
 */
export const ListsMenu = () => {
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
