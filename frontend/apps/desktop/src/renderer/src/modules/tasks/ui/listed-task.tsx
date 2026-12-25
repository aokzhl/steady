import { memo, useMemo, type Ref } from 'react'
import { computed } from 'mobx'
import { observer } from 'mobx-react-lite'
import { isOfWeek } from '@steady/task-sync/series'
import { childrenShown, pathLabel, restoreProblem } from '@steady/task-sync/subtask'
import { inList, isArchived, rowCompletedAt, rowProject } from '@steady/task-sync/task-list'
import type { ListContext, ListedRecord, ListFilter, TaskListItem, TaskProject } from '@/shared/api'
import { Fold, Rows } from '@/shared/ui/motion'
import type { OpenSpace } from '../model/open-space'
import { SubtaskRow } from './subtask-row'
import type { TaskDesk } from './task-desk'
import { TaskRow } from './task-row'
import { useTasks } from './tasks-provider'

type ListedTaskProps = {
  item: TaskListItem
  /** The place that shows it, with its details beside it. */
  desk: TaskDesk
  /** The day its days read relative to. */
  today: string
  /** The project the row names; null where its place already does. */
  project: TaskProject | null
}

/** A task of a place that is not on the models yet, as the days of the calendar. */
export const ListedTask = observer(function ListedTask({
  item,
  desk,
  today,
  project,
}: ListedTaskProps) {
  const { expanded } = useTasks()
  const { space, detailsOf, latest } = desk
  return (
    <TaskWithSubtasks
      item={item}
      today={today}
      project={project}
      completedAt={null}
      isExpanded={expanded.includes(item.taskId)}
      leavesSkipped={isOfWeek(item) && space.leavesSkipped(item)}
      space={space}
      openTask={latest}
      stateOf={(shown) => {
        const { ref, selected } = detailsOf(shown)
        return { titleRef: ref, selected }
      }}
    />
  )
})

type ListRowProps = {
  space: OpenSpace
  row: ListedRecord
  list: ListContext
  filter: ListFilter
  /** The day the row was read for. */
  today: string
  /** The title that takes the focus back from the details, which one of the rows has. */
  trigger: Ref<HTMLButtonElement>
  openTask: TaskDesk['latest']
}

/**
 * A row of the open list. It follows its own task alone: another one that changes, or is selected, does
 * not draw it anew.
 */
export const ListRow = observer(function ListRow({
  space,
  row,
  list,
  filter,
  today,
  trigger,
  openTask,
}: ListRowProps) {
  const { tasks, place } = space.stores
  // Each row asks whether it is about itself, and is drawn only with another answer.
  const [selected, focused, isExpanded] = useMemo(() => {
    const isWithin = (id: string | null) =>
      id !== null && (row.id === id || row.children.some((child) => child.id === id)) ? id : null
    return [
      computed(() => isWithin(space.markedRow)),
      computed(() => isWithin(space.focusRow)),
      computed(() => {
        const task = tasks.occurrence(row.id)?.task.id
        return task !== undefined && (place.view?.expanded.includes(task) ?? false)
      }),
    ]
  }, [space, row, tasks, place])
  const marked = selected.get()
  const back = focused.get()
  if (!tasks.occurrence(row.id)) return null
  const item = tasks.itemOf(row)
  return (
    <TaskWithSubtasks
      item={item}
      today={today}
      project={rowProject(list, item)}
      completedAt={rowCompletedAt(list, filter, item)}
      isExpanded={isExpanded.get()}
      leavesSkipped={isOfWeek(item) && !inList(list, today, { ...item, skipped: true }, filter)}
      space={space}
      openTask={openTask}
      stateOf={({ id }) => ({ titleRef: id === back ? trigger : null, selected: id === marked })}
    />
  )
})

type TaskWithSubtasksProps = Omit<ListedTaskProps, 'desk'> & {
  /** The moment of the mark, where it orders the list. */
  completedAt: string | null
  /** Whether the user has its subtasks shown. */
  isExpanded: boolean
  /** Whether the place shows the week no more once it is skipped. */
  leavesSkipped: boolean
  space: OpenSpace
  openTask: TaskDesk['latest']
  /** What the row of the task, or of a subtask, shows of its place. */
  stateOf: (item: TaskListItem) => Pick<RowState, 'titleRef' | 'selected'>
}

