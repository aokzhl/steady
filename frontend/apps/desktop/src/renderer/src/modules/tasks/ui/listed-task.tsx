import { memo, type Ref, type RefObject } from 'react'
import { observer } from 'mobx-react-lite'
import { isOfWeek } from '@steady/task-sync/series'
import { childrenShown, pathLabel, restoreProblem } from '@steady/task-sync/subtask'
import { inList, isArchived, rowCompletedAt, rowProject } from '@steady/task-sync/task-list'
import { useSpace } from '@/modules/space'
import type { ListContext, ListedRecord, ListFilter, TaskListItem, TaskProject } from '@/shared/api'
import { Fold, Rows } from '@/shared/ui/motion'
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
export const ListedTask = ({ item, desk, today, project }: ListedTaskProps) => {
  const { expanded } = useTasks()
  const { space, detailsOf, work } = desk
  return (
    <TaskWithSubtasks
      item={item}
      today={today}
      project={project}
      completedAt={null}
      isExpanded={expanded.includes(item.taskId)}
      leavesSkipped={isOfWeek(item) && space.leavesSkipped(item)}
      work={work}
      stateOf={(shown) => {
        const { ref, selected } = detailsOf(shown)
        return { titleRef: ref, selected, marking: space.isMarking(shown.id) }
      }}
    />
  )
}

type ListRowProps = {
  row: ListedRecord
  list: ListContext
  filter: ListFilter
  /** The day the row was read for. */
  today: string
  isExpanded: boolean
  /** The selected occurrence, if it is this one or a subtask under it, with its details beside it. */
  selected: string | null
  /** The same for the one that takes the focus back from the details with `trigger`. */
  focused: string | null
  trigger: Ref<HTMLButtonElement>
  work: TaskDesk['work']
}

/** A row of the open list. It follows its own task alone: another one that changes does not draw it anew. */
export const ListRow = observer(function ListRow({
  row,
  list,
  filter,
  today,
  isExpanded,
  selected,
  focused,
  trigger,
  work,
}: ListRowProps) {
  const { tasks } = useSpace()
  if (!tasks.occurrence(row.id)) return null
  const item = tasks.itemOf(row)
  return (
    <TaskWithSubtasks
      item={item}
      today={today}
      project={rowProject(list, item)}
      completedAt={rowCompletedAt(list, filter, item)}
      isExpanded={isExpanded}
      leavesSkipped={isOfWeek(item) && !inList(list, today, { ...item, skipped: true }, filter)}
      work={work}
      stateOf={({ id }) => ({
        titleRef: id === focused ? trigger : null,
        selected: id === selected,
        marking: tasks.occurrence(id)?.isMarking ?? false,
      })}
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
  work: TaskDesk['work']
  /** What the row of the task, or of a subtask, shows of its place. */
  stateOf: (item: TaskListItem) => Pick<RowState, 'titleRef' | 'selected' | 'marking'>
}

/**
 * A task as every place lists it, one of its `Rows`: its row with its commands, and its subtasks under it
 * when open.
 */
const TaskWithSubtasks = ({
  item,
  today,
  project,
  completedAt,
  isExpanded,
  leavesSkipped,
  work,
  stateOf,
}: TaskWithSubtasksProps) => {
  const subtasks = childrenShown(item, isExpanded ? [item.taskId] : [])
  return (
    <Fold id={item.id}>
      <ListedRow
        item={item}
        today={today}
        project={project}
        completedAt={completedAt}
        open={subtasks?.open ?? null}
        fixed={subtasks?.fixed ?? false}
        leavesSkipped={leavesSkipped}
        work={work}
        {...stateOf(item)}
      />
      {subtasks && (
        <Rows of={item.id}>
          {subtasks.open && (
            <Fold id="subtasks">
              <div role="group" aria-label={'Подзадачи: ' + item.title}>
                <Rows of={item.id}>
                  {item.children.map((child) => (
                    <Fold key={child.id} id={child.id}>
                      <ListedSubtask item={child} work={work} {...stateOf(child)} />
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
}

/** What a row shows of its place beside its task; `work` has the commands as they are now. */
type RowState = {
  item: TaskListItem
  titleRef: Ref<HTMLButtonElement>
  selected: boolean
  marking: boolean
  work: RefObject<TaskDesk['work']['current']>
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
  work,
}: ListedRowProps) {
  const space = () => work.current.space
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
          : { open, fixed, onToggle: () => work.current.expand(item.taskId, !open) }
      }
      contextOnly={item.contextOnly}
      priority={item.priority}
      project={project}
      labels={item.labels}
      readOnly={isArchived(item)}
      completed={item.completed}
      marking={marking}
      onCompletedChange={(completed) => void space().setCompleted(item.id, completed)}
      skip={
        isOfWeek(item)
          ? {
              on: item.skipped,
              set: (skipped) =>
                void (skipped ? space().skipFromRow(item) : space().setSkipped(item.id, false)),
              onLeave: leavesSkipped ? () => space().focusList() : null,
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
                if (await space().restore.run(item)) space().focusList()
              },
            }
      }
      delivery={item.delivery}
      details={{ ref: titleRef, selected, open: () => work.current.openTask(item) }}
    />
  )
})

const ListedSubtask = memo(function ListedSubtask({
  item,
  titleRef,
  selected,
  marking,
  work,
}: RowState) {
  return (
    <SubtaskRow
      data-task-id={item.id}
      subtask={item}
      readOnly={isArchived(item)}
      marking={marking}
      onCompletedChange={(completed) => void work.current.space.setCompleted(item.id, completed)}
      details={{ ref: titleRef, selected, open: () => work.current.openTask(item) }}
    />
  )
})
