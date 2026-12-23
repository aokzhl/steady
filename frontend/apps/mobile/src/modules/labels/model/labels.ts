import type { DeletedLabel, LabelListItem } from '@steady/task-sync'
import { labelNameProblem, takesLinks } from '@steady/task-sync/label'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'
import { useTypedName } from '@/shared/lib/typed-name'

/**
 * The labels of the space of `owner`, live from its local file, with the name being typed and their
 * other changes. Each `opening` of the file is watched anew. `onDeleted` hears of a deletion, to
 * offer its undo.
 */
export function useLabels(
  owner: string,
  opening: number,
  onDeleted: (deleted: DeletedLabel) => void,
) {
  const [all, setAll] = useState<LabelListItem[] | null>(null)
  /** The same for a name that is checked later. */
  const latest = useRef<readonly LabelListItem[]>([])
  const names = useTypedName({
    create: async (name) => tasksFor(owner).createLabel({ name }),
    rename: async (id, name, basedOn) => tasksFor(owner).renameLabel(id, name, basedOn),
    // A label Focus refused to create takes its name from nobody, as in the package.
    problem: (name, id) =>
      labelNameProblem(
        name,
        latest.current.filter((label) => label.id === id || takesLinks(label)),
        id,
      ),
    gone: 'Метка удалена на другом устройстве.',
    loss: 'Название метки не сохранено. Если сменить аккаунт, оно пропадёт.',
  })
  useEffect(
    // The list on screen tells that the file cannot be read.
    () =>
      watchSpace(
        owner,
        (space, onError) =>
          space.watchLabels((labels) => {
            latest.current = labels
            setAll(labels)
            names.know(labels.map(({ id }) => id))
          }, onError),
        () => {},
      ),
    [owner, opening, names],
  )
  const remove = useMutation({
    mutationFn: async (label: string) => tasksFor(owner).deleteLabel(label),
    onSuccess: onDeleted,
    ...command,
  })
  return {
    /** Every label in order; null until they are read. */
    all,
    find: (id: string | null) => all?.find((label) => label.id === id) ?? null,
    /** The name the user is typing. */
    names,
    /** Creates a label, or gives the one that has this name whatever its case. */
    create: async (name: string) => tasksFor(owner).createLabel({ name }),
    /** Deletes a label and takes it away from its tasks, which stay. */
    remove(label: string) {
      if (!remove.isPending) remove.mutate(label)
    },
    /** Why the last deletion was not made, for the user, and of which label it was. */
    problem: remove.isError
      ? { label: remove.variables, text: 'Не удалось удалить метку. Повторите попытку.' }
      : null,
  }
}

export type Labels = ReturnType<typeof useLabels>
