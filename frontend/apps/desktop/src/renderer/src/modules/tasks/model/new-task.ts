import { useMutation } from '@tanstack/react-query'
import { useState, useSyncExternalStore } from 'react'
import { useForm } from 'react-hook-form'
import { createDraftKeeper } from '@steady/task-sync/draft-keeper'
import { newDraft, sameDraft } from '@steady/task-sync/task-draft'
import {
  createTaskFromDraft,
  deleteDraft,
  readDraft,
  saveDraft,
  type TaskDraft,
  type TaskList,
} from '@/shared/api'
import { useUnsavedInput } from './unsaved-input'

/**
 * The form «Новая задача» of the space of `scope`. Its input is the only draft of the space:
 * every change is saved, and closing the form keeps it. A form nobody touched has the day of
 * `list` and keeps no draft (spec #3, decision 1).
 */
export function useNewTask(scope: string, list: TaskList, today: string) {
  const [keeper] = useState(() =>
    createDraftKeeper({
      read: () => readDraft(scope),
      save: (draft) => saveDraft(scope, draft),
      remove: () => deleteDraft(scope),
      create: () => createTaskFromDraft(scope),
    }),
  )
  const { unsaved, failed } = useSyncExternalStore(keeper.subscribe, keeper.state)
  // Also while the form is closed: its last input may still be here only.
  useUnsavedInput(unsaved, keeper.save)
  /** The untouched form of the place it was opened in. */
  const [blank, setBlank] = useState(() => newDraft(list, today))
  const form = useForm<TaskDraft>({ defaultValues: blank })
  const [shown, setShown] = useState(false)
  /** Counts the requests to type the title: each opening, and ⌘N in the open form. */
  const [focusRequest, setFocusRequest] = useState(0)

  function start(draft: TaskDraft | null) {
    const untouched = newDraft(list, today)
    setBlank(untouched)
    form.reset(draft ?? untouched)
    setFocusRequest((request) => request + 1)
  }

  const opening = useMutation({
    mutationFn: keeper.read,
    onSuccess: start,
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const create = useMutation({
    mutationFn: keeper.create,
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })

  return {
    form,
    blank,
    /** Whether the form takes the place of the details. */
    shown,
    /** Whether the stored draft could not be read, so there is no form to fill in. */
    unreadable: opening.isError,
    ready: opening.isSuccess,
    /** Whether the last input could not be saved. */
    failed,
    focusRequest,
    create,
    /** Opens the form with the draft, or moves the focus to its title. */
    open() {
      if (shown && opening.isSuccess) return setFocusRequest((request) => request + 1)
      setShown(true)
      create.reset()
      opening.mutate()
    },
    /** Closes the form; its input stays the draft. */
    close() {
      setShown(false)
    },
    /** Saves the form after a change of one of its fields. */
    changed() {
      const draft = form.getValues()
      keeper.change(sameDraft(draft, blank) ? null : draft)
    },
    retry: keeper.save,
    /** Clears the form and the draft. */
    discard() {
      create.reset()
      start(null)
      keeper.change(null)
    },
  }
}
