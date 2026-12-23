import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, useSyncExternalStore } from 'react'
import { useForm } from 'react-hook-form'
import { createDraftKeeper } from '@steady/task-sync/draft-keeper'
import { isEmptyDraft, newDraft } from '@steady/task-sync/task-draft'
import {
  createTaskFromDraft,
  deleteDraft,
  readDraft,
  saveDraft,
  type TaskDraft,
  type ListContext,
} from '@/shared/api'
import { useUnsavedInput } from '@/shared/lib/unsaved-input'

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
 * every change is saved, and closing the form keeps it. A new form has the day of `list`, or `day` of
 * the calendar, and an empty one keeps no draft (spec #3, decision 1).
 */
export function useNewTask(
  scope: string,
  list: ListContext,
  today: string,
  day: string | null = null,
) {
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
  const untouched = (chosen: string | null) => {
    const draft = newDraft(list, today)
    return { ...draft, day: chosen ?? day ?? draft.day }
  }
  const form = useForm<TaskDraft>({ defaultValues: untouched(null) })
  const [shown, setShown] = useState(false)
  /** Whether the form holds the input it was opened for. */
  const [ready, setReady] = useState(false)
  /** Counts the requests to type the title: each opening, and ⌘N in the open form. */
  const [focusRequest, setFocusRequest] = useState(0)

  /** The day the form was opened for, by «+» of it; null for the one of the place. */
  const [chosen, setChosen] = useState<string | null>(null)

  function start(draft: TaskDraft | null, chosen: string | null) {
    form.reset(draft ? { ...draft, day: chosen ?? draft.day } : untouched(chosen))
    if (draft && chosen !== null && chosen !== draft.day) keeper.change(form.getValues())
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
    /** Whether the form takes the place of the details. */
    shown,
    /** Whether the stored draft could not be read, so there is no form to fill in. */
    unreadable: stored.isError,
    ready,
    /** Whether the last input is not in the file yet. */
    unsaved,
    /** Whether it could not be saved. */
    failed,
    focusRequest,
    create,
    /**
     * Opens the form with the draft, which goes to the day `chosen` if it is given. An open one moves
     * the focus to its title, keeps the day it was opened for, and without one takes the day of the
     * current list and date if it is empty.
     */
    open(day: string | null = null) {
      const kept = shown ? chosen : null
      const next = day ?? kept
      setChosen(next)
      if (shown && ready) {
        const draft = form.getValues()
        if (isEmptyDraft(draft)) return start(null, next)
        if (day !== null) return start(draft, day)
        return setFocusRequest((request) => request + 1)
      }
      setShown(true)
      setReady(false)
      create.reset()
      // `stored` tells about a draft that could not be read.
      keeper.read().then(
        (draft) => start(draft, next),
        () => {},
      )
    },
    /** Closes the form; its input stays the draft. */
    close() {
      setShown(false)
    },
    /** Saves the form after a change of one of its fields. */
    changed() {
      keeper.change(form.getValues())
    },
    retry: keeper.save,
    /** Clears the form and the draft. */
    discard() {
      create.reset()
      start(null, chosen)
      keeper.change(null)
    },
  }
}
