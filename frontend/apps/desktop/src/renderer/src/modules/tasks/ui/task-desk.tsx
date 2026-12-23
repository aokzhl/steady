import { useEffect, useLayoutEffect, useRef } from 'react'
import { childrenShown } from '@steady/task-sync/subtask'
import { isSessionAt, sessionSkipProblem } from '@steady/task-sync/time-session'
import type { TaskListItem } from '@/shared/api'
import { FocusHistory, TaskPlanSection } from '@/modules/focus'
import { useCommandKey } from '@/shared/lib/shortcut'
import { parentOf } from '../model/selection'
import type { TaskCommand } from '../model/task-commands'
import { AppNotice } from './app-notice'
import { useDetailsFocus } from './details-focus'
import { NewTaskForm } from './new-task-form'
import { skipNotSaved } from './subtasks'
import { NoDetails, notDeleted, notRestored, TaskDetails } from './task-details'
import { useTasks } from './tasks-provider'

type Space = NonNullable<ReturnType<typeof useTasks>['space']>

/** How long after a deletion another press of its button counts as the same one, in ms. */
const repeatedPress = 500

export type TaskDesk = ReturnType<typeof useTaskDesk>

/**
 * What every place with tasks shares, the open list and the calendar: the details or the new task
 * beside its `items`, the notice with «Отменить» and where the focus goes back to. `DeskInspector`
 * shows the first two. `formBack` is what takes the focus once the form is closed, if the row of the
 * selected task does not. Without `childRows` the place shows no subtasks under their tasks.
 */
export function useTaskDesk(
  space: Space,
  items: readonly TaskListItem[] | null,
  formBack: () => HTMLElement | null,
  { childRows = true }: { childRows?: boolean } = {},
) {
  const { sidebarHidden, visit, expanded } = useTasks()
  const { selected, select, newTask, focusList } = space
  const details = useDetailsFocus(selected?.id ?? null, visit, focusList)
  const formClosed = useRef(false)
  useCommandKey('n', () => space.openForm())
  // A task found by the search opens once its list shows it.
  const { found, foundOpened } = space
  const revealed = useRef(true)
  const { open: openDetails } = details
  const selectedId = selected?.id
  useEffect(() => {
    if (found === null || found !== selectedId) return
    openDetails(found)
    foundOpened()
    revealed.current = false
  }, [found, selectedId, openDetails, foundOpened])
  // Its row may be far down the list, which may also come later than the details.
  const { trigger } = details
  useLayoutEffect(() => {
    if (revealed.current || !trigger.current) return
    revealed.current = true
    trigger.current.scrollIntoView({ block: 'nearest' })
  })
  const { near, takes } = space.notice.notice ?? {}
  /** The undo takes the task of the details away, so there is nothing to go back to in them. */
  const detailsGo =
    takes !== undefined && (selected?.taskId === takes || selected?.parent?.taskId === takes)
  const notice = !(near === 'sidebar' && !sidebarHidden) && (
    <AppNotice
      notice={space.notice}
      // The details stay where they took the place of the list.
      focusBack={
        details.inDetails && selectedId && !detailsGo ? () => openDetails(selectedId) : focusList
      }
    />
  )
  function closeForm() {
    formClosed.current = true
    details.close()
    newTask.close()
  }
  // The form gives the focus back to the row of the task selected before it.
  useLayoutEffect(() => {
    if (newTask.shown || !formClosed.current) return
    formClosed.current = false
    const back = trigger.current ?? formBack()
    back?.focus()
  }, [newTask.shown, trigger, formBack])
  /** Opens the details of a task or of a subtask, which then shows under its task. */
  const openTask = (item: TaskListItem, keep = false) =>
    space.afterTitle(() => {
      newTask.close()
      select(item, keep)
      details.open(item.id)
    })
  /** The task of the selected subtask: from the list if that has it. */
  const parentId = selected?.parent?.id
  const parentRow = (parentId !== undefined && items?.find(({ id }) => id === parentId)) || null
  const parent = parentRow ?? (selected && parentOf(selected))
  // Without its own row a subtask has the one of its task to go back to.
  const hasRow =
    parentRow === null ||
    (childRows &&
      childrenShown(parentRow, expanded)?.open &&
      parentRow.children.some(({ id }) => id === selected?.id))
  const focusRow = hasRow ? selected?.id : parentRow.id
  return {
    space,
    details,
    notice,
    /** The task whose row or preview takes the focus back from the details, by its occurrence. */
    focusRow,
    /** The task of the selected subtask; null for any other. */
    parent,
    openTask,
    closeForm,
    /** What a row or a preview of `item` needs to open its details and to take the focus back. */
    detailsOf: (item: TaskListItem, keep = false) => ({
      ref: item.id === focusRow ? trigger : null,
      selected: item.id === selected?.id,
      open: () => openTask(item, keep),
    }),
  }
}

