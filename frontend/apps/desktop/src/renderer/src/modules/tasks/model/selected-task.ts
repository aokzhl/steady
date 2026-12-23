import { useMemo } from 'react'
import { groupOf } from '@steady/task-sync/task-list'
import type {
  TaskDetails,
  ListContext,
  TaskListItem,
  TaskOccurrence,
  TaskPriority,
  TaskProject,
  TaskSchedule,
} from '@/shared/api'
import type { Notes } from './notes'
import type { useSelection } from './selection'
import { useSelectedDetails, type useTaskSpace } from './task-space'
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
    revision: Revision
    save: (schedule: TaskSchedule, basedOn: Revision) => Promise<boolean>
    failed: boolean
  }
  priority: { save: (priority: TaskPriority | null) => Promise<boolean>; failed: boolean }
  project: { save: (project: TaskProject | null) => Promise<boolean>; failed: boolean }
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

/** A task as `list` shows it, also one just created that the list does not have yet. */
export function asListItem(list: ListContext, today: string, task: TaskOccurrence): TaskListItem {
  const { priority = null, project = null, scheduledOn = null, plannedTime = null } = task
  const { completedAt = null, deletedAt = null } = task
  const fields = { priority, project, scheduledOn, plannedTime, completedAt, deletedAt }
  return { ...task, ...fields, group: groupOf(list, today, task) }
}

type SelectedTaskProps = {
  scope: string
  list: ListContext
  today: string
  space: ReturnType<typeof useTaskSpace>
  selection: ReturnType<typeof useSelection>
  notes: Notes
  onTitleEdit: (edit: TitleEdit | null) => void
}

/** The task the details show with its fields, both null without one. */
export function useSelectedTask({
  scope,
  list,
  today,
  space,
  selection,
  notes,
  onTitleEdit,
}: SelectedTaskProps): { selected: TaskListItem | null; fields: TaskFields | null } {
  const { selected: listed, standsIn, hold } = selection
  const details = useSelectedDetails(scope, listed?.id ?? null, space.opening)
  const stored = useMemo(
    () => details && { note: details.note, revision: details.revisions.note },
    [details],
  )
  // The list does not follow a task it does not show; the details do.
  const selected = standsIn && details ? asListItem(list, today, details) : listed
  if (!selected) return { selected, fields: null }
  const { id, taskId } = selected
  // The list and the details arrive apart: a revision belongs to its own value only.
  const sameSchedule =
    details?.scheduledOn === selected.scheduledOn && details.plannedTime === selected.plannedTime
  return {
    selected,
    fields: {
      deliveries: details?.deliveries ?? null,
      title: {
        revision: details?.title === selected.title ? details.revisions.title : undefined,
        save: (title, basedOn) => space.saveTitle(taskId, title, basedOn),
        onEdit: onTitleEdit,
      },
      schedule: {
        revision: sameSchedule ? details.revisions.schedule : undefined,
        save(schedule, basedOn) {
          // On another day the task leaves the list, but not the details.
          hold(id)
          return space.saveSchedule(id, schedule, basedOn)
        },
        failed: space.notSaved.schedule === id,
      },
      priority: {
        save: (priority) => space.savePriority(taskId, priority),
        failed: space.notSaved.priority === taskId,
      },
      project: {
        save(project) {
          // It may leave the open list, but not the details.
          hold(id)
          return space.saveProject(taskId, project)
        },
        failed: space.notSaved.project === taskId,
      },
      note: { notes, stored },
      hold: () => hold(id),
    },
  }
}
