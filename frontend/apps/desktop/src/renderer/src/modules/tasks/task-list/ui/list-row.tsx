import { memo, type Ref, type RefObject } from 'react'
import { observer } from 'mobx-react-lite'
import type { SpaceStore } from '@steady/stores'
import { isOfWeek } from '@steady/task-sync/series'
import { childrenShown, pathLabel, restoreProblem } from '@steady/task-sync/subtask'
import { isArchived, rowCompletedAt, rowProject } from '@steady/task-sync/task-list'
import type { ListContext, ListedRecord, ListFilter, TaskListItem, TaskProject } from '@/shared/api'
import { useComputed } from '@/shared/lib/computed'
import { Fold, Rows } from '@/shared/ui/motion'
import type { ShownRows } from '../../commons/model/shown-rows'
import type { TaskRows } from '../model/task-rows'
import type { TimeTools } from '../../commons/model/time-tools'
import { SubtaskRow } from './subtask-row'
import { TaskRow } from './task-row'

/** What the rows need of the open space. */
export type RowsSpace = {
  readonly stores: SpaceStore
  readonly rows: TaskRows
  readonly tools: TimeTools
  /** Moves the focus to the list, as from a row that is gone. */
  readonly focusList: () => void
}
/** Opens the details of a task as they are opened now. */
type OpenTask = RefObject<(task: TaskListItem) => void>

type ListRowProps = {
  space: RowsSpace
  /** The rows of the place it is one of. */
  shown: ShownRows
  row: ListedRecord
  list: ListContext
  filter: ListFilter
  /** The day the row was read for. */
  today: string
  /** The title that takes the focus back from the details, which one of the rows has. */
  trigger: Ref<HTMLButtonElement>
  openTask: OpenTask
  /** Whether it only keeps its place yet, see `ListRows`. */
  waits?: boolean
}

/** `id` if it is of the row or of a subtask under it. */
const within = (row: ListedRecord, id: string | null) =>
  id !== null && (row.id === id || row.children.some((child) => child.id === id)) ? id : null

/** A row of the open list or of a day of the calendar, one of its `Rows`. */
export const ListRow = memo(function ListRow({ waits = false, ...props }: ListRowProps) {
  return (
    <Fold id={props.row.id}>
      {waits ? <div className="task-row" aria-hidden /> : <DrawnRow {...props} />}
    </Fold>
  )
})

/**
 * What a row shows. It follows its own task alone: another one that changes, or is selected, does not draw
 * it anew.
 */
const DrawnRow = observer(function DrawnRow({
  space,
  shown,
  row,
  list,
  filter,
  today,
  trigger,
  openTask,
}: Omit<ListRowProps, 'waits'>) {
  const { tasks, place } = space.stores
  // The same item until its task changes, so another choice draws only the title it is about.
  const item = useComputed(
    () => (tasks.occurrence(row.id) ? tasks.itemOf(row) : null),
    [tasks, row],
  )
  // Each row asks whether it is about itself, and is drawn only with another answer.
  const marked = useComputed(() => within(row, space.rows.marked), [space, row])
  const back = useComputed(() => within(row, shown.focused), [shown, row])
  const isExpanded = useComputed(
    () => item !== null && (place.view?.expanded.includes(item.taskId) ?? false),
    [place, item],
  )
  const leavesSkipped = useComputed(
    () => item !== null && isOfWeek(item) && space.rows.leavesSkipped(item),
    [space, item],
  )
  if (!item) return null
  return (
    <TaskWithSubtasks
      item={item}
      today={today}
      project={rowProject(list, item)}
      completedAt={rowCompletedAt(list, filter, item)}
      isExpanded={isExpanded}
      leavesSkipped={leavesSkipped}
      space={space}
      openTask={openTask}
      stateOf={({ id }) => ({ titleRef: id === back ? trigger : null, selected: id === marked })}
    />
  )
})

type TaskWithSubtasksProps = {
  item: TaskListItem
  /** The day its days read relative to. */
  today: string
  /** The project the row names; null where its place already does. */
  project: TaskProject | null
  /** The moment of the mark, where it orders the list. */
  completedAt: string | null
  /** Whether the user has its subtasks shown. */
  isExpanded: boolean
  /** Whether the place shows the week no more once it is skipped. */
  leavesSkipped: boolean
  space: RowsSpace
  openTask: OpenTask
  /** What the row of the task, or of a subtask, shows of its place. */
  stateOf: (item: TaskListItem) => Pick<RowState, 'titleRef' | 'selected'>
}

/**
 * A task as every place lists it: its row with its commands, and its subtasks under it when open.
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
    <>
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
    </>
  )
})

/** What a row shows of its place beside its task. */
type RowState = {
  item: TaskListItem
  titleRef: Ref<HTMLButtonElement>
  selected: boolean
  /** Whether its mark is being changed here. */
  marking: boolean
  space: RowsSpace
  /** Opens its details as they are opened now. */
  openTask: OpenTask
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
      onCompletedChange={(completed) => void space.rows.setCompleted(item.id, completed)}
      skip={
        isOfWeek(item)
          ? {
              on: item.skipped,
              set: (skipped) =>
                void (skipped ? space.rows.skip(item) : space.rows.setSkipped(item.id, false)),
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
                if (await space.rows.restore(item)) space.focusList()
              },
            }
      }
      delivery={item.delivery}
      details={{ ref: titleRef, selected, open: () => openTask.current(item) }}
      tools={space.tools}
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
      onCompletedChange={(completed) => void space.rows.setCompleted(item.id, completed)}
      details={{ ref: titleRef, selected, open: () => openTask.current(item) }}
    />
  )
})
