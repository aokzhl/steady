import { normalLine } from './text-line.ts'

/** The name being typed in a field at `place`: of a new thing, or of one that is renamed. */
export type NameEdit<Place extends string = string> = {
  /** What is renamed, by its id; null for a new one. */
  id: string | null
  place: Place
  name: string
  /** Why the name is still only in its field; null until it was tried. */
  problem: string | null
  /**
   * While it is being written, and a new name of a thing until the list has it, the name takes no
   * changes and cannot be given up.
   */
  saving: boolean
}

/** What a rename begins on: the name and its revision, as `ProjectListItem.revisions.name`. */
type Original = { id: string; name: string; revision: number }

export type NameKeeperPorts = {
  create: (name: string) => Promise<unknown>
  /** `basedOn` is the revision of the name the user began to change. */
  rename: (id: string, name: string, basedOn: number) => Promise<void>
  /** What to correct in the name before it can be kept, as `projectNameProblem`; `id` is null for a new one. */
  problem: (name: string, id: string | null) => string | null
  /** Counts the name as input that is not saved, which `save` writes, until the returned function is called. */
  hold?: (save: () => Promise<boolean>) => () => void
  /** What to tell next to a name whose thing was deleted elsewhere while it was typed. */
  gone?: string
}

const notSaved = 'Не удалось сохранить название. Повторите попытку.'

/**
 * The only name of its kind the user types, a project or a label, apart from its field: the field
 * may go away with its list or the sidebar, and a name that could not be written waits here until
 * it is saved or given up. A name whose thing is deleted elsewhere has nowhere to go: it leaves its
 * field for `lost`, where the user can still read it, and holds no other name back. The client calls `save` when the user leaves the field for another place
 * of the app; going to another app is not leaving it. Pure: no database, no platform.
 * `@steady/task-sync/name-keeper` exports it for every client.
 */
export function createNameKeeper<Place extends string = string>({
  create,
  rename,
  problem,
  hold = () => () => {},
  gone = 'Удалено на другом устройстве.',
}: NameKeeperPorts) {
  let edit: NameEdit<Place> | null = null
  let original: Original | null = null
  let release: (() => void) | null = null
  let saving: Promise<boolean> | null = null
  let lost: NameEdit<Place> | null = null
  /** The names of the things there are, by their ids; null until the client tells them. */
  let known: ReadonlyMap<string, string> | null = null
  /** Whether the new name is written, and only stays until the list has it instead of the old one. */
  let written = false
  const listeners = new Set<() => void>()

  /** Whether the field has something of the user: a cleared one has not. */
  const typed = () =>
    edit !== null &&
    !written &&
    edit.name.trim() !== '' &&
    normalLine(edit.name) !== (original?.name ?? '')

  function set(next: NameEdit<Place> | null) {
    edit = next
    if (typed()) release ??= hold(() => save(false))
    else {
      release?.()
      release = null
    }
    for (const listener of listeners) listener()
  }

  /** Closes the field of a written name once the list no longer has the old one. */
  function closeWritten() {
    if (original === null || known?.get(original.id) === original.name) return
    written = false
    set(null)
  }

  /** Takes the name out of its field if its thing is gone; what the user typed stays in `lost`. */
  function letGo() {
    if (edit === null || edit.id === null || known === null || known.has(edit.id)) return false
    if (typed()) lost = { ...edit, problem: gone, saving: false }
    set(null)
    return true
  }

  /**
   * Saves the name; true once nothing of it is left in the field alone. A field without a new name
   * closes, unless the user asked to save it (`asked`), as with Enter: then an empty one tells what
   * is missing.
   */
  function save(asked: boolean): Promise<boolean> {
    return (saving ??= write(asked).finally(() => {
      saving = null
    }))
  }
  async function write(asked: boolean) {
    const current = edit
    if (!current || written) return true
    const empty = current.name.trim() === ''
    if (!typed() && !(asked && empty)) {
      set(null)
      return true
    }
    const wrong = problem(current.name, current.id)
    if (wrong !== null) {
      set({ ...current, problem: wrong })
      return false
    }
    set({ ...current, problem: null, saving: true })
    try {
      if (original === null) {
        await create(current.name)
        set(null)
        return true
      }
      await rename(original.id, current.name, original.revision)
      // Given up meanwhile with its space.
      if (edit === null) return true
      written = true
      set(edit)
      closeWritten()
      return true
    } catch {
      // Given up meanwhile with its space.
      if (edit === null || letGo()) return true
      set({ ...edit, problem: notSaved, saving: false })
      return false
    }
  }

  return {
    state: () => edit,
    /** The last name whose thing was deleted while it was typed, with the reason; null without one. */
    lost: () => lost,
    dismissLost() {
      lost = null
      set(edit)
    },
    /** Takes the things there are with their names, each time they arrive. */
    know(things: readonly { id: string; name: string }[]) {
      known = new Map(things.map(({ id, name }) => [id, name]))
      if (written) closeWritten()
      // A name that is being written is let go once the write fails.
      else if (!edit?.saving) letGo()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /**
     * Opens the field at `place` for the name of `thing`, or of a new one with null, once the
     * previous name is saved; true once it is open. A name that cannot be saved stays: its own field
     * moves to `place` with it, and the field of another one does not open.
     */
    async start(thing: Original | null, place: Place): Promise<boolean> {
      if (!(await save(false))) {
        if (edit?.id !== (thing?.id ?? null)) return false
        set({ ...edit, place })
        return true
      }
      written = false
      original = thing
      set({
        id: thing?.id ?? null,
        place,
        name: thing?.name ?? '',
        problem: null,
        saving: false,
      })
      return true
    },
    change(name: string) {
      if (edit && !edit.saving) set({ ...edit, name, problem: null })
    },
    save,
    /** Gives up the name, unless it is being written. */
    cancel() {
      if (edit && !edit.saving) set(null)
    },
    /** Gives it up with its space. */
    end() {
      written = false
      set(null)
    },
  }
}

export type NameKeeper<Place extends string = string> = ReturnType<typeof createNameKeeper<Place>>
