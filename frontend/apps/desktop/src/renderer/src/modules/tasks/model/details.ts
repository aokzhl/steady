import type { OpenedTask, TaskCommandKind, TasksStore } from '@steady/stores'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { moveOf } from '@steady/task-sync/task-schedule'
import { normalTitle } from '@steady/task-sync/task-title'
import { computed, computedStruct, makeObservable } from 'mobx'
import type {
  BasedOn,
  MovedOccurrence,
  ScheduleRevisions,
  TaskLabel,
  TaskOccurrence,
  TaskProject,
  TaskSchedule,
} from '@/shared/api'
import type { SelectionStore } from './selection'

const notSaved = 'Не удалось сохранить задачу. Повторите попытку.'

type DetailsProps = {
  tasks: TasksStore
  selection: SelectionStore
  /** The task repeats so that this occurrence is no more; its details go on with `next`. */
  onReplaced: (next: TaskOccurrence) => void
  /** The occurrence was moved to another day. */
  onMoved: (moved: MovedOccurrence) => void
}

/**
 * What the details know of the selected task besides its record: how far each field got on its way to
 * Focus and the revision a change of it begins on. A revision belongs to the value it was listed with,
 * not to one the user has just changed: until the space lists that one it is undefined.
 */
export class DetailsStore {
  private readonly parts: DetailsProps

  constructor(parts: DetailsProps) {
    this.parts = parts
    makeObservable<this, 'read'>(this, {
      ...{ task: computed, read: computed, titleRevision: computed },
      ...{ deliveries: computedStruct, locked: computedStruct, isDiscardable: computed },
      ...{ scheduleRevisions: computedStruct, note: computedStruct },
    })
  }

  get task(): OpenedTask | null {
    return this.parts.selection.selected
  }
  /** The ones of the task before stay until the new ones are read. */
  private get read() {
    const { details } = this.parts.tasks
    return details !== null && details.id === this.parts.selection.selectedId ? details : null
  }

  /** The delivery of each group of fields; null until it is known. */
  get deliveries() {
    return this.read?.deliveries ?? null
  }
  /** The fields that take no change until the user decides about one the server refused. */
  get locked() {
    const { deliveries } = this
    const isLocked = (field: 'title' | 'priority' | 'project' | 'labels' | 'note') =>
      deliveries !== null && awaitsChoice(deliveries[field])
    return {
      title: isLocked('title'),
      priority: isLocked('priority'),
      project: isLocked('project'),
      labels: isLocked('labels'),
      note: isLocked('note'),
    }
  }
  /** Whether Focus refused its creation, so it can only be removed from this Mac, also from the archive. */
  get isDiscardable() {
    return this.deliveries !== null && awaitsChoice(this.deliveries.deleted)
  }
  get titleRevision(): number | undefined {
    const own = this.task?.occurrence.task
    return this.read && own?.listed.title === own?.title ? this.read.revisions.title : undefined
  }
  /** Of its day and of its repeat. */
  get scheduleRevisions(): ScheduleRevisions | undefined {
    const { read, task } = this
    if (!read || !task) return undefined
    const { listed, scheduledOn, plannedTime } = task.occurrence
    if (listed.scheduledOn !== scheduledOn || listed.plannedTime !== plannedTime) return undefined
    const { schedule, recurrence } = read.revisions
    return { schedule, recurrence }
  }
  /** The note this device has with its revision; null until it is known. */
  get note() {
    return this.read && { note: this.read.note, revision: this.read.revisions.note }
  }

  /** Whether the last change of the kind was not saved for this task or occurrence. */
  isFailed(kind: TaskCommandKind, id: string) {
    return this.parts.tasks.problem(kind)?.id === id
  }
  /** Why the schedule was not saved the last time; null otherwise. */
  get scheduleFailure() {
    const problem = this.parts.tasks.problem('schedule')
    if (!problem || problem.id !== this.task?.id) return null
    return problem.refused ? problem.text : notSaved
  }

  /**
   * Keeps the task in the details while the user is in the middle of changing it: another device
   * may take it out of the list meanwhile.
   */
  readonly hold = () => {
    if (this.task) this.parts.selection.hold(this.task.id)
  }

  // Each change is of the task that shows as the user makes it; true once it is saved.

  readonly saveTitle = async (task: OpenedTask, title: string, basedOn: number | undefined) =>
    task.occurrence.task.rename(normalTitle(title), basedOn)

  async saveSchedule({ occurrence }: OpenedTask, schedule: TaskSchedule, basedOn: BasedOn) {
    const { selection, onReplaced, onMoved } = this.parts
    const { id, series, scheduledOn } = occurrence
    const { day, repeat = null } = schedule
    const move = moveOf(occurrence, day)
    // On another day the task leaves the list, but not the details.
    selection.hold(id)
    const saved = await occurrence.setSchedule(schedule, basedOn)
    if (saved?.next) onReplaced(saved.next)
    // A one-off task that begins to repeat has another place, not another day.
    if (saved && day !== scheduledOn && (series || !repeat)) onMoved(move)
    return saved !== null
  }
  saveProject({ id, occurrence }: OpenedTask, project: TaskProject | null) {
    // It may leave the open list, but not the details.
    this.parts.selection.hold(id)
    return occurrence.task.setProject(project?.id ?? null)
  }
  saveLabel({ id, occurrence }: OpenedTask, label: TaskLabel, given: boolean) {
    // As with the project.
    this.parts.selection.hold(id)
    return occurrence.task.setLabel(label.id, given)
  }
}
