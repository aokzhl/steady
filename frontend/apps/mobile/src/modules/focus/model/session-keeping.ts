import { useEffect } from 'react'
import { AppState } from 'react-native'
import { tasksFor } from '@/modules/task-space'
import { steadyNow } from '@/shared/lib/steady-clock'
import { plannedEnds, planNotifications, type ComingEnd } from '../service/stage-notifications'
import type { ShownSession } from './session'

/** The next ends of the stages of a session in the space of `owner`, by how long they are away. */
function comingEnds(owner: string, session: ShownSession): ComingEnd[] {
  if (!session.running || !session.pomodoro) return []
  const ends = tasksFor(owner).stageEnds(plannedEnds)
  const passed = steadyNow() - session.toldAt
  const first = session.pomodoro.leftMs - passed
  // The first one is when the time on screen runs out, whatever the user did with the clock of the phone.
  return ends.map(({ at, ...end }) => ({ ...end, after: first + at - ends[0]!.at }))
}

/**
 * Keeps the session of `owner` right while the app is away, where its timers do not run (M2 (#136)): a
 * checkpoint as it leaves, the stages that ended meanwhile as it is back, and the notifications of the
 * ends to come. The space tells the session anew with whatever changes those. An undefined `session` is
 * not read yet, so what the system has planned stays.
 */
export function useSessionKeeping(
  owner: string | null,
  session: ShownSession | null | undefined,
): void {
  useEffect(() => {
    if (owner === null) return
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && state !== 'background') return
      void Promise.resolve()
        .then(() => tasksFor(owner).checkpointSession())
        // The session itself tells of a write that failed.
        .catch((error: unknown) => console.error('Steady session', error))
    })
    return () => appState.remove()
  }, [owner])

  useEffect(() => {
    if (owner === null || session === undefined) return
    const plan = () => {
      try {
        void planNotifications(session === null ? [] : comingEnds(owner, session))
      } catch (error) {
        console.error('Steady session', error)
      }
    }
    plan()
    // The user may have moved the clock or allowed the notifications meanwhile.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') plan()
    })
    return () => appState.remove()
  }, [owner, session])

  // The session of a space that is left is put on a pause, see `task-spaces.ts`.
  useEffect(() => {
    if (owner === null) return
    return () => void planNotifications([])
  }, [owner])
}
