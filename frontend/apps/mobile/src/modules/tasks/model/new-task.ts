import type { TaskDraft, TaskList, TaskOccurrence } from '@steady/task-sync'
import { createDraftKeeper } from '@steady/task-sync/draft-keeper'
import { newDraft, sameDraft } from '@steady/task-sync/task-draft'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { tasksFor } from '../service/task-spaces'
import { command } from './space-access'

/**
 * The full form «Новая задача» over the only draft of the space of `owner`: every change is
 * saved, and a form nobody touched keeps no draft (spec #3, decision 1). It is closed until `open`.
 */
export function useNewTaskForm(
  owner: string,
  list: TaskList,
  today: string,
  onCreated: (task: TaskOccurrence) => void,
) {
  const [keeper] = useState(() =>
    createDraftKeeper({
      read: async () => tasksFor(owner).readDraft(),
      save: async (draft) => tasksFor(owner).saveDraft(draft),
      remove: async () => tasksFor(owner).deleteDraft(),
      create: async () => tasksFor(owner).createTaskFromDraft(),
    }),
  )
  const { failed } = useSyncExternalStore(keeper.subscribe, keeper.state)
  const [hasDraft, setHasDraft] = useState<boolean | null>(null)
  /** The input of the open form over the untouched form it is compared with. */
  const [form, setForm] = useState<{ draft: TaskDraft; blank: TaskDraft } | null>(null)

  useEffect(() => {
    let active = true
    const tell = (stored: boolean) => {
      if (active) setHasDraft(stored)
    }
    // `open` reads a draft that could not be read again and tells about the failure.
    keeper.read().then(
      (draft) => tell(draft !== null),
      () => tell(false),
    )
    return () => {
      active = false
    }
  }, [keeper])

  function show(draft: TaskDraft, blank: TaskDraft) {
    setForm({ draft, blank })
    keeper.change(sameDraft(draft, blank) ? null : draft)
  }

  const opening = useMutation({
    mutationFn: async (_title: string) => keeper.read(),
    onSuccess(stored, title) {
      const blank = newDraft(list, today)
      // The stored draft stays as it is, whatever was typed before.
      if (stored) setForm({ draft: stored, blank })
      else show({ ...blank, title }, blank)
    },
    ...command,
  })
  const create = useMutation({ mutationFn: keeper.create, onSuccess: onCreated, ...command })

  return {
    /** Whether the space has a draft to continue; null until it is known. */
    hasDraft,
    /** Opens the form with the stored draft or, without one, with `title`. */
    open: opening.mutate,
    /** The stored draft could not be read, so the form stays closed. */
    unreadable: opening.isError,
    /** The input; null while the form is closed. */
    draft: form?.draft ?? null,
    /** Whether the form is as it opens in this list, so there is no draft to delete. */
    untouched: form !== null && sameDraft(form.draft, form.blank),
    change(change: Partial<TaskDraft>) {
      if (form) show({ ...form.draft, ...change }, form.blank)
    },
    /** The last input could not be saved; `save` tries again and tells whether the file holds it. */
    failed,
    save: keeper.save,
    /** Deletes the draft and starts the form anew. */
    discard() {
      const blank = newDraft(list, today)
      create.reset()
      show(blank, blank)
    },
    create,
  }
}
