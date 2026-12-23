import type { DraftChild, ListContext, TaskDraft, TaskOccurrence } from '@steady/task-sync'
import { createDraftKeeper } from '@steady/task-sync/draft-keeper'
import { isEmptyDraft, newDraft, withTypedChild } from '@steady/task-sync/task-draft'
import { titleProblem } from '@steady/task-sync/task-title'
import { useMutation } from '@tanstack/react-query'
import { randomUUID } from 'expo-crypto'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { command, tasksFor } from '@/modules/task-space'

/** What to correct in a title typed for the next subtask; an empty one is none. */
const typedProblem = (text: string) => (text.trim() === '' ? null : titleProblem(text))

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
  /** Whether the title typed for the next subtask was to be added. */
  const [childTried, setChildTried] = useState(false)
  /** The same for a change that began before the last one, as a label that was being created. */
  const latest = useRef<TaskDraft | null>(null)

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

  function open(draft: TaskDraft) {
    latest.current = draft
    setForm(draft)
  }
  function show(draft: TaskDraft) {
    open(draft)
    keeper.change(draft)
  }

  const opening = useMutation({
    mutationFn: async (_typed: Pick<TaskDraft, 'title' | 'labels'>) => keeper.read(),
    onSuccess(stored, typed) {
      // The stored draft stays as it is, whatever was typed before.
      if (stored) open(stored)
      else show({ ...newDraft(list, today), ...typed })
    },
    ...command,
  })
  const create = useMutation({
    mutationFn: keeper.create,
    onSuccess(task) {
      // What still comes for the form, as a label that was being created, begins no other draft.
      latest.current = null
      onCreated(task)
    },
    ...command,
  })
  function change(change: Partial<TaskDraft>) {
    if (latest.current) show({ ...latest.current, ...change })
  }

  const labelled = (labels: readonly string[], label: string, given: boolean) => {
    const others = labels.filter((other) => other !== label)
    return given ? [...others, label] : others
  }
  function changeChild(id: string, change: (child: DraftChild) => Partial<DraftChild>) {
    const children = latest.current?.children
    if (!children?.some((child) => child.id === id)) return
    show({
      ...latest.current!,
      children: children.map((child) => (child.id === id ? { ...child, ...change(child) } : child)),
    })
  }

  return {
    /** Whether the space has a draft to continue; null until it is known. */
    hasDraft,
    /** Opens the form with the stored draft, which it answers with, or, without one, with the input. */
    open: opening.mutate,
    /** The stored draft could not be read, so the form stays closed. */
    unreadable: opening.isError,
    /** The input; null while the form is closed. */
    draft: form,
    /** Whether the form holds nothing but a day and a project, so there is no draft to delete. */
    empty: form !== null && isEmptyDraft(form),
    change,
    /** Gives the task a label by its id, or takes it away. */
    setLabel(label: string, assigned: boolean) {
      if (latest.current) change({ labels: labelled(latest.current.labels, label, assigned) })
    },
    /** What to correct in the title of the next subtask, once it was to be added. */
    childProblem: childTried && form !== null ? typedProblem(form.newChild) : null,
    typeChild(newChild: string) {
      setChildTried(false)
      change({ newChild })
    },
    /** Makes the typed title a subtask of the draft; false if it is to be corrected first. */
    addChild() {
      const draft = latest.current
      if (draft === null || draft.newChild.trim() === '') return true
      const next = withTypedChild(draft, randomUUID())
      setChildTried(next === draft)
      if (next !== draft) show(next)
      return next !== draft
    },
    changeChild: (id: string, change: Partial<DraftChild>) => changeChild(id, () => change),
    setChildLabel: (id: string, label: string, given: boolean) =>
      changeChild(id, ({ labels }) => ({ labels: labelled(labels, label, given) })),
    removeChild(id: string) {
      if (latest.current)
        change({ children: latest.current.children.filter((child) => child.id !== id) })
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
