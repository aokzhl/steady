import type { CalendarGroup, ListedRecord } from '@steady/task-sync'
import { dayTitle } from '@steady/task-sync/calendar'
import { taskCountLabel } from '@steady/task-sync/task-list'
import { dayAndMonth } from '@steady/task-sync/task-row'
import { observer } from 'mobx-react-lite'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Text, View, type HostInstance } from 'react-native'
import { ListRow, TaskGroup, TaskRows, type RowActions } from '@/modules/tasks'
import { Action } from '@/shared/ui/action'
import { Appear } from '@/shared/ui/appear'
import { useScreenScroll } from '@/shared/ui/screen'
import { spacing, surfaceRadius, typography, useColors } from '@/shared/ui/theme'
import type { CalendarPlace } from '../model/calendar-place'
import type { CalendarRows } from '../model/calendar-rows'
import { weekDayNames, weekDayOf } from '../model/week-days'

type RowsProps = {
  rows: readonly ListedRecord[]
  shown: CalendarRows
  actions: RowActions
  /** What to tell without any; null while it is not known. */
  empty: string | null
  /** The task to bring into view, by its id, and what to call once it is there. */
  added: string | null
  onAddedShown: () => void
}

/** How many rows a group shows at first, and adds with «Ещё N», as on the Mac. */
const portion = 50

/** The rows of a day or a group, drawn anew only with their order: each follows its own task. */
const Rows = memo(function Rows({ rows, empty, added, onAddedShown, ...row }: RowsProps) {
  const colors = useColors()
  const scroll = useScreenScroll()
  const addedRow = useRef<HostInstance>(null)
  // The row may come later than the task was written.
  const hasAdded = added !== null && rows.some(({ id }) => id === added)
  useEffect(() => {
    if (!hasAdded) return
    scroll.reveal(addedRow)
    onAddedShown()
  }, [hasAdded, scroll, onAddedShown])
  if (rows.length === 0)
    return (
      empty !== null && (
        <Text
          style={{
            paddingTop: spacing['space-2'],
            paddingHorizontal: spacing['space-2'],
            paddingBottom: spacing['space-3'],
            color: colors['muted-foreground'],
            fontSize: typography.label.size,
            lineHeight: typography.label.lineHeight,
          }}
        >
          {empty}
        </Text>
      )
    )
  return (
    <TaskRows>
      {rows.map((each) => (
        <View key={each.id} ref={each.id === added ? addedRow : null} collapsable={false}>
          <ListRow {...row} row={each} />
        </View>
      ))}
    </TaskRows>
  )
})

/** The chosen day under the grid: «Сегодня» or its date, its weekday and its tasks. */
export const DayTasks = observer(function DayTasks({
  day,
  ...rows
}: Omit<RowsProps, 'rows'> & { day: string }) {
  const colors = useColors()
  const { day: today, ofDay } = rows.shown
  const weekDay = weekDayNames[weekDayOf(day)]!
  return (
    <View
      testID="calendar-agenda"
      style={{
        paddingTop: spacing['space-1'] - 1,
        paddingBottom: spacing['space-1'] + 2,
        paddingHorizontal: spacing['space-2'],
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: surfaceRadius,
        backgroundColor: colors.card,
      }}
    >
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={[
          ...(day === today ? ['Сегодня'] : []),
          dayTitle(day, today),
          weekDay,
        ].join(', ')}
        testID="calendar-day-title"
        style={{
          minHeight: 39,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignContent: 'center',
          alignItems: 'center',
          justifyContent: 'space-between',
          columnGap: spacing['space-2'],
          paddingVertical: 3,
          paddingHorizontal: spacing['space-2'],
        }}
      >
        <Text
          style={{ color: colors.foreground, fontSize: typography.body.size, fontWeight: '600' }}
        >
          {day === today ? 'Сегодня' : dayAndMonth(day, today)}
        </Text>
        <Text style={{ color: colors['muted-foreground'], fontSize: 11, fontWeight: '500' }}>
          {weekDay[0]!.toUpperCase() + weekDay.slice(1)}
        </Text>
      </View>
      {/* Another day is another list, whose rows do not come one by one. */}
      <Appear key={day}>
        <Rows {...rows} rows={ofDay ?? []} />
      </Appear>
    </View>
  )
})

const groups: Record<CalendarGroup, { title: string; empty: string }> = {
  undated: { title: 'Без даты', empty: 'Все задачи с датой' },
  week: { title: 'На этой неделе · день не выбран', empty: 'Недельных дел без дня нет' },
}

/** Tasks no day of the grid has, the same in every month; the heading folds them. */
export const UndatedTasks = observer(function UndatedTasks({
  group,
  place,
  loaded,
  ...props
}: Omit<RowsProps, 'empty' | 'rows'> & {
  group: CalendarGroup
  place: CalendarPlace
  /** Whether the tasks of the account have reached this phone: they come one after another at first. */
  loaded: boolean
}) {
  const { title, empty } = groups[group]
  const { shown, added, actions } = props
  const rows = shown[group]
  const [count, setCount] = useState(portion)
  // A task just created may be among the ones behind «Ещё N».
  const addedAt = added === null || !rows ? -1 : rows.findIndex(({ id }) => id === added)
  if (addedAt >= count) setCount(addedAt + 1)
  const first = useMemo(() => rows?.slice(0, count) ?? [], [rows, count])
  if (!rows || (!loaded && rows.length === 0)) return null
  const hidden = rows.length - first.length
  const isFolded = place.isFolded(group)
  return (
    <TaskGroup
      plain
      title={title}
      open={rows.length}
      expanded={!isFolded}
      onToggle={() => place.fold(group, !isFolded)}
    >
      <Rows {...props} rows={first} empty={empty} />
      {hidden > 0 && (
        <Action
          wide
          label={'Ещё ' + hidden}
          accessibilityLabel={`Ещё ${taskCountLabel(hidden)}: ${title}`}
          variant="text"
          testID={'more-' + group}
          onPress={() => {
            actions.moved()
            setCount(count + portion)
          }}
        />
      )}
    </TaskGroup>
  )
})
