import type { ListContext, TaskDraft, TaskOccurrence } from '@steady/task-sync'
import { createDraftKeeper } from '@steady/task-sync/draft-keeper'
import { isEmptyDraft, newDraft } from '@steady/task-sync/task-draft'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { tasksFor } from '../service/task-spaces'
import { command } from './space-access'

/**
 * The full form «Новая задача» over the only draft of the space of `owner`: every change is
 * saved, and an empty form keeps no draft (spec #3, decision 1). It is closed until `open`.
 */
export function useNewTaskForm(
  owner: string,
  list: ListContext,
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
  /** The input of the open form. */
  const [form, setForm] = useState<TaskDraft | null>(null)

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

  function show(draft: TaskDraft) {
    setForm(draft)
    keeper.change(draft)
  }

  const opening = useMutation({
    mutationFn: async (_title: string) => keeper.read(),
    onSuccess(stored, title) {
      // The stored draft stays as it is, whatever was typed before.
      if (stored) setForm(stored)
      else show({ ...newDraft(list, today), title })
    },
    ...command,
  })
  const create = useMutation({ mutationFn: keeper.create, onSuccess: onCreated, ...command })

  return {
    /** Whether the space has a draft to continue; null until it is known. */
    hasDraft,
    /** Opens the form with the stored draft, which it answers with, or, without one, with `title`. */
    open: opening.mutate,
    /** The stored draft could not be read, so the form stays closed. */
    unreadable: opening.isError,
    /** The input; null while the form is closed. */
    draft: form,
    /** Whether the form holds nothing but a day and a project, so there is no draft to delete. */
    empty: form !== null && isEmptyDraft(form),
    change(change: Partial<TaskDraft>) {
      if (form) show({ ...form, ...change })
    },
    /** The last input could not be saved; `save` tries again and tells whether the file holds it. */
    failed,
    save: keeper.save,
    /** Deletes the draft and starts the form anew. */
    discard() {
      create.reset()
      show(newDraft(list, today))
    },
    create,
  }
}
