import { memo, useId, useState } from 'react'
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
import { observer } from 'mobx-react-lite'
import type { Label, SpaceStore } from '@steady/stores'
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
import type { ListContext, TaskList, ViewModule } from '@/shared/api'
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
import { type NoticeStore, AppNotice } from '@/shared/ui/notice'
import { useRestoredPlace, useWindowPlace } from '../../commons/model/place-context'
import type { TimeTools } from '../../commons/model/time-tools'
import type { WindowPlace } from '../../commons/model/window-place'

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

/** What the sidebar needs of the open space. */
type SidebarSpace = {
  readonly stores: SpaceStore
  readonly notice: NoticeStore
  readonly tools: TimeTools
  /** Deletes a label; true once it is gone. */
  readonly removeLabel: (label: Label) => Promise<boolean>
}
type SidebarProps = {
  /** Null while there is none, as when the account cannot be read. */
  space: SidebarSpace | null
}

/** «Скрыть боковую панель» / «Показать боковую панель» in the title bar. */
export const SidebarToggle = observer(function SidebarToggle() {
  const at = useRestoredPlace()
  if (!at) return null
  const { sidebarHidden, place } = at
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      type="button"
      className="sidebar-toggle"
      aria-label={sidebarHidden ? 'Показать боковую панель' : 'Скрыть боковую панель'}
      aria-expanded={!sidebarHidden}
      onClick={place.toggleSidebar}
    >
      {sidebarHidden ? <PanelLeftOpen /> : <PanelLeftClose />}
    </Button>
  )
})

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

/** The sidebar at the place of the user. None while it is hidden, and blank until that place is known. */
export const TaskSidebar = observer(function TaskSidebar({ space }: SidebarProps) {
  const at = useRestoredPlace()
  /** Whether it was hidden, so that it comes back and is not just there with the window. */
  const [wasHidden, setWasHidden] = useState(false)
  if (at?.sidebarHidden && !wasHidden) setWasHidden(true)
  if (!at) return <div className="sidebar" />
  if (at.sidebarHidden) return null
  return <SidebarLists at={at} space={space} isPlaced={!wasHidden} />
})

type SidebarListsProps = SidebarProps & {
  at: WindowPlace
  /** Whether it is there with the window, and has not come back. */
  isPlaced: boolean
}

/**
 * The lists, the projects and the labels with the number of open tasks of each; «Выполненные» and «Удалённые»
 * scroll with them at the end. Drawn again only with what it shows, not with each change of a task.
 */
const SidebarLists = observer(function SidebarLists({ at, space, isPlaced }: SidebarListsProps) {
  const { list, module, showList } = at
  const mark = listMark(module)
  const counts = space?.stores.tasks.counts ?? null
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
      {space && (
        <ProjectsSection
          session={space.tools.projectSession}
          current={listProject(list)}
          mark={mark}
          onOpen={(project) => showList({ project })}
        />
      )}
      {space && (
        <LabelsSection
          current={listLabel(list)}
          mark={mark}
          onOpen={(label) => showList({ label })}
          onDelete={space.removeLabel}
          notice={(focus) => <SidebarNotice notice={space.notice} focusBack={focus} />}
        />
      )}
      <nav aria-label="Архив" className="sidebar-nav sidebar-archive">
        {archiveLists.map(link)}
      </nav>
    </aside>
  )
})

/** What the last command of the sidebar did. */
const SidebarNotice = observer(function SidebarNotice({
  notice,
  focusBack,
}: {
  notice: NoticeStore
  focusBack: () => void
}) {
  return notice.notice?.near === 'sidebar' && <AppNotice notice={notice} focusBack={focusBack} />
})

/**
 * «Списки и проекты» above the list heading: the lists of the sidebar, while it is hidden or the
 * window is narrower than 780 px, where the sidebar never shows.
 */
export const ListsMenu = observer(function ListsMenu({
  space,
}: {
  space: Pick<SidebarSpace, 'stores'> | null
}) {
  const { list, showList } = useWindowPlace()
  const projects = space?.stores.projects.active ?? []
  const labels = space?.stores.labels.all ?? []
  const project = space?.stores.projects.find(listProject(list)) ?? null
  const { title } = listHeading(list, noFilter, { project, labels })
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
})
