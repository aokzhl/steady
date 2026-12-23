import type { ActiveSession, PomodoroPlan, SessionAction, SessionTool } from '@steady/task-sync'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { sessionTime } from '@steady/task-sync/time-session'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useState } from 'react'
import { AppState } from 'react-native'
import { command, tasksFor, watchSpace } from '@/modules/task-space'
import { steadyNow } from '@/shared/lib/steady-clock'

/** The session of a space with the moment the space told it, by `steadyNow`. */
export type ShownSession = ActiveSession & { toldAt: number }

/**
 * The session in the space of `owner`, live: null without one and without a space, undefined until it is
 * read. Each `opening` of the file is watched anew; one that cannot be read any more stays as it was.
 */
export function useSession(owner: string | null, opening: number): ShownSession | null | undefined {
  const [read, setRead] = useState<{ owner: string; session: ShownSession | null } | null>(null)
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchSession(
          (session) => setRead({ owner, session: session && { ...session, toldAt: steadyNow() } }),
          onError,
        ),
      () => {},
    )
  }, [owner, opening])
  if (owner === null) return null
  return read?.owner === owner ? read.session : undefined
}

/**
 * How long ago, in ms, the space told a session, anew with each change of the time it shows; see
 * `sessionTime`. It goes by the clock the space counts by. The timers of an app in the background do not
 * run, so it catches up once the app is back.
 */
export function usePassedMs(session: ShownSession): number {
  const [clock, setClock] = useState({ session, passed: 0 })
  // Before it is drawn: what appears, or is shown again, long after the space told the session.
  useLayoutEffect(() => {
    if (!session.running) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      clearTimeout(timer)
      const passed = Math.max(0, steadyNow() - session.toldAt)
      setClock({ session, passed })
      const { changesIn } = sessionTime(session, passed)
      // The end of a stage comes from the space.
      if (changesIn !== null) timer = setTimeout(tick, changesIn)
    }
    tick()
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick()
    })
    return () => {
      clearTimeout(timer)
      appState.remove()
    }
  }, [session])
  // What the space told last goes over what the clock counted from before.
  return clock.session === session ? clock.passed : 0
}

type SessionStart = {
  tool: SessionTool
  occurrence: string | null
  /** The settings of this pomodoro alone, or with `remember` of its task from now on. */
  plan?: PomodoroPlan
  remember?: boolean
  /** The revision of the settings of the task they were changed from. */
  basedOn?: number
}

/** Starts a tool for an occurrence, or without a task; the space refuses a second session. */
export function useStartSession(owner: string | null) {
  return useMutation({
    mutationFn: async (start: SessionStart) => tasksFor(owner ?? '').startSession(start),
    ...command,
  })
}

/** Why a tool did not start, for the user. */
export const startProblem = (
  start: Pick<ReturnType<typeof useStartSession>, 'error' | 'variables'>,
) =>
  refusalOf(start.error) ??
  `Не удалось запустить ${start.variables?.tool === 'pomodoro' ? 'помодоро' : 'секундомер'}. Повторите попытку.`

/** Carries out an action on a session; for one that has ended it does nothing. */
export function useChangeSession(owner: string | null) {
  return useMutation({
    mutationFn: async ({ session, to }: { session: ShownSession; to: SessionAction }) =>
      tasksFor(owner ?? '').changeSession(session.id, to),
    ...command,
  })
}

/** Changes what is left of the work interval of a session by whole minutes. */
export function useAdjustSession(owner: string | null) {
  return useMutation({
    mutationFn: async ({ session, minutes }: { session: ShownSession; minutes: number }) =>
      tasksFor(owner ?? '').adjustSession(session.id, minutes),
    ...command,
  })
}

/** «Повторить»: writes the session that could not be written. */
export function useSaveSession(owner: string | null) {
  return useMutation({
    mutationFn: async () => tasksFor(owner ?? '').saveSession(),
    ...command,
  })
}
