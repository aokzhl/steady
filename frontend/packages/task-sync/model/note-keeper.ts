import { normalNote, noteProblem } from './task-note.ts'

export type NoteState = {
  /** The text the editor shows; it changes from outside only while nothing typed is unsaved. */
  note: string
  /**
   * `saving` from the first typed character to the write, `failed` from a write that failed or a
   * note that cannot be kept to the next successful one.
   */
  status: 'saved' | 'saving' | 'failed'
  /** What to correct in the note before it can be saved; null after another failure. */
  problem: string | null
}

/** The pause of the user after which the note is written, in ms. */
const writeAfter = 600

/**
 * Saves the note of one task by itself while the user types: after a short pause, one write at a
 * time, always the last text. Text that could not be written stays here for a retry, also while
 * nothing shows the task. A note from another device is shown only while nothing typed is unsaved;
 * else the typed one goes to Focus on the revision the user began on and conflicts there. Pure: no
 * database, no platform. `@steady/task-sync/note-keeper` exports it for every client.
 */
export function createNoteKeeper({
  write,
  pause = writeAfter,
}: {
  /** `TaskSpace.setNote` of the task. */
  write: (note: string | null, basedOn: number | undefined) => Promise<void>
  pause?: number
}) {
  /** What the file holds; undefined until it is known. */
  let kept: string | null | undefined
  /** The revision of the note the user types on. */
  let basedOn: number | undefined
  /**
   * Notes the file held before the last write, since it last answered with the current one. A read
   * that began before the write may still bring them.
   */
  const earlier = new Set<string | null>()
  /** What arrived while something typed was unsaved. */
  let missed: { note: string | null; revision: number } | null = null
  let writing: Promise<boolean> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let state: NoteState = { note: '', status: 'saved', problem: null }
  const listeners = new Set<() => void>()

  const typed = () => normalNote(state.note)

  function update(change: Partial<NoteState>) {
    const next = { ...state, ...change }
    if (next.note === state.note && next.status === state.status && next.problem === state.problem)
      return
    state = next
    for (const listener of listeners) listener()
  }

  async function writeAll() {
    // Ends after `save` has kept it in `writing`, also with nothing to write.
    await Promise.resolve()
    try {
      while (kept !== undefined && typed() !== kept) {
        const next = typed()
        const problem = noteProblem(next)
        if (problem) {
          update({ status: 'failed', problem })
          return false
        }
        earlier.add(kept).add(next)
        await write(next, basedOn)
        // Given up meanwhile.
        if (kept === undefined) return true
        kept = next
        missed = null
      }
      update({ status: 'saved', problem: null })
      return true
    } catch {
      if (kept === undefined) return true
      update({ status: 'failed', problem: null })
      return false
    } finally {
      writing = null
    }
  }

  /** Writes the note now if the file does not hold it, as on leaving it; false if it could not. */
  function save() {
    clearTimeout(timer)
    writing ??= writeAll()
    return writing
  }

  function receive(note: string | null, revision: number) {
    if (kept !== undefined && (writing || typed() !== kept)) {
      missed = { note, revision }
      return
    }
    const same = normalNote(note) === typed()
    // A note from before the last write of this device that arrives after it, on the same revision.
    if (!same && kept !== undefined && earlier.has(note) && revision === basedOn) return
    earlier.clear()
    missed = null
    kept = note
    basedOn = revision
    // The same note stays as it was typed.
    if (!same) update({ note: note ?? '' })
  }

  return {
    /** Takes the note and its revision from `watchTask`, each time they arrive. */
    receive,
    /** Takes the text after each change of the editor. */
    change(note: string) {
      // Nothing was read to type on.
      if (kept === undefined) return
      clearTimeout(timer)
      const saved = normalNote(note) === kept && !writing
      // A failure stays told until a write succeeds.
      const status = saved ? 'saved' : state.status === 'failed' ? 'failed' : 'saving'
      update({ note, status, problem: saved ? null : state.problem })
      if (!saved) timer = setTimeout(() => void save(), pause)
      else if (missed) receive(missed.note, missed.revision)
    },
    save,
    /** Gives up what is not saved and writes nothing more, as when the task is gone. */
    discard() {
      clearTimeout(timer)
      kept = undefined
      update({ status: 'saved', problem: null })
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

export type NoteKeeper = ReturnType<typeof createNoteKeeper>
