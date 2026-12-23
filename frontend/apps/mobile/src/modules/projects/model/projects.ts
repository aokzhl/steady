import type { ProjectColor, ProjectListItem } from '@steady/task-sync'
import { activeSessionProblem } from '@steady/task-sync/project'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { useProjectNames } from './project-names'

type Change =
  | { kind: 'color'; project: string; color: ProjectColor | null }
  | { kind: 'archive' | 'restore'; project: string }

const failures: Record<Change['kind'], string> = {
  color: 'Не удалось изменить цвет проекта. Повторите попытку.',
  archive: 'Не удалось отправить проект в архив. Повторите попытку.',
  restore: 'Не удалось восстановить проект. Повторите попытку.',
}

/**
 * The projects of the space of `owner`, live from its local file, with the name being typed and
 * their other changes. Each `opening` of the file is watched anew. `onRestored` hears of a project
 * that came back from the archive.
 */
export function useProjects(owner: string, opening: number, onRestored: () => void) {
  const [all, setAll] = useState<ProjectListItem[] | null>(null)
  const names = useProjectNames(owner)
  useEffect(
    // The list on screen tells that the file cannot be read.
    () =>
      watchSpace(
        owner,
        (space, onError) =>
          space.watchProjects(
            {},
            (projects) => {
              setAll(projects)
              names.know(projects.map(({ id }) => id))
            },
            onError,
          ),
        () => {},
      ),
    [owner, opening, names],
  )
  const { mutate, mutateAsync, variables, isError, isPending, error } = useMutation({
    async mutationFn(change: Change) {
      const space = tasksFor(owner)
      if (change.kind === 'color') return space.setProjectColor(change.project, change.color)
      if (change.kind === 'archive') return space.archiveProject(change.project)
      await space.restoreProject(change.project)
      onRestored()
    },
    ...command,
  })
  const onMovingRow = useMovingRows()
  return {
    /** Every project in order, the archived ones too; null until they are read. */
    all,
    find: (id: string | null) => all?.find((project) => project.id === id) ?? null,
    /** The name the user is typing. */
    names,
    setColor: (project: string, color: ProjectColor | null) =>
      mutate({ kind: 'color', project, color }),
    archive: (project: string) => mutate({ kind: 'archive', project }),
    /** Brings a project back from the archive with its tasks; tells whether it is written. */
    restore: (project: string) =>
      onMovingRow(() =>
        mutateAsync({ kind: 'restore', project }).then(
          () => true,
          () => false,
        ),
      ),
    restoring: isPending && variables.kind === 'restore',
    /** Why the last change was not made, for the user, and of which project it was. */
    problem: !isError
      ? null
      : {
          project: variables.project,
          text:
            error.message === activeSessionProblem
              ? activeSessionProblem
              : failures[variables.kind],
        },
  }
}

export type Projects = ReturnType<typeof useProjects>
