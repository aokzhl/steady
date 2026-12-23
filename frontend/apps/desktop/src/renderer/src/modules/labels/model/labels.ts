import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { labelNameProblem, takesLinks } from '@steady/task-sync/label'
import { createNameKeeper } from '@steady/task-sync/name-keeper'
import {
  createLabel,
  deleteLabel,
  renameLabel,
  undoDeleteLabel,
  watchLabels,
  type LabelListItem,
} from '@/shared/api'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/** The names typed in the sidebar, with what they need to know of the labels. */
function createLabelNames(scope: string) {
  let known: readonly LabelListItem[] = []
  let named: string | null = null
  return {
    names: createNameKeeper({
      async create(name) {
        named = (await createLabel(scope, name)).id
      },
      rename: (label, name, basedOn) => renameLabel(scope, label, name, basedOn),
      problem: (name, renamed) =>
        labelNameProblem(
          name,
          known.filter((label) => label.id === renamed || takesLinks(label)),
          renamed,
        ),
      hold: holdUnsavedInput,
      gone: 'Метка удалена на другом устройстве.',
    }),
    know(labels: readonly LabelListItem[]) {
      known = labels
    },
    /** Gives once the label the last new name gave: a new one, or the one that had it already. */
    takeNamed() {
      const label = named
      named = null
      return label
    },
  }
}

/**
 * The labels of the space of `scope`, live from its local file, with their commands. A new
 * `opening` of the space watches them anew.
 */
export function useLabels(scope: string, opening: number) {
  const [labels, setLabels] = useState<LabelListItem[] | null>(null)
  const [{ names, know, takeNamed }] = useState(() => createLabelNames(scope))
  // The list of tasks reports a space that cannot be read.
  useEffect(
    () =>
      watchLabels(scope, (next) => {
        if (!next) return
        know(next)
        names.know(next.map(({ id }) => id))
        setLabels(next)
      }),
    [scope, opening, know, names],
  )
  useEffect(() => names.end, [names])
  const edit = useSyncExternalStore(names.subscribe, names.state)
  const lost = useSyncExternalStore(names.subscribe, names.lost)
  const removal = useMutation({
    mutationFn: (label: string) => deleteLabel(scope, label),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const { mutateAsync } = removal
  return {
    /** Every label in order; null until they are known. */
    all: labels,
    /** The ones to offer for a task. */
    offered: labels?.filter(takesLinks) ?? [],
    find: (id: string | null) => labels?.find((label) => label.id === id) ?? null,
    /** The name being typed in the sidebar, and how to change it. */
    edit,
    names,
    /** A typed name whose label was deleted on another device; null without one. */
    lost,
    takeNamed,
    /** Creates a label for a task, or gives the one with this name. */
    create: useCallback((name: string) => createLabel(scope, name), [scope]),
    /** Deletes a label; returns how to undo it, or null if it is still there. */
    async remove(label: string) {
      try {
        const deleted = await mutateAsync(label)
        return () => undoDeleteLabel(scope, deleted)
      } catch {
        return null
      }
    },
    /** What to tell about the last command if it failed. */
    failure: removal.isError ? 'Не удалось удалить метку. Повторите попытку.' : null,
  }
}

export type Labels = ReturnType<typeof useLabels>
