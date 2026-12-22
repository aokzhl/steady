import { useId, type ReactNode } from 'react'
import {
  CalendarDays,
  CalendarRange,
  ChevronDown,
  CircleDot,
  Inbox,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  type LucideIcon,
} from 'lucide-react'
import { listTitle } from '@steady/task-sync/task-list'
import type { TaskList } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { useTasks } from './tasks-provider'

/**
 * The lists the sidebar and the lists menu offer. «Входящие» opens after a task was added
 * without a day; its item, «Все задачи» and «Выполненные» come with #149.
 */
const offered: readonly TaskList[] = ['today', 'tomorrow', 'next7']

const icons: Record<TaskList, LucideIcon> = {
  today: CircleDot,
  tomorrow: CalendarDays,
  next7: CalendarRange,
  inbox: Inbox,
}

/** The window of the tasks: the sidebar column goes away while the sidebar is hidden. */
export function TasksWindow({ children }: { children: ReactNode }) {
  const { sidebarHidden } = useTasks()
  return (
    <div className="today-window" data-sidebar-hidden={sidebarHidden || undefined}>
      {children}
    </div>
  )
}

/** «Скрыть боковую панель» / «Показать боковую панель» in the title bar. */
export function SidebarToggle() {
  const { sidebarHidden, toggleSidebar } = useTasks()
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

function SidebarLink({ list }: { list: TaskList }) {
  const { list: current, showList, space } = useTasks()
  const id = useId()
  const Icon = icons[list]
  const open = space?.counts?.[list] ?? 0
  return (
    <button
      type="button"
      className="side-link"
      aria-current={list === current ? 'page' : undefined}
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

/** The sidebar with the lists and the number of open tasks of each; none while it is hidden. */
export function TaskSidebar() {
  const { sidebarHidden } = useTasks()
  if (sidebarHidden) return null
  return (
    <aside aria-label="Списки и проекты" className="sidebar">
      <nav aria-label="Списки" className="sidebar-nav">
        {offered.map((list) => (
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
  const { list, showList } = useTasks()
  const title = listTitle(list)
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
      <DropdownMenuContent align="start" className="min-w-50">
        {offered.map((item) => {
          const Icon = icons[item]
          return (
            <DropdownMenuItem key={item} onSelect={() => showList(item)}>
              <Icon aria-hidden />
              {listTitle(item)}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
