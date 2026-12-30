import type { CardStatus, Proposal, ProposedItem } from '@steady/stores/assistant'
import type { ProposedTask, TaskSchedule } from '@steady/task-sync'
import { proposedDayLabel, readChange } from '@steady/task-sync/proposal'
import { formatPlannedTime, parsePlannedTime } from '@steady/task-sync/task-row'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { Keyboard } from 'react-native'
import { ProjectPick } from '@/modules/projects'
import { useProjects, useSpace } from '@/modules/space'
import { ScheduleSheet } from '@/modules/task-schedule'
import { ValuePick } from '@/shared/ui/value-pick'
import {
  CardRow,
  RowLabels,
  RowMeta,
  RowProject,
  RowRepeat,
  RowSubtasks,
  RowTitle,
  RowValue,
  TypedTitle,
} from './card-row'
import { ChangeCard, type ProposalCardProps } from './change-card'

/** «Новые задачи»: to correct while they wait, then what was created, or what was not. */
export const NewTasksCard = (props: ProposalCardProps) => (
  <ChangeCard {...props}>
    {(status) => <NewTasks proposal={props.proposal} status={status} />}
  </ChangeCard>
)

type NewTasksProps = { proposal: Proposal; status: CardStatus }

const NewTasks = observer(function NewTasks({ proposal, status }: NewTasksProps) {
  const { items, created } = proposal
  if (status === 'pending')
    return items.map((item, index) => <OfferedTask key={index} item={item} />)
  if (status === 'applied')
    return created.map(({ subtasks, ...task }) => (
      <ReadTask key={task.id} {...task} subtasks={subtasks.map(({ title }) => title)} />
    ))
  return items.map((item, index) => item.isChosen && <ReadTask key={index} {...item.value} />)
})

const ReadTask = observer(function ReadTask(task: ProposedTask) {
  const { today } = useSpace()
  return (
    <CardRow>
      <RowTitle>{task.title}</RowTitle>
      <RowMeta>
        <RowValue>{proposedDayLabel(task, today)}</RowValue>
        <RowRepeat repeat={task.repeat} />
        <RowProject project={task.project} />
        <RowLabels labels={task.labels} />
      </RowMeta>
      <RowSubtasks titles={task.subtasks} />
    </CardRow>
  )
})

const OfferedTask = observer(function OfferedTask({ item }: { item: ProposedItem }) {
  const projects = useProjects()
  const { isChosen, value, change } = item
  return (
    <CardRow
      chosen={{ isChosen, title: value.title, onChange: (isChosen) => change({ isChosen }) }}
    >
      <TypedTitle value={value.title} maxLength={500} onChange={(title) => change({ title })} />
      <RowMeta picked>
        <SchedulePick item={item} />
        <RowRepeat repeat={value.repeat} />
        <ProjectPick
          value={value.project}
          projects={projects.data ?? []}
          onChange={(project) => change({ project })}
        />
        <RowLabels labels={value.labels} />
      </RowMeta>
      <RowSubtasks titles={value.subtasks} />
    </CardRow>
  )
})

/** What «Готово» of «Расписание» makes of a proposed task: a repeat begins on the first day it gives. */
function scheduled(task: ProposedTask, { day, plannedTime, repeat = null }: TaskSchedule) {
  const time = plannedTime === null ? null : formatPlannedTime(plannedTime)
  const [read] = readChange({ kind: 'create', tasks: [{ ...task, day, time, repeat }] }).tasks
  return { day: read!.day, time, repeat }
}

/** The day and the time of a proposed task, which open «Расписание» with its repeat. */
const SchedulePick = observer(function SchedulePick({ item }: { item: ProposedItem }) {
  const { today } = useSpace()
  const [isOpen, setOpen] = useState(false)
  const { value, change } = item
  const { day, time, repeat } = value
  const text = proposedDayLabel(value, today)
  return (
    <>
      <ValuePick
        text={text}
        accessibilityLabel={`День: ${text}`}
        accessibilityHint="Открывает расписание"
        testID="schedule-pick"
        onPress={() => {
          Keyboard.dismiss()
          setOpen(true)
        }}
      />
      {isOpen && (
        <ScheduleSheet
          schedule={{ day, plannedTime: time === null ? null : parsePlannedTime(time), repeat }}
          today={today}
          save={async (schedule) => {
            change(scheduled(value, schedule))
            return null
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
})
