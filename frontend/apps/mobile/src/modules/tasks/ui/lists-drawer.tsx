import { listTitle } from '@steady/task-sync/task-list'
import type { LucideIcon } from 'lucide-react-native'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import CalendarRange from 'lucide-react-native/icons/calendar-range'
import CircleDot from 'lucide-react-native/icons/circle-dot'
import Inbox from 'lucide-react-native/icons/inbox'
import Menu from 'lucide-react-native/icons/menu'
import { useState } from 'react'
import { Drawer, DrawerItem } from '@/shared/ui/drawer'
import { BarIcon } from '@/shared/ui/top-bar'
import type { ShownList } from '../model/shown-list'
import { useTaskCounts } from '../model/task-list'
import { useTasks } from './tasks-provider'

/**
 * The lists the drawer offers. «Входящие» opens after a task was added without a day; its item,
 * «Все задачи» and «Выполненные» come with #199.
 */
const offered: readonly ShownList[] = ['today', 'tomorrow', 'next7']

const icons: Record<ShownList, LucideIcon> = {
  today: CircleDot,
  tomorrow: CalendarDays,
  next7: CalendarRange,
  inbox: Inbox,
}

const title = 'Списки и проекты'

/** The lists with the number of open tasks of each; choosing one shows it and closes the drawer. */
function ListsDrawer({ onClose }: { onClose: () => void }) {
  const { owner, today, list: current, showList } = useTasks()
  const counts = useTaskCounts(owner, today)
  return (
    <Drawer title={title} closeLabel="Закрыть списки" onClose={onClose}>
      {offered.map((list) => (
        <DrawerItem
          key={list}
          label={listTitle(list)}
          icon={icons[list]}
          count={counts?.[list] ?? 0}
          countLabel="открытых"
          selected={list === current}
          testID={'list-' + list}
          onPress={() => {
            showList(list)
            onClose()
          }}
        />
      ))}
    </Drawer>
  )
}

/** ☰ of the top bar, which opens «Списки и проекты». */
export function ListsButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <BarIcon label={title} icon={Menu} testID="open-lists" onPress={() => setOpen(true)} />
      {open && <ListsDrawer onClose={() => setOpen(false)} />}
    </>
  )
}
