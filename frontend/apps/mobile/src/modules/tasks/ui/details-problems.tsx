import type { TaskDetails } from '@steady/task-sync'
import { deliveryNote } from '@steady/task-sync/delivery-note'
import { restoreProblem } from '@steady/task-sync/subtask'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { observer } from 'mobx-react-lite'
import { Text } from 'react-native'
import { Alert } from '@/shared/ui/alert'
import { typography, useColors } from '@/shared/ui/theme'
import type { RowCommands } from '../model/row-commands'
import type { TaskSheet } from '../model/task-sheet'

export const markFailed = 'Не удалось изменить отметку. Повторите попытку.'
const skipFailed = 'Не удалось изменить пропуск. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'

/** Why the week was not skipped, or not brought back. */
export const SkipProblem = observer(function SkipProblem({ skip }: Pick<RowCommands, 'skip'>) {
  return skip.failure && <Alert>{refusalOf(skip.failure.error) ?? skipFailed}</Alert>
})

/** How far the changes of the task got, each note once. */
const DeliveryNotes = ({ deliveries }: { deliveries: TaskDetails['deliveries'] }) => {
  const colors = useColors()
  const { title, priority, note, project, labels, schedule, recurrence } = deliveries
  const { pomodoro_plan: plan, completed, deleted } = deliveries
  const notes = new Map(
    [title, priority, note, project, labels, schedule, recurrence, plan, completed, deleted].map(
      (delivery) => [deliveryNote(delivery), delivery],
    ),
  )
  return [...notes].map(
    ([note, { state }]) =>
      note !== null && (
        <Text
          key={note}
          style={{
            color:
              state === 'rejected' || state === 'conflict'
                ? colors.destructive
                : colors['muted-foreground'],
            fontSize: typography.label.size,
            lineHeight: typography.label.lineHeight,
          }}
        >
          {note}
        </Text>
      ),
  )
}

/** What to do first before a deleted subtask can come back; null when it can. */
export const whyNotRestorable = ({ isDeleted, parent }: TaskSheet) =>
  isDeleted ? restoreProblem({ parent }) : null

/** Why the task cannot be restored, under its title. */
export const NotRestorable = observer(function NotRestorable({ sheet }: { sheet: TaskSheet }) {
  const colors = useColors()
  const problem = whyNotRestorable(sheet)
  if (problem === null) return null
  return (
    <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
      {problem}
    </Text>
  )
})

/** Why the settings of the pomodoro were not kept, next to them. */
export const PlanProblem = observer(function PlanProblem({ sheet }: { sheet: TaskSheet }) {
  return (
    sheet.plan.isFailed && <Alert>Не удалось изменить параметры помодоро. Повторите попытку.</Alert>
  )
})

/** How far the changes of the task got, and why the last commands on it were not carried out. */
export const DetailsProblems = observer(function DetailsProblems({ sheet }: { sheet: TaskSheet }) {
  const { deliveries, occurrence, taskId, parent, space } = sheet
  const { complete, skip, restore } = sheet.commands
  const gone = sheet.isRefused ? sheet.discard : sheet.remove
  const { problem } = space.stores.projects
  return (
    <>
      {deliveries && <DeliveryNotes deliveries={deliveries} />}
      {sheet.priority.isFailed && <Alert>Не удалось изменить приоритет. Повторите попытку.</Alert>}
      {sheet.project.isFailed && <Alert>Не удалось изменить проект. Повторите попытку.</Alert>}
      {sheet.label.isFailed && <Alert>Не удалось изменить метки. Повторите попытку.</Alert>}
      {complete.failure?.input.id === occurrence.id && <Alert>{markFailed}</Alert>}
      {skip.failure?.input.id === occurrence.id && <SkipProblem skip={skip} />}
      {gone.failure && !sheet.isDeleted && (
        <Alert>
          {refusalOf(gone.failure.error) ?? 'Не удалось удалить задачу. Повторите попытку.'}
        </Alert>
      )}
      {restore.failure && [taskId, parent?.taskId].includes(restore.failure.input) && (
        <Alert>{notRestored}</Alert>
      )}
      {sheet.isArchived && problem?.id === occurrence.task.projectId && (
        <Alert>{problem!.text}</Alert>
      )}
    </>
  )
})
