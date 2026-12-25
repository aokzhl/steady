import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { childrenShown } from '@steady/task-sync/subtask'
import { isSessionAt, sessionSkipProblem } from '@steady/task-sync/time-session'
import { isArchived, isDeleted } from '@steady/task-sync/task-list'
import type { TaskListItem } from '@/shared/api'
import { FocusHistory, TaskPlanSection } from '@/modules/focus'
import { isMoving } from '@/shared/lib/motion'
import { hasOpenLayer, useCommandKey } from '@/shared/lib/shortcut'
import { parentOf } from '../model/selection'
import type { TaskCommand } from '../model/task-commands'
import { AppNotice } from './app-notice'
import { useDetailsFocus } from './details-focus'
import { NewTaskForm } from './new-task-form'
import { skipNotSaved } from './subtasks'
import { DetailsPlace } from './details-place'
import { notDeleted, notRestored, ReadingDetails, TaskDetails } from './task-details'
import { useTasks } from './tasks-provider'

type Space = NonNullable<ReturnType<typeof useTasks>['space']>

/** How long after a deletion another press of its button counts as the same one, in ms. */
const repeatedPress = 500

/** Whether the details stand beside the list; a narrower window shows them in place of it. */
const isWide = () => matchMedia('(width >= 1080px)').matches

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
  const { sidebarHidden, detailsHidden, module, visit, expanded, expand } = useTasks()
  const { selected, select, showDetails, newTask, focusList } = space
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
    showDetails(true)
    foundOpened()
    revealed.current = false
  })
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
      showDetails(true)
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
  /** What the rows do, as it is now, for the ones that are not drawn again with every change. */
  const work = useRef({ space, openTask, expand })
  useLayoutEffect(() => {
    work.current = { space, openTask, expand }
  })
  return {
    space,
    work,
    details,
    notice,
    /** The same for the rows of the open list, as what changes with none of them. */
    rows: {
      // With its details closed no row stands out.
      selected: selected && !(module === 'tasks' && detailsHidden) ? selected.id : null,
      ...{ focusRow: focusRow ?? null, trigger, expanded, work },
    },
    /** The task whose row or preview takes the focus back from the details, by its occurrence. */
    focusRow,
    /** The task of the selected subtask; null for any other. */
    parent,
    openTask,
    closeForm,
    /** What a row or a preview of `item` needs to open its details and to take the focus back. */
    detailsOf: (item: TaskListItem, keep = false) => ({
      ref: item.id === focusRow ? trigger : null,
      // With its details closed no row stands out.
      selected: item.id === selected?.id && !(module === 'tasks' && detailsHidden),
      open: () => openTask(item, keep),
    }),
  }
}

type DeskInspectorProps = {
  desk: TaskDesk
  /** The day the days of its tasks read relative to. */
  today: string
  /**
   * Whether it stands beside a list with its selected task until the user closes it; else it is there
   * only while the user works in it. `reading` while the tasks of the list are not known yet.
   */
  docked?: { reading: boolean } | null
}

/** The new task or the details of the selected one, beside the list or, below 1080 px, in place of it. */
export function DeskInspector({ desk, today, docked = null }: DeskInspectorProps) {
  const { space, details, notice, parent, openTask, closeForm } = desk
  const { selected, select, newTask, projects, labels, notSaved, focusList } = space
  /** Why a command failed for the task of the details; null if it did not. */
  const failureOf = ({ failed }: TaskCommand, notDone: string) =>
    failed !== null && failed.id === selected?.id ? (failed.refusal ?? notDone) : null
  /** The task whose button took the place of the one of its subtask just deleted, and when. */
  const uncovered = useRef<{ id: string; at: number } | null>(null)
  const { detailsHidden } = useTasks()
  const keep = docked === null
  const hidden = docked !== null && detailsHidden
  const shown =
    selected !== null && space.fields !== null && !hidden && (docked || details.inDetails)
  const wanted = newTask.shown || Boolean(shown)
  const reading = docked !== null && docked.reading && !hidden
  /** Whether it was there before the tasks of another list began to be read, or as the window opens. */
  const [stood, setStood] = useState(() => reading && !isMoving())
  if (!reading && stood !== wanted) setStood(wanted)
  const waits = !wanted && reading && stood
  /**
   * Closes the details: beside a list they stay closed until a task is opened. The focus goes back to the
   * row only from them. In a wide window a note that could not be saved keeps them open, as a title does,
   * but for a task that takes no changes, whose note nothing could save.
   */
  const leave = () => {
    const isInside = document.activeElement?.closest('[data-inspector], .app-notice') != null
    space.afterTitle(async () => {
      const task =
        selected && !isDeleted(selected) && !isArchived(selected) ? selected.taskId : null
      if (
        task !== null &&
        space.fields &&
        isWide() &&
        !(await space.fields.note.notes.save([task]))
      )
        return document.querySelector<HTMLElement>('[data-inspector] .tiptap')?.focus()
      if (isInside) details.leave()
      else details.close()
      if (docked && isWide()) space.showDetails(false)
    })
  }
  // Escape in the list closes them too, but for a field, which has a use of its own for it.
  const latest = useRef({ leave, closes: false })
  useEffect(() => {
    latest.current = { leave, closes: Boolean(docked && shown) && !newTask.shown }
  })
  useEffect(() => {
    const pressed = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const { target } = event
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('input:not([type=radio]), textarea'))
      if (typing || !latest.current.closes || !isWide() || hasOpenLayer()) return
      latest.current.leave()
    }
    window.addEventListener('keydown', pressed)
    return () => window.removeEventListener('keydown', pressed)
  }, [])
  return (
    <>
      {details.inDetails && notice}
      <DetailsPlace
        content={newTask.shown ? 'new' : shown ? selected.id : waits ? 'reading' : null}
      >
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
              // Closed details stay closed: the focus goes to the list.
              const stays = hidden && isWide()
              if (stays) closeForm()
              else newTask.close()
              space.created(task)
              if (stays) return
              space.showDetails(true)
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
            focusRequest={details.focusRequest}
            takeFocus={details.takeFocus}
            setCompleted={(completed) => void space.setCompleted(selected.id, completed)}
            setSkipped={(skipped) => void space.setSkipped(selected.id, skipped)}
            skipProblem={
              isSessionAt(space.focus.shown?.session ?? null, selected.id)
                ? sessionSkipProblem
                : null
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
            onLeave={leave}
          />
        ) : (
          <ReadingDetails onLeave={leave} />
        )}
      </DetailsPlace>
    </>
  )
}
