import { normalTitle, titleProblem } from '@steady/task-sync/task-title'

const notSaved = 'Не удалось сохранить название. Повторите попытку.'

/**
 * Why a title is still only in its field: it is not valid, could not be written, or its task takes
 * no changes meanwhile (`blocked`), which another try does not help.
 */
export type TitleRefusal = { type: 'validate' | 'write' | 'blocked'; message: string }

type TitleInput = {
  /** The text of the field now. */
  typed: () => string
  /** Why the task takes no title now, as after it was deleted; null when it does. */
  blocked: () => string | null
  /** Writes a title; false if it could not. */
  write: (title: string) => Promise<boolean>
  /** The file holds what the field does, as `title`. */
  saved: (title: string) => void
  refused: (refusal: TitleRefusal) => void
}

/**
 * Saves the title of a field, one write at a time, and again if the user typed on during the
 * write. So whoever asked to save, as Enter or what leaves the task, hears true only once nothing
 * of the edit is left in the field alone.
 */
export function createTitleSaver() {
  let saving: Promise<boolean> | null = null
  async function save({ typed, blocked, write, saved, refused }: TitleInput) {
    for (;;) {
      const reason = blocked()
      if (reason !== null) {
        refused({ type: 'blocked', message: reason })
        return false
      }
      const title = typed()
      const problem = titleProblem(title)
      if (problem) {
        refused({ type: 'validate', message: problem })
        return false
      }
      if (!(await write(title))) {
        if (blocked() !== null) continue
        refused({ type: 'write', message: notSaved })
        return false
      }
      if (typed() === title) {
        saved(normalTitle(title))
        return true
      }
    }
  }
  return (field: TitleInput) =>
    (saving ??= save(field).finally(() => {
      saving = null
    }))
}
