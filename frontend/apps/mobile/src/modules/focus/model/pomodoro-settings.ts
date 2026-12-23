import type { PomodoroSettings } from '@steady/task-sync'
import { defaultPlan } from '@steady/task-sync/time-session'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'

const first: PomodoroSettings = { plan: defaultPlan, cycle: 0 }

/** What the next pomodoros in the space of `owner` go by, live; the first settings until it is read. */
export function usePomodoroSettings(owner: string | null, opening: number): PomodoroSettings {
  const [read, setRead] = useState<{ owner: string; settings: PomodoroSettings } | null>(null)
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchPomodoroSettings((settings) => setRead({ owner, settings }), onError),
      () => {},
    )
  }, [owner, opening])
  return read !== null && read.owner === owner ? read.settings : first
}

/** «Сбросить цикл»: the full pomodoros towards the long break are counted anew. */
export function useResetCycle(owner: string | null) {
  return useMutation({
    mutationFn: async () => tasksFor(owner ?? '').resetCycle(),
    ...command,
  })
}
