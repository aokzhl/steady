import { projectNameProblem } from '@steady/task-sync/project'
import { tasksFor } from '@/modules/task-space'
import { useTypedName } from '@/shared/lib/typed-name'

/** The name of a project of `owner` being typed: of a new one, or of one that is renamed. */
export const useProjectNames = (owner: string) =>
  useTypedName({
    create: async (name) => tasksFor(owner).createProject({ name }),
    rename: async (id, name, basedOn) => tasksFor(owner).renameProject(id, name, basedOn),
    problem: projectNameProblem,
    gone: 'Проект удалён на другом устройстве.',
    loss: 'Название проекта не сохранено. Если сменить аккаунт, оно пропадёт.',
  })
