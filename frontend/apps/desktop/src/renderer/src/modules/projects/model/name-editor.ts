import { normalProjectName, projectNameProblem } from '@steady/task-sync/project'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/** Where the user types a name: in the sidebar, or in the heading of the list of the project. */
export type NamePlace = 'sidebar' | 'heading'

/** The name being typed: of a new project, or of one that is renamed. */
export type NameEdit = {
  /** The project that is renamed; null for a new one. */
  project: string | null
  place: NamePlace
  name: string
  /** Why the name is still only in its field. */
  problem: string | null
  saving: boolean
}

const notSaved = 'Не удалось сохранить название. Повторите попытку.'

type NameEditorPorts = {
  create: (name: string) => Promise<unknown>
  /** `basedOn` is the revision of the name the user began to change. */
  rename: (project: string, name: string, basedOn: number) => Promise<void>
  /** Counts the name as unsaved input until the returned function is called. */
  hold?: (save: () => Promise<boolean>) => () => void
}

/**
 * The only name of a project the user types, apart from its field: the field may go away with its
 * list or the sidebar, and a name that could not be saved waits here until it is saved or given up.
 * While there is one, quitting and changing the account ask first.
 */
export function createNameEditor({ create, rename, hold = holdUnsavedInput }: NameEditorPorts) {
  /** The name the edit began on, with its revision. */
  type Original = { name: string; revision: number }
  let edit: NameEdit | null = null
  let original: Original | null = null
  let release: (() => void) | null = null
  let saving: Promise<boolean> | null = null
  const listeners = new Set<() => void>()

  /** Whether the field has something of the user: a cleared one has not. */
  const typed = () =>
    edit !== null &&
    edit.name.trim() !== '' &&
    normalProjectName(edit.name) !== (original?.name ?? '')

  function set(next: NameEdit | null) {
    edit = next
    if (typed()) release ??= hold(() => save(false))
    else {
      release?.()
      release = null
    }
    for (const listener of listeners) listener()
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
    if (!current) return true
    const empty = current.name.trim() === ''
    if (!typed() && !(asked && empty)) {
      set(null)
      return true
    }
    const problem = projectNameProblem(current.name)
    if (problem) {
      set({ ...current, problem })
      return false
    }
    set({ ...current, problem: null, saving: true })
    try {
      if (current.project === null || original === null) await create(current.name)
      else await rename(current.project, current.name, original.revision)
      set(null)
      return true
    } catch {
      set({ ...current, problem: notSaved, saving: false })
      return false
    }
  }

  return {
    state: () => edit,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /**
     * Opens the field for `project`, or for a new one with null, once the previous name is saved;
     * one that cannot be saved stays.
     */
    async start(project: (Original & { id: string }) | null, place: NamePlace) {
      if (!(await save(false))) return
      original = project && { name: project.name, revision: project.revision }
      set({
        project: project?.id ?? null,
        place,
        name: project?.name ?? '',
        problem: null,
        saving: false,
      })
    },
    change(name: string) {
      if (edit && !edit.saving) set({ ...edit, name, problem: null })
    },
    save,
    /** Gives up the name. */
    cancel() {
      if (edit && !edit.saving) set(null)
    },
    /** Gives it up with its space. */
    end: () => set(null),
  }
}

export type NameEditor = ReturnType<typeof createNameEditor>
