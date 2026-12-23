import { useMutation } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { createNameKeeper } from '@steady/task-sync/name-keeper'
import { projectNameProblem, takesTasks } from '@steady/task-sync/project'
import {
  archiveProject,
  createProject,
  renameProject,
  restoreProject,
  setProjectColor,
  watchProjects,
  type ProjectColor,
  type ProjectListItem,
} from '@/shared/api'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'
import { commandFailure } from './command-failure'

/** Where the user types a name: in the sidebar, or in the heading of the list of the project. */
export type NamePlace = 'sidebar' | 'heading'

type Change = { failure: string; send: () => Promise<void> }

/**
 * The projects of the space of `scope`, live from its local file, with their commands. A new
 * `opening` of the space watches them anew.
 */
export function useProjects(scope: string, opening: number) {
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null)
  const [names] = useState(() =>
    createNameKeeper<NamePlace>({
      create: (name) => createProject(scope, name),
      rename: (project, name, basedOn) => renameProject(scope, project, name, basedOn),
      problem: projectNameProblem,
      hold: holdUnsavedInput,
      gone: 'Проекта больше нет.',
    }),
  )
  // The list of tasks reports a space that cannot be read.
  useEffect(
    () =>
      watchProjects(scope, (next) => {
        if (!next) return
        names.know(next)
        setProjects(next)
      }),
    [scope, opening, names],
  )
  useEffect(() => names.end, [names])
  const change = useMutation({
    mutationFn: ({ send }: Change) => send(),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const { mutateAsync } = change
  const commands = useMemo(() => {
    /** Runs a command; true once it is done. */
    async function run(failure: string, send: () => Promise<void>) {
      try {
        await mutateAsync({ failure, send })
        return true
      } catch {
        return false
      }
    }
    return {
      setColor: (project: string, color: ProjectColor | null) =>
        run('Не удалось изменить цвет проекта. Повторите попытку.', () =>
          setProjectColor(scope, project, color),
        ),
      archive: (project: string) =>
        run('Не удалось отправить проект в архив. Повторите попытку.', () =>
          archiveProject(scope, project),
        ),
      restore: (project: string) =>
        run('Не удалось восстановить проект. Повторите попытку.', () =>
          restoreProject(scope, project),
        ),
    }
  }, [scope, mutateAsync])
  return {
    /** Every project in order, archived ones too; null until they are known. */
    all: projects,
    active: projects?.filter((project) => !project.archived) ?? [],
    archived: projects?.filter((project) => project.archived) ?? [],
    /** The ones to offer for a task. */
    offered: projects?.filter(takesTasks) ?? [],
    find: (id: string | null) => projects?.find((project) => project.id === id) ?? null,
    /** The names typed for them, see `useTypedName`. */
    names,
    ...commands,
    /** What to tell about the last command if it failed. */
    failure: change.isError ? commandFailure(change.error, change.variables.failure) : null,
  }
}

export type Projects = ReturnType<typeof useProjects>

/** The projects with what the session of a time tool means for them. */
export type OpenProjects = Projects & {
  session: {
    /** The project the session is of, which stays out of the archive meanwhile; null for none. */
    project: string | null
    /** Opens the task of the session. */
    open: () => void
  }
}
