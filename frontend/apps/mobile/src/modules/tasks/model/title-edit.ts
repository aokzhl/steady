import { normalTitle, titleProblem } from '@steady/task-sync/task-title'
import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

type Edit = {
  text: string
  /** Why the text could not be kept; null until it was tried. */
  problem: string | null
  /** The revision of the title the user began to type over. */
  basedOn: number | undefined
  /** The title a kept text replaced: the text shows until the live title moves on from it. */
  replaced: string | null
}

export const titleWriteFailed = 'Не удалось сохранить название. Повторите попытку.'
/** Another try does not help until the task is restored. */
export const titleTaskDeleted = 'Задача удалена на другом устройстве.'

/**
 * The title of a task being edited over its live `title` of the revision `revision`; a `deleted`
 * task takes none. `save` keeps
 * the typed text and tells why it could not, null if nothing is left to keep; the text stays until
 * it is kept or discarded. The app leaving the foreground saves too: the system may unload it there.
 */
export function useTitleEdit(
  title: string,
  revision: number | undefined,
  deleted: boolean,
  rename: (title: string, basedOn: number | undefined) => Promise<boolean>,
) {
  const [edit, setEdit] = useState<Edit | null>(null)
  /** The last edit, also for a `save` or a dialog that began before the user typed it. */
  const latest = useRef<Edit | null>(null)
  /** «Готово» also leaves the field, so the same text is saved twice at once. */
  const writing = useRef<{ title: string; done: Promise<boolean> } | null>(null)
  /** Whether the task is deleted by the time a write ends. */
  const deletedNow = useRef(deleted)
  useEffect(() => {
    deletedNow.current = deleted
  }, [deleted])
  if (edit && edit.replaced !== null && edit.replaced !== title) setEdit(null)

  function show(next: Edit | null) {
    latest.current = next
    setEdit(next)
  }
  const isUnsaved = (shown: Edit | null) => shown !== null && shown.replaced === null

  async function save(): Promise<string | null> {
    const typed = latest.current
    if (typed === null || typed.replaced !== null) return null
    const { text, basedOn } = typed
    const next = normalTitle(text)
    /** What became of the text, unless the user typed on meanwhile. */
    const settle = (settled: Edit | null) => {
      if (latest.current?.text === text) show(settled)
    }
    // Over a title still being written the previous one has to be written again.
    if (next === title && writing.current === null) {
      settle(null)
      return null
    }
    const invalid = titleProblem(text)
    if (invalid !== null) {
      settle({ text, problem: invalid, basedOn, replaced: null })
      return invalid
    }
    if (writing.current?.title !== next)
      writing.current = { title: next, done: rename(next, basedOn) }
    const write = writing.current
    const written = await write.done
    if (writing.current === write) writing.current = null
    if (!written && deletedNow.current) {
      // No problem of the text: once the task is restored it can be kept.
      settle({ text, problem: null, basedOn, replaced: null })
      return titleTaskDeleted
    }
    const problem = written ? null : titleWriteFailed
    settle({ text: problem ? text : next, problem, basedOn, replaced: problem ? null : title })
    return problem
  }

  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void save()
    })
    return () => app.remove()
  })

  return {
    text: edit?.text ?? title,
    problem: edit?.problem ?? null,
    /** Whether the user typed what is not kept yet. */
    unsaved: isUnsaved(edit),
    /** The same at the moment of the call: the user may type on while `save` writes. */
    isUnsavedNow: () => isUnsaved(latest.current),
    type: (text: string) =>
      show({ text, problem: null, basedOn: edit ? edit.basedOn : revision, replaced: null }),
    save,
    discard: () => show(null),
  }
}
