import { useId, useState, useSyncExternalStore, type RefObject } from 'react'
import { ChevronRight } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { OpenedTask, type Occurrence } from '@steady/stores'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { newSubtaskNote } from '@steady/task-sync/series'
import { completionLabel } from '@steady/task-sync/task-row'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import type { DetailsSpace } from '../model/details-space'
import { markNotSaved } from '../../commons/model/problems'
import { NewSubtask, SubtasksHeading } from '../../commons/ui/new-subtask'
import { Struck } from '../../commons/ui/struck'

/** What the list tells over its rows, for a window where the details take its place. */
export const MarkFailure = () => (
  <p role="alert" className="in-place-of-list text-sm text-destructive">
    {markNotSaved}
  </p>
)

type SubtasksSectionProps = {
  space: DetailsSpace
  task: OpenedTask
  /** The current local day. */
  today: string
  /** Opens the details of a subtask as they are opened now. */
  openTask: RefObject<(task: OpenedTask) => void>
  /**
   * Why the task takes no changes, as while it is deleted. What was typed meanwhile stays to be
   * copied, and can be added once the task takes changes again. Null while it does.
   */
  blocked: string | null
  /** Whether Focus refused the creation of the task, so it would refuse a subtask too. */
  refused: boolean
  /** What was typed for a task that takes no changes was given up, with the focus on its button. */
  onGiveUp: () => void
}

/** «Подзадачи» in the details of a task: each is marked and opened by itself, and new ones added. */
export const SubtasksSection = observer(function SubtasksSection({
  space,
  task,
  today,
  openTask,
  blocked,
  refused,
  onGiveUp,
}: SubtasksSectionProps) {
  const id = useId()
  const { taskId, occurrence, subtasks } = task
  const { typed } = space.details.subtasks
  const read = () => typed.state(taskId)
  const entered = useSyncExternalStore(typed.subscribe, read, read)
  const takesMore = blocked === null && !refused
  const hasTyped = entered.text.trim() !== ''
  /** A day of a series that is over takes no new ones, the next days do. */
  const elsewhere = takesMore ? newSubtaskNote(occurrence, today) : null
  if (!takesMore && !hasTyped && subtasks.length === 0) return null
  return (
    <section aria-labelledby={id} className="detail-section">
      <SubtasksHeading id={id} progress={task.progress} />
      {subtasks.length > 0 && (
        <ul>
          {subtasks.map((subtask) => (
            <DetailsSubtask
              key={subtask.id}
              space={space}
              subtask={subtask}
              isBlocked={blocked !== null}
              openTask={openTask}
            />
          ))}
        </ul>
      )}
      {(takesMore || hasTyped) && (
        <NewSubtask
          typed={{
            text: entered.text,
            problem: (hasTyped && blocked) || entered.problem,
          }}
          readOnly={!takesMore}
          onChange={(text) => {
            space.details.hold()
            typed.change(taskId, text)
          }}
          onAdd={() => void typed.add(taskId)}
          onLeave={() => takesMore && void typed.add(taskId)}
        />
      )}
      {elsewhere && <p className="detail-note">{elsewhere}</p>}
      {!takesMore && hasTyped && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="justify-self-start"
          onClick={() => {
            typed.change(taskId, '')
            onGiveUp()
          }}
        >
          Не добавлять
        </Button>
      )}
    </section>
  )
})

/** A subtask with its checkbox, which opens its own details. */
const DetailsSubtask = observer(function DetailsSubtask({
  space,
  subtask,
  isBlocked,
  openTask,
}: Pick<SubtasksSectionProps, 'space' | 'openTask'> & { subtask: Occurrence; isBlocked: boolean }) {
  const id = useId()
  const { completed, delivery } = subtask
  const { title } = subtask.task
  /** Whether it was marked here, so that its title is struck through in sight. */
  const [isMarked, setIsMarked] = useState(false)
  const note = deliveryNote(delivery)
  return (
    <li className="subtask">
      <Checkbox
        aria-label={completionLabel(title)}
        checked={completed}
        disabled={isBlocked || awaitsChoice(delivery)}
        onCheckedChange={(checked) => {
          setIsMarked(true)
          void subtask.setCompleted(checked === true)
        }}
      />
      <button
        type="button"
        aria-label={'Открыть подзадачу ' + title}
        aria-describedby={note ? id : undefined}
        onClick={() => openTask.current(new OpenedTask({ occurrence: subtask }))}
      >
        <span className={completed ? 'text-muted-foreground' : ''}>
          <Struck done={completed} own={isMarked}>
            {title}
          </Struck>
        </span>
        <ChevronRight aria-hidden />
      </button>
      {note && (
        <small id={id} className="detail-note">
          {note}
        </small>
      )}
      {space.details.isFailed('completed', subtask.id) && <MarkFailure />}
    </li>
  )
})