/**
 * A task as every place lists it, one of its `Rows`: its row with its commands, and its subtasks under it
 * when open.
 */
const TaskWithSubtasks = observer(function TaskWithSubtasks({
  item,
  today,
  project,
  completedAt,
  isExpanded,
  leavesSkipped,
  space,
  openTask,
  stateOf,
}: TaskWithSubtasksProps) {
  const rowOf = (shown: TaskListItem) => ({
    ...{ item: shown, space, openTask, ...stateOf(shown) },
    marking: space.stores.tasks.occurrence(shown.id)?.isMarking ?? false,
  })
  const subtasks = childrenShown(item, isExpanded ? [item.taskId] : [])
  return (
    <Fold id={item.id}>
      <ListedRow
        {...rowOf(item)}
        today={today}
        project={project}
        completedAt={completedAt}
        open={subtasks?.open ?? null}
        fixed={subtasks?.fixed ?? false}
        leavesSkipped={leavesSkipped}
      />
      {subtasks && (
        <Rows of={item.id}>
          {subtasks.open && (
            <Fold id="subtasks">
              <div role="group" aria-label={'Подзадачи: ' + item.title}>
                <Rows of={item.id}>
                  {item.children.map((child) => (
                    <Fold key={child.id} id={child.id}>
                      <ListedSubtask {...rowOf(child)} />
                    </Fold>
                  ))}
                </Rows>
              </div>
            </Fold>
          )}
        </Rows>
      )}
    </Fold>
  )
})

/** What a row shows of its place beside its task. */
type RowState = {
  item: TaskListItem
  titleRef: Ref<HTMLButtonElement>
  selected: boolean
  /** Whether its mark is being changed here. */
  marking: boolean
  space: OpenSpace
  /** Opens its details as they are opened now. */
  openTask: TaskDesk['latest']
}

type ListedRowProps = RowState &
  Pick<TaskWithSubtasksProps, 'today' | 'project' | 'completedAt' | 'leavesSkipped'> & {
    /** Whether its subtasks show, null without any, and whether they always do. */
    open: boolean | null
    fixed: boolean
  }

/** The row of a task, drawn again only with what it shows: a list may have hundreds. */
const ListedRow = memo(function ListedRow({
  item,
  today,
  project,
  completedAt,
  open,
  fixed,
  leavesSkipped,
  titleRef,
  selected,
  marking,
  space,
  openTask,
}: ListedRowProps) {
  return (
    <TaskRow
      data-task-id={item.id}
      occurrence={item.id}
      // A deleted subtask is a row of its own, with its path.
      title={pathLabel(item)}
      progress={item.progress}
      subtasks={
        open === null
          ? null
          : { open, fixed, onToggle: () => space.stores.place.expand(item.taskId, !open) }
      }
      contextOnly={item.contextOnly}
      priority={item.priority}
      project={project}
      labels={item.labels}
      readOnly={isArchived(item)}
      completed={item.completed}
      marking={marking}
      onCompletedChange={(completed) => void space.setCompleted(item.id, completed)}
      skip={
        isOfWeek(item)
          ? {
              on: item.skipped,
              set: (skipped) =>
                void (skipped ? space.skipFromRow(item) : space.setSkipped(item.id, false)),
              onLeave: leavesSkipped ? () => space.focusList() : null,
            }
          : null
      }
      day={item.scheduledOn}
      today={today}
      minutes={item.plannedTime}
      series={item.series}
      completedAt={completedAt}
      deleted={
        item.deletedAt === null
          ? null
          : {
              at: item.deletedAt,
              problem: restoreProblem(item),
              restore: async () => {
                // The row goes away with its button.
                if (await space.commands.restore.run(item)) space.focusList()
              },
            }
      }
      delivery={item.delivery}
      details={{ ref: titleRef, selected, open: () => openTask.current(item) }}
    />
  )
})

const ListedSubtask = memo(function ListedSubtask({
  item,
  titleRef,
  selected,
  marking,
  space,
  openTask,
}: RowState) {
  return (
    <SubtaskRow
      data-task-id={item.id}
      subtask={item}
      readOnly={isArchived(item)}
      marking={marking}
      onCompletedChange={(completed) => void space.setCompleted(item.id, completed)}
      details={{ ref: titleRef, selected, open: () => openTask.current(item) }}
    />
  )
})
