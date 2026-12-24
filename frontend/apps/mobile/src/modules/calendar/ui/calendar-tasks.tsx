import type { CalendarGroup, TaskListItem } from '@steady/task-sync'
import { dayTitle } from '@steady/task-sync/calendar'
import { taskCountLabel } from '@steady/task-sync/task-list'
import { dayAndMonth } from '@steady/task-sync/task-row'
import { memo, useMemo, useState, type ComponentProps, type RefObject } from 'react'
import { Text, View, type HostInstance } from 'react-native'
import { TaskGroup, TaskItem, TaskRows } from '@/modules/tasks'
import { Action } from '@/shared/ui/action'
import { Appear } from '@/shared/ui/appear'
import { spacing, surfaceRadius, typography, useColors } from '@/shared/ui/theme'
import { weekDayNames, weekDayOf } from '../model/week-days'

type RowsProps = Pick<ComponentProps<typeof TaskItem>, 'today' | 'expanded' | 'actions'> & {
  items: readonly TaskListItem[]
  /** What to tell without any; null while it is not known. */
  empty: string | null
  /** The task to bring into view, by its id, and where its row is told. */
  added: string | null
  addedRow: RefObject<HostInstance | null>
}

/** How many rows a group shows at first, and adds with «Ещё N», as on the Mac. */
const portion = 50

/** The rows of a day or a group. Each names its project: here no heading tells what a dot means. */
const Rows = memo(function Rows({ items, empty, added, addedRow, ...row }: RowsProps) {
  const colors = useColors()
  if (items.length === 0)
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
      {items.map((item) => (
        <View key={item.id} ref={item.id === added ? addedRow : null} collapsable={false}>
          <TaskItem {...row} item={item} project={item.project} />
        </View>
      ))}
    </TaskRows>
  )
})

/** The chosen day under the grid: «Сегодня» or its date, its weekday and its tasks. */
export function DayTasks({ day, ...rows }: RowsProps & { day: string }) {
  const colors = useColors()
  const { today } = rows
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
        <Rows {...rows} />
      </Appear>
    </View>
  )
}

const groups: Record<CalendarGroup, { title: string; empty: string }> = {
  undated: { title: 'Без даты', empty: 'Все задачи с датой' },
  week: { title: 'На этой неделе · день не выбран', empty: 'Недельных дел без дня нет' },
}

/** Tasks no day of the grid has, the same in every month; the heading folds them. */
export function UndatedTasks({
  group,
  folded,
  onFold,
  ...rows
}: Omit<RowsProps, 'empty'> & {
  group: CalendarGroup
  folded: boolean
  onFold: (folded: boolean) => void
}) {
  const { title, empty } = groups[group]
  const { items, added, actions } = rows
  const [count, setCount] = useState(portion)
  // A task just created may be among the ones behind «Ещё N».
  const addedAt = added === null ? -1 : items.findIndex(({ id }) => id === added)
  if (addedAt >= count) setCount(addedAt + 1)
  const shown = useMemo(() => items.slice(0, count), [items, count])
  const hidden = items.length - shown.length
  return (
    <TaskGroup
      plain
      title={title}
      open={items.length}
      expanded={!folded}
      onToggle={() => onFold(!folded)}
    >
      <Rows {...rows} items={shown} empty={empty} />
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
}
