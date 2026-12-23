import { useMutation } from '@tanstack/react-query'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { activeSessionProblem } from '@steady/task-sync/project'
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
import { createNameEditor } from './name-editor'

type Change = { failure: string; send: () => Promise<void> }

/**
 * The projects of the space of `scope`, live from its local file, with their commands. A new
 * `opening` of the space watches them anew.
 */
export function useProjects(scope: string, opening: number) {
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null)
  // The list of tasks reports a space that cannot be read.
  useEffect(() => watchProjects(scope, (next) => next && setProjects(next)), [scope, opening])
  const [names] = useState(() =>
    createNameEditor({
      create: (name) => createProject(scope, name),
      rename: (project, name, basedOn) => renameProject(scope, project, name, basedOn),
    }),
  )
  useEffect(() => names.end, [names])
  const edit = useSyncExternalStore(names.subscribe, names.state)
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
    find: (id: string | null) => projects?.find((project) => project.id === id) ?? null,
    /** The name being typed, and how to change it. */
    edit,
    names,
    ...commands,
    /** What to tell about the last command if it failed. */
    failure: change.isError
      ? // The refusal itself says what to do first; Electron puts its own words before it.
        change.error.message.includes(activeSessionProblem)
        ? activeSessionProblem
        : change.variables.failure
      : null,
  }
}

export type Projects = ReturnType<typeof useProjects>
