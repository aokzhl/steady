import { isEmptyDraft, sameDraft, type TaskDraft } from './task-draft.ts'
import type { TaskOccurrence } from './task-schema.ts'

/** The draft of an open task space: its commands, called directly or over IPC. */
export type DraftFile = {
  read: () => Promise<TaskDraft | null>
  save: (draft: TaskDraft) => Promise<void>
  remove: () => Promise<void>
  create: () => Promise<TaskOccurrence>
}

export type DraftState = {
  /** Whether the file does not hold the last input yet. */
  unsaved: boolean
  /** Whether it could not be written; until a write succeeds. */
  failed: boolean
}

const same = (a: TaskDraft | null, b: TaskDraft | null) =>
  a === null || b === null ? a === b : sameDraft(a, b)

const orNone = (draft: TaskDraft | null) => (draft && isEmptyDraft(draft) ? null : draft)

/**
 * Keeps the input of «Новая задача» in the file as it changes: one write at a time, each with the
 * last input. Input that could not be written stays here for a retry, also while the form is
 * closed. A client keeps one keeper for each open space. Pure: no database, no platform.
 * `@steady/task-sync/draft-keeper` exports it for every client.
 */
export function createDraftKeeper(file: DraftFile) {
  /** What the file holds; undefined until it was read. */
  let kept: TaskDraft | null | undefined
  /** The last input; null for an empty form, which keeps no draft. */
  let input: TaskDraft | null = null
  let writing: Promise<boolean> | null = null
  let state: DraftState = { unsaved: false, failed: false }
  const listeners = new Set<() => void>()

  function update(failed: boolean) {
    const unsaved = kept !== undefined && !same(input, kept)
    if (unsaved === state.unsaved && failed === state.failed) return
    state = { unsaved, failed }
    for (const listener of listeners) listener()
  }

  async function write() {
    // Ends after `save` has kept it in `writing`, also with nothing to write.
    await Promise.resolve()
    try {
      while (kept !== undefined && !same(input, kept)) {
        const next = input
        await (next ? file.save(next) : file.remove())
        kept = next
      }
      update(false)
      return true
    } catch {
      update(true)
      return false
    } finally {
      writing = null
    }
  }

  /** Writes the last input if the file does not hold it; false if it could not. */
  function save() {
    writing ??= write()
    return writing
  }

  return {
    /** The draft to open the form with: the last input, or the stored one when read first. */
    async read() {
      if (kept === undefined) {
        const stored = await file.read()
        // A second opening may have read it meanwhile.
        if (kept === undefined) {
          kept = stored
          input = orNone(stored)
          // Earlier versions kept a form that had only a day.
          if (stored && !input) void save()
        }
      }
      return input
    },
    /** Takes the input after each change; an empty form deletes the draft, as null does. */
    change(draft: TaskDraft | null) {
      input = orNone(draft)
      update(state.failed)
      void save()
    },
    save,
    /** Creates the task of the last input once the file holds it; the draft is gone with it. */
    async create() {
      if (!(await save())) throw new Error('Черновик не сохранён.')
      const task = await file.create()
      kept = null
      input = null
      update(false)
      return task
    },
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
