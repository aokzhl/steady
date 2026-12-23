import { useEffect, useState } from 'react'
import { createNoteKeeper, type NoteKeeper } from '@steady/task-sync/note-keeper'
import { setTaskNote } from '@/shared/api'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/**
 * The notes the user works with, by the id of their task. A note stays here until it is saved, also
 * after its details closed: leaving a task never waits for a write or loses text. While one is not
 * saved, quitting and changing the account ask first.
 */
export function createNotes(
  write: (task: string, note: string | null, basedOn: number | undefined) => Promise<void>,
  hold = holdUnsavedInput,
) {
  type Kept = { keeper: NoteKeeper; shown: number; release: (() => void) | null; stop: () => void }
  const notes = new Map<string, Kept>()

  function forget(task: string) {
    const kept = notes.get(task)
    if (!kept) return
    notes.delete(task)
    kept.stop()
    kept.release?.()
    kept.keeper.discard()
  }

  function of(task: string): Kept {
    const known = notes.get(task)
    if (known) return known
    const keeper = createNoteKeeper({ write: (note, basedOn) => write(task, note, basedOn) })
    const kept: Kept = {
      keeper,
      shown: 0,
      release: null,
      stop: keeper.subscribe(() => {
        const unsaved = keeper.state().status !== 'saved'
        if (unsaved) kept.release ??= hold(keeper.save)
        else {
          kept.release?.()
          kept.release = null
        }
      }),
    }
    notes.set(task, kept)
    return kept
  }

  return {
    of: (task: string) => of(task).keeper,
    /** The details of the task show its note until the returned function is called. */
    show(task: string) {
      const kept = of(task)
      kept.shown += 1
      return () => {
        kept.shown -= 1
        void kept.keeper.save().then((saved) => {
          // Opened again, or typed in meanwhile, it stays.
          if (saved && kept.shown === 0 && notes.get(task) === kept) forget(task)
        })
      }
    },
    /** Saves what is typed in the notes of the tasks, as before a command on a whole task. */
    async save(tasks: readonly string[]) {
      const saved = await Promise.all(tasks.map((task) => notes.get(task)?.keeper.save() ?? true))
      return saved.every(Boolean)
    },
    /** Gives up the notes of the tasks, which are gone. */
    drop: (tasks: readonly string[]) => tasks.forEach(forget),
    /** Gives up all of them with their space. */
    end() {
      for (const task of notes.keys()) forget(task)
    },
  }
}

export type Notes = ReturnType<typeof createNotes>

/** The notes of the space of `scope`. */
export function useNotes(scope: string): Notes {
  const [notes] = useState(() =>
    createNotes((task, note, basedOn) => setTaskNote(scope, task, note, basedOn)),
  )
  useEffect(() => notes.end, [notes])
  return notes
}
