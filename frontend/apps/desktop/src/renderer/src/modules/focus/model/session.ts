import { useMutation } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { refusalOf } from '@steady/task-sync/task-refusal'
import {
  changeSession,
  onSystemResumed,
  saveSession,
  startSession,
  watchSession,
  type ActiveSession,
  type SessionAction,
  type SessionTool,
} from '@/shared/api'

/** A session with the moment the window got it, by `performance.now()`, which the user cannot move. */
export type ShownSession = { session: ActiveSession; at: number }

const notStarted: Record<SessionTool, string> = {
  pomodoro: 'Не удалось запустить помодоро. Повторите попытку.',
  stopwatch: 'Не удалось запустить секундомер. Повторите попытку.',
}

/**
 * The session of a time tool in the space of `scope`, live from main, with its commands. It changes with
 * the session and not as its time goes on: `SessionTime` tells the time. A new `opening` of the space
 * watches it anew.
 */
export function useFocusSession(scope: string, opening: number) {
  const [shown, setShown] = useState<ShownSession | null>(null)
  // The clock of the window stops while the Mac sleeps, and the one of main does not.
  const [wakes, setWakes] = useState(0)
  useEffect(() => onSystemResumed(() => setWakes((count) => count + 1)), [])
  useEffect(
    () =>
      watchSession(scope, (read) => {
        // The list of tasks reports a space that cannot be read.
        if (read) setShown(read.session && { session: read.session, at: performance.now() })
      }),
    [scope, opening, wakes],
  )
  const { mutateAsync } = useMutation({
    mutationFn: (send: () => Promise<void>) => send(),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const commands = useMemo(() => {
    const run = (send: () => Promise<void>) =>
      mutateAsync(send).then(
        () => true,
        () => false,
      )
    return {
      /** Starts a tool for an occurrence, or without a task; null once it runs, else why it does not. */
      async start(tool: SessionTool, occurrence: string | null): Promise<string | null> {
        try {
          await mutateAsync(() => startSession(scope, tool, occurrence))
          return null
        } catch (error) {
          return refusalOf(error) ?? notStarted[tool]
        }
      },
      /** Changes the session if it is still the one of the space; true once it is saved. */
      change: (session: ActiveSession, action: SessionAction) =>
        run(() => changeSession(scope, session.id, action)),
      /** «Повторить» after a write that failed. */
      save: () => run(() => saveSession(scope)),
    }
  }, [scope, mutateAsync])
  return {
    /**
     * The session with the moment it was told; null without one, or until it is known. After a write that
     * failed it is `unsaved`, on a pause with all its time, until any command writes it.
     */
    shown,
    ...commands,
  }
}

export type FocusSession = ReturnType<typeof useFocusSession>
