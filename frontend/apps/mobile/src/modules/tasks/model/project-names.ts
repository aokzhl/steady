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

  function show(key: string, edit: NameEdit | null) {
    const { [key]: _previous, ...others } = latest.current
    latest.current = edit ? { ...others, [key]: edit } : others
    setEdits(latest.current)
  }

  /** Keeps the name under `key`, unless there is nothing to keep or something to correct. */
  async function save(key: string) {
    const edit = latest.current[key]
    // «Готово» also leaves the field, so the same name is saved twice at once.
    if (!edit || edit.saving || edit.replaced !== null) return
    const name = normalProjectName(edit.text)
    const current = projects?.find(({ id }) => id === key)?.name ?? null
    if (key !== newProject && name === current) return show(key, null)
    const problem = projectNameProblem(edit.text)
    if (problem !== null) return show(key, { ...edit, problem })
    show(key, { ...edit, saving: true, problem: null })
    /** What became of the name, unless the user gave it up meanwhile. */
    const settle = (outcome: Partial<NameEdit> | null) => {
      const shown = latest.current[key]
      if (shown?.saving) show(key, outcome && { ...shown, ...outcome, saving: false })
    }
    try {
      const space = tasksFor(owner)
      if (key === newProject) await space.createProject({ name })
      else await space.renameProject(key, name, edit.basedOn)
    } catch (error) {
      console.error('Steady project', error)
      settle({ problem: writeFailed })
      return
    }
    settle(key === newProject ? null : { text: name, replaced: current })
  }

  /** The user left the field at `place`; a new project without a name is given up. */
  function leave(key: string, place: NamePlace) {
    const edit = latest.current[key]
    // The field of the same name may have opened elsewhere.
    if (edit?.place !== place) return
    if (key === newProject && edit.text.trim() === '') return show(key, null)
    show(key, { ...edit, fresh: false })
    void save(key)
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
      for (const [key, { place }] of Object.entries(latest.current)) leave(key, place)
    })
    return () => app.remove()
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
    cancel: (key: string) => show(key, null),
    /** Gives up the name opened last at `place`, as the system back does; false without one. */
    cancelAt(place: NamePlace) {
      const key = Object.keys(latest.current).findLast(
        (key) => latest.current[key]!.place === place,
      )
      if (key === undefined) return false
      show(key, null)
      return true
    },
  }
}

export type ProjectNames = ReturnType<typeof useProjectNames>
