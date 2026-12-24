import { useMemo } from 'react'
import type { TasksStore } from '@steady/stores'
import { storedRule } from '@steady/task-sync/recurrence'
import { moveOf } from '@steady/task-sync/task-schedule'
import type {
  BasedOn,
  ScheduleRevisions,
  TaskDetails,
  ListContext,
  TaskLabel,
  MovedOccurrence,
  TaskListItem,
  TaskOccurrence,
  TaskPriority,
  TaskProject,
  TaskSchedule,
} from '@/shared/api'
import type { Notes } from './notes'
import type { useSelection } from './selection'
import type { Subtasks } from './subtasks'
import type { useTaskSpace } from './task-space'
import type { TitleEdit } from './title-edit'

/** A revision is undefined until it is known, and belongs to the shown value only. */
type Revision = number | undefined

/**
 * What the details need to show and change each group of fields of the selected task: how far it
 * got on its way to Focus, the revision a change of it begins on, and its command. A new field of
 * the details is a new group here.
 */
export type TaskFields = {
  /** The delivery of each group; null until it is known. */
  deliveries: TaskDetails['deliveries'] | null
  title: {
    revision: Revision
    save: (title: string, basedOn: Revision) => Promise<boolean>
    /** Tells about an edit that is not saved yet, null once there is none. */
    onEdit: (edit: TitleEdit | null) => void
  }
  schedule: {
    /** Of its day and of its repeat; undefined as a `Revision`. */
    revisions: ScheduleRevisions | undefined
    save: (schedule: TaskSchedule, basedOn: BasedOn) => Promise<boolean>
    /** Why it was not saved the last time; null otherwise. */
    failure: string | null
  }
  priority: { save: (priority: TaskPriority | null) => Promise<boolean>; failed: boolean }
  project: { save: (project: TaskProject | null) => Promise<boolean>; failed: boolean }
  labels: { save: (label: TaskLabel, given: boolean) => Promise<boolean>; failed: boolean }
  subtasks: {
    /** The titles typed for new ones, also of tasks that are not selected any more. */
    typed: Subtasks['typed']
    setCompleted: (subtask: string, completed: boolean) => void
  }
  note: {
    /** The notes being written, also of tasks that are not selected any more. */
    notes: Notes
    /** The note this device has with its revision; null until it is known. */
    stored: { note: string | null; revision: number } | null
  }
  /**
   * Keeps the task in the details while the user is in the middle of changing it: another device
   * may take it out of the list meanwhile.
   */
  hold: () => void
}

type SelectedTaskProps = {
  tasks: TasksStore
  list: ListContext
  today: string
  space: ReturnType<typeof useTaskSpace>
  selection: ReturnType<typeof useSelection>
  notes: Notes
  subtasks: Subtasks
  onTitleEdit: (edit: TitleEdit | null) => void
  /** The task repeats so that this occurrence is no more; its details go on with `next`. */
  onReplaced: (next: TaskOccurrence) => void
  /** The occurrence was moved to another day. */
  onMoved: (moved: MovedOccurrence) => void
}

const notSaved = 'Не удалось сохранить задачу. Повторите попытку.'

/** The whole rule of a series, also of one that ended; its later changes are not in the fields. */
const ruleOf = ({ series, ended }: Pick<TaskListItem, 'series' | 'ended'>) =>
  storedRule((series ?? ended)?.rule ?? [])

/** The task the details show with its fields, both null without one. */
export function useSelectedTask({
  tasks,
  list,
  today,
  space,
  selection,
  notes,
  subtasks,
  onTitleEdit,
  onReplaced,
  onMoved,
}: SelectedTaskProps): { selected: TaskListItem | null; fields: TaskFields | null } {
  const { selected: listed, standsIn, hold } = selection
  const open = tasks.openDetails
  // The ones of the task before stay until the new ones are read.
  const details = open !== null && open.id === listed?.id ? open : null
  const note = details?.note ?? null
  const noteRevision = details?.revisions.note
  const stored = useMemo(
    () => (noteRevision === undefined ? null : { note, revision: noteRevision }),
    [note, noteRevision],
  )
  const read = details?.item(list, today) ?? null
  // The list does not follow a task it does not show; the details do. Under a filter that keeps only
  // its subtasks the list has some of them, and the details all.
  const selected =
    read && standsIn
      ? read
      : read && listed?.contextOnly
        ? { ...listed, children: read.children, progress: read.progress }
        : listed
  if (!selected) return { selected, fields: null }
  const { id, taskId, series, scheduledOn } = selected
  // A revision belongs to the value it was listed with, not to one the user has just changed.
  const sameSchedule =
    details?.listed.scheduledOn === selected.scheduledOn &&
    details.listed.plannedTime === selected.plannedTime &&
    ruleOf(details.listed) === ruleOf(selected)
  return {
    selected,
    fields: {
      deliveries: details?.deliveries ?? null,
      title: {
        revision: details?.listed.title === selected.title ? details.revisions.title : undefined,
        save: (title, basedOn) => space.saveTitle(taskId, title, basedOn),
        onEdit: onTitleEdit,
      },
      schedule: {
        revisions: sameSchedule ? details.revisions : undefined,
        async save(schedule, basedOn) {
          // On another day the task leaves the list, but not the details.
          hold(id)
          const { saved, next } = await space.saveSchedule(id, schedule, basedOn)
          if (next) onReplaced(next)
          const { day, repeat = null } = schedule
          // A one-off task that begins to repeat has another place, not another day.
          if (saved && day !== scheduledOn && (series || !repeat)) onMoved(moveOf(selected, day))
          return saved
        },
        failure:
          space.notSaved.schedule?.id === id ? (space.notSaved.schedule.refusal ?? notSaved) : null,
      },
      priority: {
        save: (priority) => space.savePriority(taskId, priority),
        failed: space.notSaved.priority?.id === taskId,
      },
      project: {
        save(project) {
          // It may leave the open list, but not the details.
          hold(id)
          return space.saveProject(taskId, project)
        },
        failed: space.notSaved.project?.id === taskId,
      },
      labels: {
        save(label, given) {
          // As with the project.
          hold(id)
          return space.saveLabel(taskId, label, given)
        },
        failed: space.notSaved.labels?.id === taskId,
      },
      subtasks: {
        typed: subtasks.typed,
        setCompleted: (subtask, completed) => void space.setCompleted(subtask, completed),
      },
      note: { notes, stored },
      hold: () => hold(id),
    },
  }
}
