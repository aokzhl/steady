import { useEffect, useState, type DragEvent } from 'react'
import { movedMeanwhileProblem } from '@steady/task-sync/task-refusal'
import type { TaskListItem } from '@/shared/api'
import { dropOn, isMovable, type DropTarget } from './drop'

export type TaskDrag = ReturnType<typeof useTaskDrag>

/** The target under the pointer: the element with `data-drop` around it. */
const targetOf = ({ target }: DragEvent): DropTarget | null =>
  (target instanceof Element && target.closest<HTMLElement>('[data-drop]')?.dataset.drop) || null

/**
 * Moving a task of the calendar with the mouse, by the drag and drop of the system: it tells a press from
 * a drag, scrolls at the edges and stops at Escape. `onMove` gets the new day, null for none, and
 * `onRefuse` the reason a target does not take the task. «Расписание» does the same from the keyboard.
 */
export function useTaskDrag({
  today,
  find,
  onMove,
  onRefuse,
}: {
  today: string
  /** The occurrence as it is now, null if the calendar has it no more: it may change while it is dragged. */
  find: (id: string) => TaskListItem | null
  onMove: (item: TaskListItem, day: string | null) => void
  onRefuse: (reason: string) => void
}) {
  const [dragged, setDragged] = useState<TaskListItem | null>(null)
  /** The target that takes the task if it is dropped now. */
  const [over, setOver] = useState<DropTarget | null>(null)
  const dropOf = (target: DropTarget | null) =>
    dragged && target !== null ? dropOn(dragged, target, today) : null
  function stop() {
    setDragged(null)
    setOver(null)
  }
  function dragOver(event: DragEvent) {
    const target = targetOf(event)
    const drop = dropOf(target)
    setOver(drop && 'day' in drop ? target : null)
    if (!drop) return
    // A refusing one is dropped on as well, to tell why.
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }
  // The preview may go away while it is dragged, as after a change on another device: its `dragend` does
  // not come then. The pointer moves again only once the drag is over.
  useEffect(() => {
    if (!dragged) return
    window.addEventListener('pointermove', stop)
    return () => window.removeEventListener('pointermove', stop)
  }, [dragged])
  return {
    over,
    /** Whether the dragged task cannot go to `target`, which shows so before it is dropped there. */
    isRefused(target: DropTarget) {
      const drop = dropOf(target)
      return drop !== null && 'refused' in drop
    },
    /** For the preview of `item`. */
    source: (item: TaskListItem) =>
      isMovable(item)
        ? {
            draggable: true,
            'data-dragged': item.id === dragged?.id || undefined,
            onDragStart(event: DragEvent) {
              event.dataTransfer.effectAllowed = 'move'
              // Not a text: a field of the window must not take it.
              event.dataTransfer.setData('application/x-steady-task', item.id)
              setDragged(item)
            },
            onDragEnd: stop,
          }
        : {},
    /** For what is around every target. */
    targets: {
      // A target under a pointer that has stopped gets no `dragover` at once.
      onDragEnter: dragOver,
      onDragOver: dragOver,
      onDragLeave(event: DragEvent) {
        const { currentTarget, relatedTarget } = event
        if (!(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) setOver(null)
      },
      onDrop(event: DragEvent) {
        const target = targetOf(event)
        if (!dragged || !dropOf(target)) return
        event.preventDefault()
        stop()
        const item = find(dragged.id)
        if (!item || item.scheduledOn !== dragged.scheduledOn)
          return onRefuse(movedMeanwhileProblem)
        const drop = dropOn(item, target!, today)
        if (!drop) return
        if ('refused' in drop) onRefuse(drop.refused)
        else onMove(item, drop.day)
      },
    },
  }
}
