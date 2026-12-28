import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import { View } from 'react-native'
import type { PhoneStore } from '@/modules/space'
import { useScreenScroll } from '@/shared/ui/screen'
import type { ListRows, ListSection } from '../model/list-rows'
import type { RowActions } from '../../commons/model/rows'
import { ListRow } from './list-row'
import { TaskGroup, TaskRows } from './task-row'

/** In place of a row that is not drawn yet, about as high as one. */
const RowPlace = () => <View style={{ height: 56 }} />

/** A list of the done tasks that has older ones: they are read as the user comes near its end. */
export const ReadsOn = observer(function ReadsOn({ stores }: { stores: PhoneStore }) {
  const { onNearEnd } = useScreenScroll()
  const { hasMore } = stores.tasks
  useEffect(
    () => (hasMore ? onNearEnd(() => stores.showMore()) : undefined),
    [hasMore, onNearEnd, stores],
  )
  return null
})

/** A group of the list. Only the one of a changed task is drawn anew, and in it the row of the task. */
export const Section = observer(function Section({
  section,
  shown,
  actions,
  drawn,
}: {
  section: ListSection
  shown: ListRows
  actions: RowActions
  /** How many of its rows to draw; the others keep their places. */
  drawn: number
}) {
  const { key, title, project, open } = section
  const rows = section.rows.map((row, at) =>
    at < drawn ? (
      <ListRow key={row.id} row={row} shown={shown} actions={actions} />
    ) : (
      <RowPlace key={row.id} />
    ),
  )
  if (title === null) return <TaskRows>{rows}</TaskRows>
  return (
    <TaskGroup
      title={title}
      project={project}
      open={open}
      expanded={!shown.isFolded(key)}
      onToggle={() => shown.toggle(key)}
    >
      {rows}
    </TaskGroup>
  )
})
