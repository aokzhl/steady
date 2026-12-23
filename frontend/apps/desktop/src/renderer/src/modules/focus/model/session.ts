import { useMutation } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { refusalOf } from '@steady/task-sync/task-refusal'
import {
  changeSession,
  onSystemResumed,
  startStopwatch,
  watchSession,
  type ActiveSession,
  type SessionChange,
} from '@/shared/api'
import { shownAt, type ShownSession } from './elapsed'

type Command = { failure: string; send: () => Promise<void>; session: string | null }

/**
 * The session of a time tool in the space of `scope`, live from its local file, with its commands. It
 * changes with the session and not as its time goes on: `elapsedMs` tells the time. A new `opening` of
 * the space watches it anew.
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
        if (read) setShown(read.session && shownAt(read.session, performance.now()))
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
    const change = (session: ActiveSession, name: SessionChange) =>
      mutateAsync({
        failure: 'Не удалось сохранить сессию. Повторите попытку.',
        send: () => changeSession(scope, session.id, name),
        session: session.id,
      }).then(
        () => true,
        () => false,
      )
    return {
      /** Starts the stopwatch for an occurrence; null once it runs, else why it does not. */
      async startStopwatch(occurrence: string): Promise<string | null> {
        const failure = 'Не удалось запустить секундомер. Повторите попытку.'
        try {
          await mutateAsync({
            failure,
            send: () => startStopwatch(scope, occurrence),
            session: null,
          })
          return null
        } catch (error) {
          return refusalOf(error) ?? failure
        }
      },
      /** Changes the session if it is still the one of the space; true once it is saved. */
      change,
    }
  }, [scope, mutateAsync])
  const failed = command.isError ? command.variables : null
  return {
    /** The session with the moment it was told; null without one, or until it is known. */
    shown,
    /** Why the last change of this session was not saved; the session goes on as it was. */
    failure: failed && failed.session === shown?.session.id ? failed.failure : null,
    ...commands,
  }
}

export type FocusSession = ReturnType<typeof useFocusSession>
