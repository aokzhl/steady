import type { TaskLabel } from '@steady/task-sync'
import { withTaskLabel } from '@steady/task-sync/label'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { command, tasksFor } from '@/modules/task-space'

/** A label the user gave to the task or took away. */
type Change = { label: TaskLabel; assigned: boolean }

/**
 * The labels of the task `taskId` with the changes its `live` ones may not have yet: so the next
 * choice begins where the last one left, however quick it is. A change counts until the task arrives
 * with other labels after it was written, or it fails.
 */
export function useTaskLabels(owner: string, taskId: string, live: readonly TaskLabel[]) {
  const [changes, setChanges] = useState<readonly { change: Change; written: boolean }[]>([])
  const key = live.map(({ id }) => id).join()
  const [seen, setSeen] = useState(key)
  if (seen !== key) {
    setSeen(key)
    setChanges(changes.filter(({ written }) => !written))
  }
  const { mutate, isError } = useMutation({
    mutationFn: async ({ label, assigned }: Change) =>
      tasksFor(owner).setTaskLabel(taskId, label.id, assigned),
    onMutate: (change) =>
      setChanges((all) => [
        ...all.filter((each) => each.change.label.id !== change.label.id),
        { change, written: false },
      ]),
    onSuccess: (_result, change) =>
      setChanges((all) =>
        all.map((each) => (each.change === change ? { change, written: true } : each)),
      ),
    onError: (_error, change) => setChanges((all) => all.filter((each) => each.change !== change)),
    ...command,
  })
  return {
    labels: changes.reduce<readonly TaskLabel[]>(
      (labels, { change }) => withTaskLabel(labels, change.label, change.assigned),
      live,
    ),
    set: (label: TaskLabel, assigned: boolean) => mutate({ label, assigned }),
    /** The last change could not be written. */
    failed: isError,
  }
}
