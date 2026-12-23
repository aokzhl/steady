import type { ListContext, TaskList } from '@steady/task-sync'
import { listLabel, listProject, listTitle } from '@steady/task-sync/task-list'
import type { LucideIcon } from 'lucide-react-native'
import Archive from 'lucide-react-native/icons/archive'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import CalendarRange from 'lucide-react-native/icons/calendar-range'
import CircleDot from 'lucide-react-native/icons/circle-dot'
import Inbox from 'lucide-react-native/icons/inbox'
import Layers from 'lucide-react-native/icons/layers'
import Menu from 'lucide-react-native/icons/menu'
import Trash from 'lucide-react-native/icons/trash-2'
import { useState } from 'react'
import { LabelsSection } from '@/modules/labels'
import { ProjectsSection } from '@/modules/projects'
import { Drawer, DrawerDivider, DrawerItem } from '@/shared/ui/drawer'
import { BarIcon } from '@/shared/ui/top-bar'
import { useTaskCounts } from '../model/task-list'
import { useRestoredTasks, useTasks } from './tasks-provider'

/** The lists of open tasks at the top of the drawer and the archive under them. */
const openLists = ['all', 'today', 'tomorrow', 'next7', 'inbox'] as const satisfies TaskList[]
const archiveLists = ['completed', 'deleted'] as const satisfies TaskList[]

const icons: Record<TaskList, LucideIcon> = {
  all: Layers,
  today: CircleDot,
  tomorrow: CalendarDays,
  next7: CalendarRange,
  inbox: Inbox,
  completed: Archive,
  deleted: Trash,
}

const title = 'Списки и проекты'

/**
 * The lists, the open ones with the number of their tasks, the projects and the labels; choosing one
 * shows it and closes the drawer.
 */
function ListsDrawer({ onClose }: { onClose: () => void }) {
  const { space, today, list: current, showList } = useTasks()
  const counts = useTaskCounts(space?.owner ?? null, today, space?.opening ?? 0)
  function show(list: ListContext) {
    showList(list)
    onClose()
  }
  const item = (list: TaskList, count: number) => (
    <DrawerItem
      key={list}
      label={listTitle(list)}
      icon={icons[list]}
      count={count}
      countLabel="открытых"
      selected={list === current}
      testID={'list-' + list}
      onPress={() => show(list)}
    />
  )
  return (
    <Drawer
      title={title}
      closeLabel="Закрыть списки"
      onClose={onClose}
      // The back first gives up the name being typed.
      onBack={() => {
        const typed = space && [space.labels.names, space.projects.names]
        if (!typed?.some((names) => names.cancelInDrawer())) onClose()
      }}
      {...(space && { notice: space.notice })}
    >
      {openLists.map((list) => item(list, counts?.[list] ?? 0))}
      {space && (
        <ProjectsSection
          projects={space.projects}
          current={listProject(current)}
          disabled={space.unreadable}
          onShow={(project) => show({ project })}
          onLeave={onClose}
        />
      )}
      {space && (
        <LabelsSection
          labels={space.labels}
          current={listLabel(current)}
          onShow={(label) => show({ label })}
        />
      )}
      <DrawerDivider />
      {archiveLists.map((list) => item(list, 0))}
    </Drawer>
  )
}

/** ☰ of the top bar, which opens «Списки и проекты» once the current list is known. */
export function ListsButton() {
  const restored = useRestoredTasks() !== null
  const [open, setOpen] = useState(false)
  return (
    <>
      <BarIcon label={title} icon={Menu} testID="open-lists" onPress={() => setOpen(true)} />
      {open && restored && <ListsDrawer onClose={() => setOpen(false)} />}
    </>
  )
}
