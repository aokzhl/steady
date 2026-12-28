import { createNoteKeeper, type NoteKeeper } from '@steady/task-sync/note-keeper'
import { computed, makeObservable, observable, runInAction } from 'mobx'
import { AppState } from 'react-native'
import { tasksFor } from '@/modules/task-space'
import { followed } from '@/shared/lib/followed'

/**
 * The notes that could not be written before their details went, as when the space of the account
 * closed: the next details of the task go on with them.
 */
const unsaved = new Map<string, { keeper: NoteKeeper; parent: string | null }>()

/** The tasks removed for good while the app runs, by their keys: their notes wait for nothing. */
const gone = new Set<string>()

const keyOf = (owner: string, taskId: string) => owner + '/' + taskId

/** Tries to write the note that waits under `key`, if there is one. */
async function saveWaiting(key: string) {
  const waiting = unsaved.get(key)
  if (waiting && (await waiting.keeper.save()) && unsaved.get(key) === waiting) unsaved.delete(key)
}

/** Gives up the waiting notes of a task that is gone for good (`taskId`) and of its subtasks. */
export function forgetNotes(owner: string, taskId: string) {
  gone.add(keyOf(owner, taskId))
  for (const [key, { parent }] of unsaved)
    if (gone.has(key) || (parent !== null && gone.has(keyOf(owner, parent)))) unsaved.delete(key)
}

/** Tries again to write the notes that wait, as once a project came back from the archive. */
export function saveWaitingNotes(owner: string) {
  for (const key of unsaved.keys()) if (key.startsWith(owner + '/')) void saveWaiting(key)
}

/**
 * Brings a deleted task back with the notes that could not be written while it was deleted: its own
 * and the ones of its subtasks.
 */
export async function restoreTask(owner: string, taskId: string) {
  await tasksFor(owner).restoreTask(taskId)
  saveWaitingNotes(owner)
}

/** A note that the user edits, whoever keeps it. */
export type EditedNote = {
  /** The text with the last change of the user. */
  note: string
  change: (note: string) => void
  /** Writes the last change now; false if it could not. */
  save: () => Promise<boolean>
  /** Hears of a note that replaced the shown one from outside, as from another device. */
  onReplaced?: (listener: (note: string) => void) => () => void
}

/** `keeper` that tells its listeners of a note put in the place of the one the user sees. */
function toldKeeper(keeper: NoteKeeper) {
  const listeners = new Set<(note: string) => void>()
  function follow(expected: string, act: () => void) {
    act()
    const { note } = keeper.state()
    if (note !== expected) for (const listener of listeners) listener(note)
  }
  return {
    ...keeper,
    receive: (note: string | null, revision: number) =>
      follow(keeper.state().note, () => keeper.receive(note, revision)),
    // Typing back what is saved lets a note that waited in.
    change: (note: string) => follow(note, () => keeper.change(note)),
    onReplaced(listener: (note: string) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** What the space has of a note. */
type StoredNote = {
  note: string | null
  revision: number
  /** The task (`taskId`) of a subtask; null for a task of its own. */
  parent: string | null
}

/**
 * The note of a task of `owner`, which saves itself while the user types: `receive` gives the live
 * one. The app leaving the foreground and the details closing save at once.
 */
export class TaskNote implements EditedNote {
  private readonly key: string
  private readonly owner: string
  private readonly keeper: ReturnType<typeof toldKeeper>
  private readonly follow: () => void
  /** Whether the user typed here: an emptied note then tells that it is saved. */
  private isChanged = false
  /** The task of a subtask, once it was read: it is not known any more when both are gone. */
  private belongsTo: string | null = null

  constructor(owner: string, taskId: string) {
    this.owner = owner
    this.key = keyOf(owner, taskId)
    this.keeper = toldKeeper(
      unsaved.get(this.key)?.keeper ??
        createNoteKeeper({
          write: async (note, basedOn) => tasksFor(owner).setNote(taskId, note, basedOn),
        }),
    )
    this.follow = followed(this.keeper.subscribe)
    makeObservable<this, 'isChanged'>(this, {
      ...{ isChanged: observable, note: computed, status: computed, problem: computed },
    })
  }

  private get state() {
    this.follow()
    return this.keeper.state()
  }
  get note() {
    return this.state.note
  }
  get status() {
    return this.state.status
  }
  /** What to correct in the note before it can be saved. */
  get problem() {
    return this.state.problem
  }
  /** Whether there is anything to tell about the saving. */
  get isTold() {
    return this.isChanged || this.note !== '' || this.status === 'failed'
  }

  readonly change = (note: string) => {
    runInAction(() => (this.isChanged = true))
    this.keeper.change(note)
  }
  readonly save = () => this.keeper.save()
  /** Gives up what is not saved. */
  readonly discard = () => this.keeper.discard()
  readonly onReplaced = (listener: (note: string) => void) => this.keeper.onReplaced(listener)

  receive({ note, revision, parent }: StoredNote) {
    this.belongsTo ??= parent
    this.keeper.receive(note, revision)
  }

  /** Saves as the app leaves the foreground until the returned stop is called, which saves too. */
  start() {
    const { key, keeper, owner } = this
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'active') void keeper.save()
    })
    return () => {
      app.remove()
      const parent = this.belongsTo
      if (gone.has(key) || (parent !== null && gone.has(keyOf(owner, parent)))) return
      unsaved.set(key, { keeper, parent })
      void saveWaiting(key)
    }
  }
}
