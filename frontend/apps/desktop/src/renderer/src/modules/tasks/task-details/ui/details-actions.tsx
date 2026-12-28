import { Check, SkipForward, Trash2, Undo2 } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { OpenedTask } from '@steady/stores'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { isOfWeek } from '@steady/task-sync/series'
import { Button } from '@/shared/ui/button'
import type { DetailsSpace } from '../model/details-space'
import { notDeleted, skipProblemOf } from './details-problems'
import { DiscardTask } from './discard-task'
import { TimeToolsMenu } from '../../commons/ui/time-tools-menu'

type DetailsActionsProps = {
  space: DetailsSpace
  task: OpenedTask
  isArchived: boolean
  /** Whether Focus refused its creation, so that it can only be removed from this Mac. */
  isDiscardable: boolean
  /** The id of the note why the week is not skipped. */
  skipNote: string
  onRemove: () => void
  onDiscard: () => Promise<boolean>
}

/** The commands on the task under its fields; one of an archived project has only its removal. */
export const DetailsActions = observer(function DetailsActions({
  space,
  task,
  isArchived,
  isDiscardable,
  skipNote,
  onRemove,
  onDiscard,
}: DetailsActionsProps) {
  const { occurrence } = task
  const { completed, skipped, delivery, parent } = occurrence
  const ofWeek = isOfWeek(occurrence)
  const skipProblem = skipProblemOf(space, task)
  const discard = isDiscardable && (
    <DiscardTask
      discard={onDiscard}
      failure={space.commands.discard.failureOf(task.id, notDeleted)}
    />
  )
  if (isArchived) return <div className="detail-actions">{discard}</div>
  return (
    <div className="detail-actions">
      {/* The three actions of a week fit the inspector only so. */}
      <TimeToolsMenu
        tools={space.tools}
        occurrence={task.id}
        title={occurrence.task.title}
        variant="details"
        compact={ofWeek}
      />
      {skipped ? (
        <span className="skip-status">
          <SkipForward aria-hidden /> Пропущено
        </span>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          type="button"
          disabled={awaitsChoice(delivery)}
          // A double click is one press: another task may have come under it.
          onClick={(event) => event.detail <= 1 && void occurrence.setCompleted(!completed)}
        >
          {completed ? (
            <>
              Выполнено <Check />
            </>
          ) : (
            <>
              <Check /> Выполнить
            </>
          )}
        </Button>
      )}
      {/* One button, so it keeps the focus as the week is skipped and taken back. */}
      {ofWeek && !completed && (
        <Button
          key="skip"
          variant="ghost"
          size="sm"
          type="button"
          disabled={awaitsChoice(delivery)}
          className="aria-disabled:opacity-50"
          aria-disabled={skipProblem !== null || undefined}
          aria-describedby={skipProblem === null ? undefined : skipNote}
          title={skipProblem ?? undefined}
          onClick={(event) => {
            if (event.detail > 1 || skipProblem !== null) return
            // The next week takes its row in the lists of all days.
            space.details.hold()
            void occurrence.setSkipped(!skipped)
          }}
        >
          {skipped ? <Undo2 /> : <SkipForward />} {skipped ? 'Вернуть' : 'Пропустить'}
        </Button>
      )}
      {discard || (
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          className="ml-auto text-muted-foreground hover:text-destructive"
          aria-label={parent ? 'Удалить подзадачу' : 'Удалить задачу'}
          title={parent ? 'Удалить подзадачу' : 'Удалить задачу'}
          // A double click is one press.
          onClick={(event) => event.detail <= 1 && onRemove()}
        >
          <Trash2 />
        </Button>
      )}
    </div>
  )
})
