import { ofAllDays, type CardStatus, type ProposedTaskItem } from '@steady/stores/assistant'
import type { EditedTask, TaskValues } from '@steady/task-sync'
import { projectLabel } from '@steady/task-sync/project'
import {
  editedValues,
  editRows,
  isOfSeries,
  plannedLabel,
  withChosenDay,
} from '@steady/task-sync/proposal'
import { newRule } from '@steady/task-sync/recurrence'
import type { SeriesPlace } from '@steady/task-sync/series'
import { addDays } from '@steady/task-sync/task-list'
import { parsePlannedTime } from '@steady/task-sync/task-row'
import { observer } from 'mobx-react-lite'
import { ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useLabels, useProjects, useSpace } from '@/modules/space'
import { useColors } from '@/shared/ui/theme'
import { largeLetters, told } from '../chat-text'
import { RowMeta, RowProject, RowRepeat, RowValue, Turned } from './card-row'
import { ChangeCard, type ProposalCardProps } from './change-card'
import { DayPick } from './day-pick'
import { shownTasks, TaskRow } from './task-row'

/** «Перенос» or «Изменения»: what each task has now and what it gets. */
export const EditsCard = observer(function EditsCard(props: ProposalCardProps) {
  return (
    <ChangeCard {...props}>
      {(status) =>
        shownTasks(props.proposal, status).map((item) => (
          <ChangedTask key={item.task.task} item={item} status={status} />
        ))
      }
    </ChangeCard>
  )
})

type ChangedTaskProps = { item: ProposedTaskItem; status: CardStatus }

const ChangedTask = observer(function ChangedTask({ item, status }: ChangedTaskProps) {
  const { task, day } = item
  if (!('edit' in task)) return null
  const edited = { ...task, edit: withChosenDay(task, day) }
  const { before, edit } = edited
  return (
    <TaskRow item={item} status={status} renamed={edit.title}>
      <RowMeta>
        <PlannedDay edited={edited} item={item} isOpen={status === 'pending'} />
        <RowRepeat repeat={before?.repeat ?? null} />
        {before && edit.project === undefined && <RowProject project={before.project} />}
      </RowMeta>
      <OtherValues edited={edited} />
      {isOfSeries(edited) && <RowValue>{ofAllDays}</RowValue>}
    </TaskRow>
  )
})

/** What an occurrence of a series is of, for «Расписание»; null for a task of its own. */
function seriesPlace({ day, week, repeat, time }: TaskValues): SeriesPlace | null {
  const on = week ?? day
  if (repeat === null || on === null) return null
  const rule = newRule(on, repeat, time === null ? null : parsePlannedTime(time))
  return { period: week === null ? 'day' : 'week', on, rule }
}

/** Whether a card offers `day` no more: one of a series goes only on, unless its whole week has passed. */
const isPassed = (day: string | null, { repeat, week }: TaskValues, today: string) =>
  repeat !== null && day !== null && day < today && (week === null || addDays(week, 6) >= today)

type PlannedDayProps = { edited: EditedTask; item: ProposedTaskItem; isOpen: boolean }

/** The day and the time of a task, which the user corrects where the day is what changes. */
const PlannedDay = observer(function PlannedDay({ edited, item, isOpen }: PlannedDayProps) {
  const { today } = useSpace()
  const { before, edit } = edited
  if (edit.day === undefined && edit.time === undefined)
    return before && <RowValue>{plannedLabel(before, today)}</RowValue>
  const { day = null, time = null } = edit
  // Another device has applied it: what was there is not known.
  if (!before) {
    const shown = edit.day === undefined ? time : plannedLabel({ day, time, week: null }, today)
    return shown && <RowValue>{shown}</RowValue>
  }
  const after = editedValues(before, edit)
  const label = plannedLabel(after, today)
  const plannedTime = after.time === null ? null : parsePlannedTime(after.time)
  return (
    <Turned
      was={plannedLabel(before, today)}
      now={
        isOpen && item.isOffered && edit.day !== undefined ? (
          <DayPick
            text={label}
            isDayOnly
            series={seriesPlace(before)}
            schedule={{ day: after.day, plannedTime, repeat: before.repeat }}
            save={async ({ day }) => {
              if (isPassed(day, before, today)) return 'Этот день уже прошёл. Выберите другой.'
              item.change({ day })
              return null
            }}
          />
        ) : (
          <RowValue>{label}</RowValue>
        )
      }
    />
  )
})

/** What changes besides the title and the day. */
const OtherValues = observer(function OtherValues({ edited }: { edited: EditedTask }) {
  const projects = useProjects()
  const labels = useLabels().data ?? []
  const rows = editRows(edited, {
    project(id) {
      const project = projects.find(id)
      return project ? projectLabel(project) : 'Входящие'
    },
    label: (id) => labels.find((label) => label.id === id)?.name ?? 'удалённая метка',
  })
  return rows.map((row) => <ChangedValue key={row.label} {...row} />)
})

/** From this many letters a value that goes would leave no room for the one that comes. */
const longValue = 60

const ChangedValue = ({ label, before, after }: ReturnType<typeof editRows>[number]) => {
  const colors = useColors()
  const { fontScale } = useWindowDimensions()
  const isLong = before !== null && (before.length > longValue || before.includes('\n'))
  const now = <Text style={{ ...told, flexShrink: 1, color: colors.foreground }}>{after}</Text>
  return (
    <View
      style={{
        flexDirection: fontScale > largeLetters || isLong ? 'column' : 'row',
        columnGap: 10,
        paddingTop: 3,
      }}
    >
      <Text style={{ ...told, minWidth: 74, color: colors['muted-foreground'] }}>{label}</Text>
      {before === null ? (
        now
      ) : isLong ? (
        <>
          {/* All of a note that goes can be read. */}
          <ScrollView nestedScrollEnabled style={{ maxHeight: 9 * told.lineHeight * fontScale }}>
            <RowValue goes>{before}</RowValue>
          </ScrollView>
          {now}
        </>
      ) : (
        <Turned was={before} now={now} />
      )}
    </View>
  )
}
