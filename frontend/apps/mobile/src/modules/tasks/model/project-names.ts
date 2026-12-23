import type { ProjectListItem } from '@steady/task-sync'
import { normalProjectName, projectNameProblem } from '@steady/task-sync/project'
import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { tasksFor } from '../service/task-spaces'

/** The key of the project being created among the edits, which are else by the id of a project. */
export const newProject = 'new'

/** Where the user edits a name: only there its field is shown. */
export type NamePlace = 'drawer' | 'heading'

export type NameEdit = {
  text: string
  /** Why the text could not be kept; null until it was tried. */
  problem: string | null
  place: NamePlace
  /** The user has just opened the field and typed nothing yet, so it takes the keyboard. */
  fresh: boolean
  /** The revision of the name the user began to type over. */
  basedOn: number | undefined
  saving: boolean
  /** The name a kept text replaced: the text shows until the live name moves on from it. */
  replaced: string | null
}

type Edits = Readonly<Record<string, NameEdit>>

/** Saves every name typed in the open space; null while there is none. */
let saveNames: (() => Promise<boolean>) | null = null

/** Saves the names of projects being typed; false if one could not be and only its field has it. */
export const saveTypedNames = async () => (await saveNames?.()) ?? true

const writeFailed = 'Не удалось сохранить название. Повторите попытку.'

/**
 * The names of projects being typed in the space of `owner`: of a new one and of those renamed.
 * They live with the space, not with the field on screen, so a name that could not be kept waits
 * for the user with its problem, whatever they closed meanwhile. Leaving the field saves, and so
 * does the app going to the background, where the system may unload it.
 */
export function useProjectNames(owner: string, projects: readonly ProjectListItem[] | null) {
  const [edits, setEdits] = useState<Edits>({})
  /** The same at the moment of a call, as after a write. */
  const latest = useRef<Edits>({})
  /** The names being written. */
  const writes = useRef(new Map<string, Promise<void>>())

  function show(key: string, edit: NameEdit | null) {
    const { [key]: _previous, ...others } = latest.current
    latest.current = edit ? { ...others, [key]: edit } : others
    setEdits(latest.current)
  }

  /**
   * Keeps the name under `key`, unless there is nothing to keep or something to correct. «Готово»
   * also leaves the field, so the second call for the same name waits for the first.
   */
  async function save(key: string) {
    const write =
      writes.current.get(key) ?? keep(key).finally(() => void writes.current.delete(key))
    writes.current.set(key, write)
    await write
  }
  async function keep(key: string) {
    const edit = latest.current[key]
    if (!edit || edit.replaced !== null) return
    const name = normalProjectName(edit.text)
    const current = projects?.find(({ id }) => id === key)?.name ?? null
    if (key !== newProject && name === current) return show(key, null)
    const problem = projectNameProblem(edit.text)
    if (problem !== null) return show(key, { ...edit, problem })
    show(key, { ...edit, saving: true, problem: null })
    /** What became of the name; its field may have closed meanwhile. */
    const settle = (outcome: Partial<NameEdit>) =>
      show(key, { ...edit, ...latest.current[key], ...outcome, saving: false })
    try {
      const space = tasksFor(owner)
      if (key === newProject) await space.createProject({ name })
      else await space.renameProject(key, name, edit.basedOn)
    } catch (error) {
      console.error('Steady project', error)
      settle({ problem: writeFailed })
      return
    }
    if (key === newProject) show(key, null)
    else settle({ text: name, replaced: current })
  }

  /** The user is done with the name; a field left without one gives it up. */
  async function finish(key: string) {
    const edit = latest.current[key]
    if (!edit) return
    if (edit.text.trim() === '') return show(key, null)
    show(key, { ...edit, fresh: false })
    await save(key)
  }

  /** The user left the field at `place`. */
  function leave(key: string, place: NamePlace) {
    // The field of the same name may have opened elsewhere.
    if (latest.current[key]?.place === place) void finish(key)
  }

  /** Gives up the name, unless it is being written. */
  function cancel(key: string) {
    if (!latest.current[key]?.saving) show(key, null)
  }

  useEffect(() => {
    for (const [key, { replaced }] of Object.entries(edits)) {
      const live = projects?.find(({ id }) => id === key)
      if (replaced !== null && live?.name !== replaced) show(key, null)
    }
  }, [projects, edits])
  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      // «inactive» is also a glance at the notifications: a half-typed name is no project yet.
      if (state !== 'background') return
      for (const key of Object.keys(latest.current)) void finish(key)
    })
    return () => app.remove()
  })
  useEffect(() => {
    const saveAll = async () => {
      await Promise.all(Object.keys(latest.current).map(finish))
      return Object.values(latest.current).every(({ replaced }) => replaced !== null)
    }
    saveNames = saveAll
    return () => {
      if (saveNames === saveAll) saveNames = null
    }
  })

  return {
    edits,
    /** Opens the field at `place` for a new project or for renaming one, with what was typed. */
    begin(key: string, place: NamePlace) {
      const project = projects?.find(({ id }) => id === key)
      const edit = latest.current[key] ?? {
        text: project?.name ?? '',
        problem: null,
        fresh: true,
        basedOn: project?.revisions.name,
        saving: false,
        replaced: null,
      }
      show(key, { ...edit, place, fresh: true })
    },
    type(key: string, text: string) {
      const edit = latest.current[key]
      if (edit && !edit.saving)
        show(key, { ...edit, text, problem: null, fresh: false, replaced: null })
    },
    save: (key: string) => void save(key),
    leave,
    cancel,
    /** Gives up the last name in the drawer, as the system back does; false without one. */
    cancelInDrawer() {
      const key = Object.keys(latest.current).findLast(
        (key) => latest.current[key]!.place === 'drawer',
      )
      if (key === undefined) return false
      cancel(key)
      return true
    },
  }
}

export type ProjectNames = ReturnType<typeof useProjectNames>
