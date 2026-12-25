import { observer } from 'mobx-react-lite'
import type { OpenedTask } from '@steady/stores'
import { deliveryNote } from '@steady/task-sync/delivery-note'
import { isOfWeek } from '@steady/task-sync/series'
import { isDeleted } from '@steady/task-sync/task-list'
import { isSessionAt, sessionSkipProblem } from '@steady/task-sync/time-session'
import type { OpenSpace } from '../model/open-space'
import { MarkFailure, skipNotSaved } from './subtasks'

export const notDeleted = 'Не удалось удалить задачу. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'
const projectNotSaved = 'Не удалось сохранить проект. Повторите попытку.'
const labelsNotSaved = 'Не удалось сохранить метки. Повторите попытку.'
const priorityNotSaved = 'Не удалось сохранить приоритет. Повторите попытку.'

/** Why the week of an occurrence is not skipped now; null while it can be. Read it in an observer. */
export function skipProblemOf({ stores }: OpenSpace, { id, occurrence }: OpenedTask) {
  // A week skipped on another device meanwhile can still be brought back.
  if (occurrence.skipped) return null
  return isSessionAt(stores.focus.session?.data ?? null, id) ? sessionSkipProblem : null
}

/** What to tell about the delivery of the fields; the title tells its own, and one that several share is told once. */
export const DeliveryNotes = observer(function DeliveryNotes({ space }: { space: OpenSpace }) {
  const { deliveries } = space.details
  if (!deliveries) return null
  const { title, ...fields } = deliveries
  const own = deliveryNote(title)
  const notes = new Set(Object.values(fields).map(deliveryNote))
  return [...notes]
    .filter((note) => note !== null && note !== own)
    .map((note) => (
      <p key={note} className="detail-note">
        {note}
      </p>
    ))
})

type DetailsProblemsProps = {
  space: OpenSpace
  task: OpenedTask
  /** Whether the user works in the details. */
  open: boolean
  /** «Расписание» is open and tells its failure itself. */
  scheduling: boolean
  /** Why the task takes no changes; null while it does. */
  blocked: string | null
  /** The id of the note why the week is not skipped, for its button. */
  skipNote: string
}

/** Why the last changes of the task were not saved, and why its week cannot be skipped. */
export const DetailsProblems = observer(function DetailsProblems({
  space,
  task,
  open,
  scheduling,
  blocked,
  skipNote,
}: DetailsProblemsProps) {
  const { commands, details, plain } = space
  const { id, taskId, occurrence } = task
  const { skipped } = plain.notSaved
  const skipProblem = skipProblemOf(space, task)
  const failures = [
    details.isFailed('priority', taskId) && priorityNotSaved,
    details.isFailed('project', taskId) && projectNotSaved,
    details.isFailed('labels', taskId) && labelsNotSaved,
    isDeleted(occurrence)
      ? commands.restore.failureOf(id, notRestored)
      : commands.remove.failureOf(id, notDeleted),
  ].filter((failure) => typeof failure === 'string')
  return (
    <>
      {open && !scheduling && details.scheduleFailure !== null && (
        <p role="alert" className="text-sm text-destructive">
          {details.scheduleFailure}
        </p>
      )}
      {details.isFailed('completed', id) && <MarkFailure />}
      {isOfWeek(occurrence) &&
        !occurrence.completed &&
        skipProblem !== null &&
        blocked === null && (
          <p id={skipNote} className="detail-note">
            Пропустить неделю нельзя: идёт её сессия. {skipProblem}
          </p>
        )}
      {skipped?.id === id && (
        <p role="alert" className="in-place-of-list text-sm text-destructive">
          {skipNotSaved(skipped.refusal)}
        </p>
      )}
      {failures.map((failure) => (
        <p key={failure} role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      ))}
    </>
  )
})
