import type { ActiveSession } from '@steady/task-sync'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { command, tasksFor, watchSpace } from '@/modules/task-space'

/** The session of a space with the moment the space told it, by the clock of the phone. */
export type ShownSession = ActiveSession & { toldAt: number }

/**
 * The session in the space of `owner`, live: null without one, until it is read and without a space.
 * Each `opening` of the file is watched anew; one that cannot be read any more stays as it was.
 */
export function useSession(owner: string | null, opening: number): ShownSession | null {
  const [read, setRead] = useState<{ owner: string; session: ShownSession | null } | null>(null)
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchSession(
          (session) => setRead({ owner, session: session && { ...session, toldAt: Date.now() } }),
          onError,
        ),
      () => {},
    )
  }, [owner, opening])
  return read !== null && read.owner === owner ? read.session : null
}

/**
 * The time of work of a session, in ms, anew with each second of it while it runs. It goes by the clock
 * of the phone, as the saved result does: `performance.now()` of Android stands while the phone sleeps.
 * The timers of an app in the background do not run, so it catches up once the app is back.
 */
export function useActiveMs(session: ShownSession): number {
  const [clock, setClock] = useState({ session, now: session.toldAt })
  useEffect(() => {
    if (!session.running) return
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      clearTimeout(timer)
      const now = Date.now()
      setClock({ session, now })
      timer = setTimeout(tick, 1000 - (activeMsAt(session, now) % 1000))
    }
    timer = setTimeout(tick, 1000 - (activeMsAt(session, Date.now()) % 1000))
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick()
    })
    return () => {
      clearTimeout(timer)
      appState.remove()
    }
  }, [session])
  // What the space told last goes over what the clock counted from before.
  return activeMsAt(session, clock.session === session ? clock.now : session.toldAt)
}

const activeMsAt = ({ activeMs, running, toldAt }: ShownSession, now: number) =>
  running ? Math.max(0, activeMs + now - toldAt) : activeMs

/** Starts the stopwatch for an occurrence; the space refuses a second session. */
export function useStartStopwatch(owner: string | null) {
  return useMutation({
    mutationFn: async (occurrence: string) =>
      tasksFor(owner ?? '').startSession({ tool: 'stopwatch', occurrence }),
    ...command,
  })
}

/** Pauses, goes on with or stops the session with the given id; for one that has ended it does nothing. */
export function useChangeSession(owner: string | null) {
  return useMutation({
    mutationFn: async ({ id, to }: { id: string; to: 'pause' | 'resume' | 'stop' }) => {
      const space = tasksFor(owner ?? '')
      if (to === 'pause') return space.pauseSession(id)
      return to === 'resume' ? space.resumeSession(id) : space.stopSession(id)
    },
    ...command,
  })
}
