import type { Label } from '@steady/stores'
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
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { LabelsSection } from '@/modules/labels'
import { ProjectsSection } from '@/modules/projects'
import type { PhoneStore } from '@/modules/space'
import type { NoticeStore } from '@/shared/lib/notice-store'
import { cancelInDrawer } from '@/shared/lib/typed-name'
import { Drawer, DrawerDivider, DrawerItem } from '@/shared/ui/drawer'
import { BarIcon } from '@/shared/ui/top-bar'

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

/** Where the user is among the lists. */
type ListsPlace = {
  readonly list: ListContext
  readonly showList: (list: ListContext) => void
}
/** What the lists need of the open space. */
type ListsSpace = {
  readonly stores: PhoneStore
  readonly notice: NoticeStore
  /** The file could not be opened or read. */
  readonly isUnreadable: boolean
  readonly isRestoringProject: boolean
  readonly restoreProject: (id: string) => Promise<boolean>
  readonly removeLabel: (label: Label) => Promise<void>
}
/** `space` is null while there are no tasks to show. */
type ListsProps = { place: ListsPlace; space: ListsSpace | null }

/**
 * The lists, the open ones with the number of their tasks, the projects and the labels; choosing one
 * shows it and closes the drawer.
 */
const ListsDrawer = observer(function ListsDrawer({
  place: { list: current, showList },
  space,
  onClose,
}: ListsProps & { onClose: () => void }) {
  const { projects, labels, tasks } = space?.stores ?? {}
  const counts = space?.isUnreadable ? null : tasks?.counts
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
        const typed = projects && labels && [labels.names, projects.names]
        if (!typed?.some(cancelInDrawer)) onClose()
      }}
      {...(space && { notice: space.notice })}
    >
      {openLists.map((list) => item(list, counts?.[list] ?? 0))}
      {space && (
        <ProjectsSection
          current={listProject(current)}
          disabled={space.isUnreadable}
          restoring={space.isRestoringProject}
          onRestore={(project) => void space.restoreProject(project)}
          onShow={(project) => show({ project })}
          onLeave={onClose}
        />
      )}
      {space && (
        <LabelsSection
          current={listLabel(current)}
          onRemove={(label) => void space.removeLabel(label)}
          onShow={(label) => show({ label })}
        />
      )}
      <DrawerDivider />
      {archiveLists.map((list) => item(list, 0))}
    </Drawer>
  )
})

/** ☰ of the top bar, which opens «Списки и проекты» once the current list is known. */
export const ListsButton = ({ lists }: { lists: ListsProps | null }) => {
  const [open, setOpen] = useState(false)
  return (
    <>
      <BarIcon label={title} icon={Menu} testID="open-lists" onPress={() => setOpen(true)} />
      {open && lists && <ListsDrawer {...lists} onClose={() => setOpen(false)} />}
    </>
  )
}
