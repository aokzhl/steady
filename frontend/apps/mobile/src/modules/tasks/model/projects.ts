import type { ProjectColor, ProjectListItem } from '@steady/task-sync'
import { activeSessionProblem } from '@steady/task-sync/project'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { tasksFor } from '../service/task-spaces'
import { command, watchSpace } from './space-access'
import { saveWaitingNotes } from './task-note'

/**
 * Every project of the space of `owner`, the archived ones too, live; null until they are read.
 * Each `opening` of the file is watched anew.
 */
export function useProjects(owner: string, opening: number) {
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null)
  useEffect(
    // The list on screen tells that the file cannot be read.
    () =>
      watchSpace(
        owner,
        (space, onError) => space.watchProjects({}, setProjects, onError),
        () => {},
      ),
    [owner, opening],
  )
  return projects
}

type Change =
  | { kind: 'color'; project: string; color: ProjectColor | null }
  | { kind: 'archive' | 'restore'; project: string }

const failures: Record<Change['kind'], string> = {
  color: 'Не удалось изменить цвет проекта. Повторите попытку.',
  archive: 'Не удалось отправить проект в архив. Повторите попытку.',
  restore: 'Не удалось восстановить проект. Повторите попытку.',
}

/** The changes of a project beside its name; each shows through the live projects and lists. */
export function useProjectChanges(owner: string) {
  const { mutate, mutateAsync, variables, isError, isPending, error } = useMutation({
    async mutationFn(change: Change) {
      const space = tasksFor(owner)
      if (change.kind === 'color') return space.setProjectColor(change.project, change.color)
      if (change.kind === 'archive') return space.archiveProject(change.project)
      await space.restoreProject(change.project)
      saveWaitingNotes(owner)
    },
    ...command,
  })
  return {
    setColor: (project: string, color: ProjectColor | null) =>
      mutate({ kind: 'color', project, color }),
    archive: (project: string) => mutate({ kind: 'archive', project }),
    /** Brings a project back from the archive with its tasks; tells whether it is written. */
    restore: (project: string) =>
      mutateAsync({ kind: 'restore', project }).then(
        () => true,
        () => false,
      ),
    restoring: isPending && variables.kind === 'restore',
    /** Why the last change was not made, for the user. */
    problem: !isError
      ? null
      : error.message === activeSessionProblem
        ? activeSessionProblem
        : failures[variables.kind],
  }
}