type DeskInspectorProps = {
  desk: TaskDesk
  /** The day the days of its tasks read relative to. */
  today: string
  /** Shows without a task as well, as beside a list; else it is there only while it is open. */
  docked?: { choose: boolean } | null
}

/** The new task or the details of the selected one, in place of the list below 1080 px. */
export function DeskInspector({ desk, today, docked = null }: DeskInspectorProps) {
  const { space, details, notice, parent, openTask, closeForm } = desk
  const { selected, select, newTask, projects, labels, notSaved, focusList } = space
  /** Why a command failed for the task of the details; null if it did not. */
  const failureOf = ({ failed }: TaskCommand, notDone: string) =>
    failed !== null && failed.id === selected?.id ? (failed.refusal ?? notDone) : null
  /** The task whose button took the place of the one of its subtask just deleted, and when. */
  const uncovered = useRef<{ id: string; at: number } | null>(null)
  const keep = docked === null
  const shown = selected && space.fields && (docked || details.inDetails)
  return (
    <>
      {details.inDetails && notice}
      {newTask.shown ? (
        <NewTaskForm
          newTask={newTask}
          space={space}
          projects={projects}
          labels={labels}
          today={today}
          open={space.formHere}
          onClose={closeForm}
          onCreated={(task) => {
            newTask.close()
            space.created(task)
            details.open(task.id)
          }}
        />
      ) : shown ? (
        <TaskDetails
          key={selected.id}
          task={selected}
          today={today}
          fields={space.fields!}
          projects={projects.offered}
          labels={labels}
          open={details.inDetails}
          closable={keep}
          focusRequest={details.focusRequest}
          takeFocus={details.takeFocus}
          setCompleted={(completed) => void space.setCompleted(selected.id, completed)}
          setSkipped={(skipped) => void space.setSkipped(selected.id, skipped)}
          skipProblem={
            isSessionAt(space.focus.shown?.session ?? null, selected.id) ? sessionSkipProblem : null
          }
          openSubtask={(subtask) => openTask(subtask, keep)}
          openParent={parent && (() => openTask(parent, keep))}
          markFailed={notSaved.completed?.id ?? null}
          skipFailure={
            notSaved.skipped?.id === selected.id ? skipNotSaved(notSaved.skipped.refusal) : null
          }
          remove={{
            run() {
              // A second press of the same button is not for the task that has come under it.
              const last = uncovered.current
              if (last?.id === selected.id && performance.now() - last.at < repeatedPress) return
              space.afterTitle(async () => {
                if (!(await space.remove.run(selected))) return
                if (parent) {
                  uncovered.current = { id: parent.id, at: performance.now() }
                  // Under a filter that kept the subtask alone the list loses the task too.
                  select(parent, true)
                }
                details.close()
                focusList()
              })
            },
            failure: failureOf(space.remove, notDeleted),
          }}
          discard={{
            async run() {
              if (!(await space.discard.run(selected))) return false
              if (parent) select(parent, true)
              details.close()
              focusList()
              return true
            },
            failure: failureOf(space.discard, notDeleted),
          }}
          restore={{
            run: () => void space.restore.run(selected),
            failure: failureOf(space.restore, notRestored),
          }}
          tools={
            <TaskPlanSection
              scope={space.scope}
              occurrence={selected.id}
              title={selected.title}
              opening={space.opening}
              onEdit={space.fields!.hold}
            />
          }
          history={
            <FocusHistory scope={space.scope} task={selected.taskId} opening={space.opening} />
          }
          onEnter={() => {
            details.enter()
            // The user's choice also while the stored place is not known, when the first task is
            // only shown.
            select(selected, keep)
          }}
          onExit={details.exit}
          onLeave={() => space.afterTitle(details.leave)}
        />
      ) : (
        docked && <NoDetails choose={docked.choose} />
      )}
    </>
  )
}
