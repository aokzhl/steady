import { refusalOf } from './task-refusal.ts'
import { normalTitle, titleProblem } from './task-title.ts'

/** What «Добавить подзадачу» of a task holds. */
export type TypedSubtask = {
  text: string
  /** Why the title is still only in the field; null until it was tried. */
  problem: string | null
  /** While it is being added. */
  adding: boolean
}

const nothing: TypedSubtask = { text: '', problem: null, adding: false }
const notAdded = 'Не удалось добавить подзадачу. Повторите попытку.'

/**
 * The titles typed for new subtasks of the tasks of a space, apart from their fields: the details
 * may close or the task go to «Удалённые» on another device, and a title that could not be added
 * waits here. The client calls `add` on Enter and when the user leaves the field. The form of a new
 * task keeps its own in the draft. Pure: no database, no platform.
 * `@steady/task-sync/subtask-keeper` exports it for every client.
 */
export function createSubtaskKeeper({
  add,
  hold = () => () => {},
}: {
  /** `TaskSpace.addChild` of a task by its id. */
  add: (task: string, title: string) => Promise<unknown>
  /** Counts a title as input that is not saved, which `save` adds, until the returned function is called. */
  hold?: (save: () => Promise<boolean>) => () => void
}) {
  type Kept = {
    state: TypedSubtask
    release: (() => void) | null
    running: Promise<boolean> | null
    /** The text being added, and whether the user asked for what they typed on meanwhile. */
    writing: string | null
    again: boolean
  }
  const typed = new Map<string, Kept>()
  const listeners = new Set<() => void>()

  function set(task: string, change: Partial<TypedSubtask>) {
    const kept = typed.get(task) ?? {
      state: nothing,
      release: null,
      running: null,
      writing: null,
      again: false,
    }
    kept.state = { ...kept.state, ...change }
    if (kept.state.text.trim() !== '') kept.release ??= hold(() => save(task))
    else {
      kept.release?.()
      kept.release = null
    }
    typed.set(task, kept)
    for (const listener of listeners) listener()
    return kept
  }

  async function write(task: string) {
    for (;;) {
      const kept = typed.get(task)
      if (!kept || kept.state.text.trim() === '') {
        if (kept && kept.state !== nothing) set(task, nothing)
        return true
      }
      const { text } = kept.state
      const problem = titleProblem(text)
      if (problem !== null) {
        set(task, { problem })
        return false
      }
      kept.writing = text
      kept.again = false
      set(task, { problem: null, adding: true })
      let failure: string | null = null
      try {
        await add(task, normalTitle(text))
      } catch (error) {
        // The task may have been deleted or archived on another device: trying again does not help.
        failure = refusalOf(error) ?? notAdded
      }
      // Given up meanwhile with the task or the space.
      if (typed.get(task) !== kept) return true
      if (failure !== null) {
        set(task, { problem: failure, adding: false })
        return false
      }
      // What was typed on behind the added title is the next one.
      const now = kept.state.text
      set(task, { text: now.startsWith(text) ? now.slice(text.length) : now, adding: false })
      if (!kept.again) return true
    }
  }

  /** Adds what is typed; true once nothing asked for is left in the field alone. */
  function save(task: string): Promise<boolean> {
    const kept = typed.get(task)
    if (!kept) return Promise.resolve(true)
    if (kept.running) {
      // Enter twice on one title adds it once.
      if (kept.state.text !== kept.writing) kept.again = true
      return kept.running
    }
    kept.running = write(task).finally(() => {
      kept.running = null
    })
    return kept.running
  }

  function drop(tasks: readonly string[]) {
    for (const task of tasks) {
      typed.get(task)?.release?.()
      typed.delete(task)
    }
    for (const listener of listeners) listener()
  }

  return {
    state: (task: string): TypedSubtask => typed.get(task)?.state ?? nothing,
    change(task: string, text: string) {
      set(task, { text, problem: null })
    },
    add: save,
    /** Gives up what is typed for the tasks, which are gone for good. */
    drop,
    /** Gives up all of it with the space. */
    end: () => drop([...typed.keys()]),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

export type SubtaskKeeper = ReturnType<typeof createSubtaskKeeper>
