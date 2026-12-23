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

type Command = { send: () => Promise<void>; session: string | null }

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
  const command = useMutation({
    mutationFn: ({ send }: Command) => send(),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const { mutateAsync } = command
  const commands = useMemo(() => {
    const run = (session: ActiveSession, send: () => Promise<void>) =>
      mutateAsync({ session: session.id, send }).then(
        () => true,
        () => false,
      )
    return {
      /** Starts a tool for an occurrence, or without a task; null once it runs, else why it does not. */
      async start(tool: SessionTool, occurrence: string | null): Promise<string | null> {
        try {
          await mutateAsync({ session: null, send: () => startSession(scope, tool, occurrence) })
          return null
        } catch (error) {
          return refusalOf(error) ?? notStarted[tool]
        }
      },
      /** Changes the session if it is still the one of the space; true once it is saved. */
      change: (session: ActiveSession, action: SessionAction) =>
        run(session, () => changeSession(scope, session.id, action)),
      /** «Повторить» after a write that failed. */
      save: (session: ActiveSession) => run(session, () => saveSession(scope)),
    }
  }, [scope, mutateAsync])
  const { session } = shown ?? {}
  return {
    /** The session with the moment it was told; null without one, or until it is known. */
    shown,
    /**
     * Whether the last write of this session failed. It stands on a pause with all its time, and the next
     * command saves it.
     */
    notSaved:
      session !== undefined &&
      (session.unsaved || (command.isError && command.variables.session === session.id)),
    ...commands,
  }
}

export type FocusSession = ReturnType<typeof useFocusSession>
