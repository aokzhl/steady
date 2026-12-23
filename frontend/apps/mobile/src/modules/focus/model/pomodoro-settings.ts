import type { PomodoroSettings } from '@steady/task-sync'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'

/**
 * What the next pomodoros in the space of `owner` go by, live; null until it is read. `failed` tells that it
 * cannot be: what was read before stays.
 */
export function usePomodoroSettings(
  owner: string | null,
  opening: number,
): { settings: PomodoroSettings | null; failed: boolean } {
  const [read, setRead] = useState<{ owner: string; settings: PomodoroSettings } | null>(null)
  /** The space and the opening of its file that could not be read. */
  const [failure, setFailure] = useState<{ owner: string; opening: number } | null>(null)
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchPomodoroSettings((settings) => {
          setRead({ owner, settings })
          setFailure(null)
        }, onError),
      () => setFailure({ owner, opening }),
    )
  }, [owner, opening])
  return {
    settings: read !== null && read.owner === owner ? read.settings : null,
    failed: failure !== null && failure.owner === owner && failure.opening === opening,
  }
}

/** «Сбросить цикл»: the full pomodoros towards the long break are counted anew. */
export function useResetCycle(owner: string | null) {
  return useMutation({
    mutationFn: async () => tasksFor(owner ?? '').resetCycle(),
    ...command,
  })
}
