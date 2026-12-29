import { Fragment } from 'react'
import { CircleAlert } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { CardStatus, Proposal, ProposedTaskItem } from '@steady/stores/assistant'
import { projectLabel } from '@steady/task-sync/project'
import {
  editedValues,
  editRows,
  isOfSeries,
  offeredDays,
  plannedLabel,
  proposedDays,
  withChosenDay,
  type EditedTask,
  type TaskValues,
} from '@steady/task-sync/proposal'
import { useLabels, useProjects, useSpace } from '@/modules/space'
import { Checkbox } from '@/shared/ui/checkbox'
import { DropdownMenuItem } from '@/shared/ui/dropdown-menu'
import { ProjectName } from './project-name'
import { Choice, RepeatOf } from './proposed-tasks'
import { Turned } from './turned'

type ProposedPartsProps = {
  proposal: Proposal
  /** How the card shows it. */
  status: CardStatus
}

/** The tasks that a Proposal changes, «было → стало», or deletes; only the chosen ones once it is decided. */
export const ProposedTaskRows = observer(function ProposedTaskRows({
  proposal,
  status,
}: ProposedPartsProps) {
  const isOpen = status === 'pending'
  const { tasks } = proposal
  const chosen = tasks.filter(({ isChosen }) => isChosen)
  // With nothing chosen a declined card still tells what was proposed.
  return (isOpen || chosen.length === 0 ? tasks : chosen).map((item) => (
    <TaskRow key={item.task.task} item={item} isOpen={isOpen} isLeft={status !== 'applied'} />
  ))
})

type TaskRowProps = {
  item: ProposedTaskItem
  /** Whether the person can choose. */
  isOpen: boolean
  /** Whether what is in the way of the task still matters. */
  isLeft: boolean
}

const TaskRow = observer(function TaskRow({ item, isOpen, isLeft }: TaskRowProps) {
  const { task, isChosen, isOffered, change } = item
  const { title, parent, before, problem } = task
  const edited = 'edit' in task ? { ...task, edit: withChosenDay(task, item.day) } : null
  const renamed = edited?.edit.title
  const path = parent === null ? '' : parent + ' › '
  return (
    <li className="assistant-row" data-off={(isOpen && !(isChosen && isOffered)) || undefined}>
      {isOpen && (
        <Checkbox
          checked={isChosen && isOffered}
          disabled={!isOffered}
          aria-label={`Включить «${path + title}»`}
          onCheckedChange={(chosen) => change({ isChosen: chosen === true })}
        />
      )}
      <div className="assistant-row-body">
        <span className="assistant-row-title">
          {path}
          {renamed === undefined || before === null ? title : <Turned was={title} now={renamed} />}
        </span>
        <div className="assistant-row-meta">
          {edited ? (
            <PlannedDay edited={edited} item={item} isOpen={isOpen} />
          ) : (
            // A repeat goes whole, whatever day of it comes next.
            !before?.repeat && <DayOf task={task} />
          )}
          <RepeatOf repeat={before?.repeat ?? null} />
          {before && edited?.edit.project === undefined && (
            <span>
              <ProjectName project={before.project} />
            </span>
          )}
        </div>
        {edited && <OtherValues edited={edited} />}
        {!edited && before && <GoesToo {...before} />}
        {isLeft && problem !== null && (
          <p className="assistant-row-problem">
            <CircleAlert aria-hidden />
            {problem}
          </p>
        )}
      </div>
    </li>
  )
})

/** What a deletion takes along. */
const GoesToo = ({ repeat, subtasks }: Pick<TaskValues, 'repeat' | 'subtasks'>) => {
  const words = [
    ...(repeat ? ['все дни повтора'] : []),
    ...(subtasks.length > 0 ? [`подзадачи: ${subtasks.length}`] : []),
  ]
  return words.length > 0 && <p className="assistant-row-meta">Удалятся и {words.join(', ')}</p>
}

const DayOf = observer(function DayOf({ task }: Pick<ProposedTaskItem, 'task'>) {
  const { today } = useSpace()
  return task.before && <span>{plannedLabel(task.before, today)}</span>
})

type PlannedDayProps = Pick<TaskRowProps, 'item' | 'isOpen'> & { edited: EditedTask }

/** The day and the time of a task, which the person can correct where the day is what changes. */
const PlannedDay = observer(function PlannedDay({ edited, item, isOpen }: PlannedDayProps) {
  const { today } = useSpace()
  const { before, edit } = edited
  const changes = edit.day !== undefined || edit.time !== undefined
  if (!changes) return <DayOf task={edited} />
  const { day = null, time = null } = edit
  // Another device has applied it: what was there is not known.
  if (!before)
    return (
      <span>{edit.day === undefined ? time : plannedLabel({ day, time, week: null }, today)}</span>
    )
  const label = plannedLabel(editedValues(before, edit), today)
  const now =
    isOpen && item.isOffered && edit.day !== undefined ? (
      <Choice label={'День: ' + label} shown={label}>
        {offeredDays(before, today, proposedDays(null, today)).map((offered) => (
          <DropdownMenuItem key={offered.label} onSelect={() => item.change({ day: offered.day })}>
            {offered.label}
          </DropdownMenuItem>
        ))}
      </Choice>
    ) : (
      <span>{label}</span>
    )
  return <Turned was={plannedLabel(before, today)} now={now} />
})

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
  return (
    <>
      {rows.length > 0 && (
        <dl className="assistant-changes">
          {rows.map(({ label, before, after }) => (
            <Fragment key={label}>
              <dt>{label}</dt>
              <dd>
                {before === null ? after : <Turned was={before} now={<span>{after}</span>} />}
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
      {isOfSeries(edited) && <p className="assistant-row-meta">Изменится у всех дней повтора</p>}
    </>
  )
})

/** The subtasks of a Proposal: to correct while it waits, then what was added, or what was not. */
export const ProposedSubtasks = observer(function ProposedSubtasks({
  proposal,
  status,
}: ProposedPartsProps) {
  const { subtasks, chosen, added } = proposal
  if (status === 'applied')
    return added.map(({ id, title }) => (
      <li key={id} className="assistant-row">
        <span className="assistant-row-title">{title}</span>
      </li>
    ))
  return subtasks.map((subtask, index) => {
    const { title, isChosen, change } = subtask
    if (status !== 'pending')
      return (
        chosen.includes(subtask) && (
          <li key={index} className="assistant-row">
            <span className="assistant-row-title">{title}</span>
          </li>
        )
      )
    return (
      <li key={index} className="assistant-row" data-off={!isChosen || undefined}>
        <Checkbox
          checked={isChosen}
          aria-label={`Включить «${title}»`}
          onCheckedChange={(on) => change({ isChosen: on === true })}
        />
        <div className="assistant-row-body">
          {/* A step may be longer than the card is wide. */}
          <textarea
            className="assistant-row-title"
            aria-label="Название"
            rows={1}
            maxLength={500}
            value={title}
            onChange={(event) => change({ title: event.target.value.replace(/\s*\n\s*/g, ' ') })}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault()
            }}
          />
        </div>
      </li>
    )
  })
})
