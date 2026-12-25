import type { DragEvent } from 'react'
import { movedMeanwhileProblem } from '@steady/task-sync/task-refusal'
import { makeAutoObservable, observableRef } from 'mobx'
import type { TaskListItem } from '@/shared/api'
import { dropOn, type DropTarget } from './drop'

type TaskDragProps = {
  today: () => string
  /** The occurrence as it is now, null if the calendar has it no more: it may change while it is dragged. */
  find: (id: string) => TaskListItem | null
  /** Moves it to a new day, null for none; resolves once that is saved, or is not. */
  onMove: (item: TaskListItem, day: string | null) => Promise<void>
  /** Tells why a target does not take the task. */
  onRefuse: (reason: string) => void
}

/** The target under the pointer: the element with `data-drop` around it. */
const targetOf = ({ target }: DragEvent): DropTarget | null =>
  (target instanceof Element && target.closest<HTMLElement>('[data-drop]')?.dataset.drop) || null

/**
 * Moving a task of the calendar with the mouse, by the drag and drop of the system: it tells a press from
 * a drag, scrolls at the edges and stops at Escape. «Расписание» does the same from the keyboard.
 */
export class TaskDrag {
  dragged: TaskListItem | null = null
  /** The target that takes the task if it is dropped now. */
  over: DropTarget | null = null
  /** The task just dropped, whose preview takes the focus where it is now. */
  private dropped: { id: string; day: string | null } | null = null
  private readonly parts: TaskDragProps

  constructor(parts: TaskDragProps) {
    this.parts = parts
    makeAutoObservable<this, 'parts' | 'dropped'>(
      this,
      { ...{ parts: false, dropped: false, targets: false }, dragged: observableRef },
      { autoBind: true },
    )
  }

  /** Whether the dragged task cannot go to `target`, which shows so before it is dropped there. */
  isRefused(target: DropTarget) {
    const drop = this.dropOf(target)
    return drop !== null && 'refused' in drop
  }

  /** The preview of `item` is taken with the mouse. */
  start(event: DragEvent, item: TaskListItem) {
    event.dataTransfer.effectAllowed = 'move'
    // Not a text: a field of the window must not take it.
    event.dataTransfer.setData('application/x-steady-task', item.id)
    this.dragged = item
    // The preview may go away while it is dragged, as after a change on another device: its `dragend` does
    // not come then. The pointer moves again only once the drag is over.
    window.addEventListener('pointermove', this.stop)
  }
  stop() {
    window.removeEventListener('pointermove', this.stop)
    this.dragged = null
    this.over = null
  }

  /** For what is around every target. */
  readonly targets = {
    // A target under a pointer that has stopped gets no `dragover` at once.
    onDragEnter: (event: DragEvent) => this.dragOver(event),
    onDragOver: (event: DragEvent) => this.dragOver(event),
    onDragLeave: ({ currentTarget, relatedTarget }: DragEvent) => {
      if (!(relatedTarget instanceof Node && currentTarget.contains(relatedTarget)))
        this.goOver(null)
    },
    onDrop: (event: DragEvent) => this.drop(event),
  }

  /**
   * Gives the focus to the preview of the task just dropped, once `place` of its new day, null for the
   * groups without one, shows it among `rows`; «Ещё N» stands for one that does not fit.
   */
  takeFocus(place: Element | null, day: string | null, rows: readonly { id: string }[]) {
    const { dropped } = this
    if (!dropped || dropped.day !== day || !rows.some(({ id }) => id === dropped.id)) return
    const preview =
      place?.querySelector<HTMLElement>(`[data-task-id="${dropped.id}"]`) ??
      place?.querySelector<HTMLElement>('.month-more')
    if (!preview) return
    this.dropped = null
    preview.focus({ preventScroll: true })
  }

  private dropOf(target: DropTarget | null) {
    const { dragged, parts } = this
    return dragged && target !== null ? dropOn(dragged, target, parts.today()) : null
  }
  private goOver(target: DropTarget | null) {
    this.over = target
  }
  private dragOver(event: DragEvent) {
    const target = targetOf(event)
    const drop = this.dropOf(target)
    this.goOver(drop && 'day' in drop ? target : null)
    if (!drop) return
    // A refusing one is dropped on as well, to tell why.
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }
  private drop(event: DragEvent) {
    const target = targetOf(event)
    const { dragged, parts } = this
    if (!dragged || !this.dropOf(target)) return
    event.preventDefault()
    this.stop()
    const item = parts.find(dragged.id)
    if (!item || item.scheduledOn !== dragged.scheduledOn)
      return parts.onRefuse(movedMeanwhileProblem)
    const drop = dropOn(item, target!, parts.today())
    if (!drop) return
    if ('refused' in drop) return parts.onRefuse(drop.refused)
    const own = { id: item.id, day: drop.day }
    this.dropped = own
    void parts.onMove(item, drop.day).then(() => {
      // One that is not moved after all takes nothing later.
      if (this.dropped === own) this.dropped = null
    })
  }
}
