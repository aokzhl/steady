import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import type { OpenedTask } from '@steady/stores'
import { isArchived, isDeleted } from '@steady/task-sync/task-list'
import type { TaskListItem } from '@/shared/api'
import { isMoving } from '@/shared/lib/motion'
import { hasOpenLayer, useCommandKey } from '@/shared/lib/shortcut'
import type { OpenSpace } from '../model/open-space'
import { AppNotice } from './app-notice'
import { useDetailsFocus } from './details-focus'
import { DetailsPlace } from './details-place'
import { NewTaskForm } from './new-task-form'
import { ReadingDetails, TaskDetails } from './task-details'
import { useTasks } from './tasks-provider'

/** How long after a deletion another press of its button counts as the same one, in ms. */
const repeatedPress = 500

/** Whether the details stand beside the list; a narrower window shows them in place of it. */
const isWide = () => matchMedia('(width >= 1080px)').matches

export type TaskDesk = ReturnType<typeof useTaskDesk>

/**
 * What every place with tasks shares, the open list and the calendar: the details or the new task
 * beside its `items`, the notice with «Отменить» and where the focus goes back to. `DeskInspector`
 * shows the first two. `formBack` is what takes the focus once the form is closed, if the row of the
 * selected task does not. Without `childRows` the place shows no subtasks under their tasks. Call it in an
 * observer.
 */
export function useTaskDesk(
  space: OpenSpace,
  items: readonly TaskListItem[] | null,
  formBack: () => HTMLElement | null,
  { childRows = true }: { childRows?: boolean } = {},
) {
  const { sidebarHidden, visit } = useTasks()
  const { select, showDetails, newTask, focusList } = space
  const { selected, selectedId } = space.selection
  const { markedRow } = space
  const details = useDetailsFocus(selectedId, visit, focusList)
  const formClosed = useRef(false)
  useCommandKey('n', () => space.openForm())
  // A task found by the search opens once its list shows it.
  const { found, foundOpened } = space
  const revealed = useRef(true)
  const { open: openDetails } = details
  useEffect(() => {
    if (found === null || found !== selectedId) return
    openDetails(found)
    showDetails(true)
    foundOpened()
    revealed.current = false
  })
  // Its row may be far down the list, which may also come later than the details.
  const { trigger } = details
  const { hasMore } = space.stores.tasks
  useLayoutEffect(() => {
    if (revealed.current) return
    if (trigger.current) trigger.current.scrollIntoView({ block: 'nearest' })
    // An old done task is further than the list was read: the list must not jump once it comes to it.
    else if (items === null || !hasMore) return
    revealed.current = true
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
  const { isShown: isCreating } = newTask
  useLayoutEffect(() => {
    if (isCreating || !formClosed.current) return
    formClosed.current = false
    const back = trigger.current ?? formBack()
    back?.focus()
  }, [isCreating, trigger, formBack])
  /** Opens the details of a task or of a subtask, which then shows under its task. */
  const openTask = (task: OpenedTask | TaskListItem, keep = false) =>
    space.afterTitle(() => {
      newTask.close()
      select(task, keep)
      showDetails(true)
      details.open(task.id)
    })
  /** The task of the selected subtask: from the list if that has it. */
  const parent =
    space.parentRowIn(items) ?? (selected && space.stores.tasks.openedParent(selected.occurrence))
  const focusRow = space.focusRowIn(items, childRows)
  /** `openTask` as it is now, for the rows that are not drawn again with every change. */
  const latest = useRef(openTask)
  useLayoutEffect(() => {
    latest.current = openTask
  })
  return {
    space,
    latest,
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
      selected: item.id === markedRow,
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
export const DeskInspector = observer(function DeskInspector({
  desk,
  today,
  docked = null,
}: DeskInspectorProps) {
  const { space, details, notice, parent, openTask, closeForm } = desk
  const { select, newTask, commands, focusList } = space
  const { selected } = space.selection
  /** The task whose button took the place of the one of its subtask just deleted, and when. */
  const uncovered = useRef<{ id: string; at: number } | null>(null)
  const { detailsHidden } = useTasks()
  const keep = docked === null
  const hidden = docked !== null && detailsHidden
  const shown = selected !== null && !hidden && (docked || details.inDetails)
  const wanted = newTask.isShown || Boolean(shown)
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
        selected && !isDeleted(selected.occurrence) && !isArchived(selected.occurrence.task)
          ? selected.taskId
          : null
      if (task !== null && isWide() && !(await space.notes.save([task])))
        return document.querySelector<HTMLElement>('[data-inspector] .tiptap')?.focus()
      if (isInside) details.leave()
      else details.close()
      if (docked && isWide()) space.showDetails(false)
    })
  }
  // Escape in the list closes them too, but for a field, which has a use of its own for it.
  const latest = useRef({ leave, closes: false })
  useEffect(() => {
    latest.current = { leave, closes: Boolean(docked && shown) && !newTask.isShown }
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
  const openHere = useRef((task: OpenedTask | TaskListItem) => openTask(task, keep))
  useLayoutEffect(() => {
    openHere.current = (task) => openTask(task, keep)
  })
  /** Goes on from a task that is gone, to the one it was a subtask of. */
  function leaveGone() {
    // Under a filter that kept the subtask alone the list loses the task too.
    if (parent) select(parent, true)
    details.close()
    focusList()
  }
  function remove(task: OpenedTask) {
    // A second press of the same button is not for the task that has come under it.
    const last = uncovered.current
    if (last?.id === task.id && performance.now() - last.at < repeatedPress) return
    space.afterTitle(async () => {
      if (!(await commands.remove.run(task))) return
      if (parent) uncovered.current = { id: parent.id, at: performance.now() }
      leaveGone()
    })
  }
  return (
    <>
      {details.inDetails && notice}
      <DetailsPlace
        content={newTask.isShown ? 'new' : shown ? selected.id : waits ? 'reading' : null}
      >
        {newTask.isShown ? (
          <NewTaskForm
            space={space}
            today={today}
            open={space.isFormHere}
            onClose={closeForm}
            onCreated={(created) => {
              // Closed details stay closed: the focus goes to the list.
              const stays = hidden && isWide()
              if (stays) closeForm()
              else newTask.close()
              created.show()
              if (stays) return
              space.showDetails(true)
              details.open(created.task.id)
            }}
          />
        ) : shown ? (
          <TaskDetails
            key={selected.id}
            space={space}
            task={selected}
            today={today}
            open={details.inDetails}
            focusRequest={details.focusRequest}
            takeFocus={details.takeFocus}
            openTask={openHere}
            openParent={parent && (() => openTask(parent, keep))}
            onRemove={() => remove(selected)}
            onDiscard={async () => {
              if (!(await commands.discard.run(selected))) return false
              leaveGone()
              return true
            }}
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
})
