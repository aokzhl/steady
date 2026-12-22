import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
 * The draft as the file of the space of `scope` had it when the form first opened. From then on
 * the keeper of the form knows the last input, so nothing refetches it; a failed read is repeated
 * by the next opening.
 */
export function draftQuery(scope: string) {
  return queryOptions({
    queryKey: ['tasks', scope, 'draft'],
    queryFn: () => readDraft(scope),
    staleTime: 'static',
    gcTime: 0,
    retry: false,
    networkMode: 'always',
  })
}

/**
 * The form «Новая задача» of the space of `scope`. Its input is the only draft of the space:
 * every change is saved, and closing the form keeps it. A form nobody touched has the day of
 * `list` and keeps no draft (spec #3, decision 1).
 */
export function useNewTask(scope: string, list: TaskList, today: string) {
  const queryClient = useQueryClient()
  // Read by the first opening of the form, through the keeper.
  const stored = useQuery({ ...draftQuery(scope), enabled: false })
  const [keeper] = useState(() =>
    createDraftKeeper({
      read: () => queryClient.query(draftQuery(scope)),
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
  /** Whether the form holds the input it was opened for. */
  const [ready, setReady] = useState(false)
  /** Counts the requests to type the title: each opening, and ⌘N in the open form. */
  const [focusRequest, setFocusRequest] = useState(0)

  function start(draft: TaskDraft | null) {
    const untouched = newDraft(list, today)
    setBlank(untouched)
    form.reset(draft ?? untouched)
    setReady(true)
    setFocusRequest((request) => request + 1)
  }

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
    unreadable: stored.isError,
    ready,
    /** Whether the last input could not be saved. */
    failed,
    focusRequest,
    create,
    /**
     * Opens the form with the draft. An open one moves the focus to its title, and takes the day
     * of the current list and date if it is still untouched.
     */
    open() {
      if (shown && ready) {
        if (sameDraft(form.getValues(), blank)) return start(null)
        return setFocusRequest((request) => request + 1)
      }
      setShown(true)
      setReady(false)
      create.reset()
      // `stored` tells about a draft that could not be read.
      keeper.read().then(start, () => {})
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
