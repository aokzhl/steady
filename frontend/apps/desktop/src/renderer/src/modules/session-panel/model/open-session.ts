import { useEffect, useMemo, useState } from 'react'
import { notStarted, type FocusSession, type ShownSession } from '@/modules/focus'
import { panelApi } from '@/shared/panel-api'

const done = (sent: Promise<void>) =>
  sent.then(
    () => true,
    () => false,
  )

/**
 * The session of the space that is open in Steady, live from main, with its commands. `shown` is null without
 * one; `open` tells whether there is a space at all, null until it is known.
 */
export function useOpenSession() {
  const [read, setRead] = useState<{ open: boolean; shown: ShownSession | null } | null>(null)
  useEffect(
    () =>
      panelApi.watchSession((next) =>
        setRead({
          open: next !== null,
          shown: next?.session
            ? { session: next.session, at: performance.now() - next.passed }
            : null,
        }),
      ),
    [],
  )
  const commands = useMemo(
    () => ({
      /** Null once it runs, else why it does not. */
      start: (tool: 'pomodoro' | 'stopwatch') =>
        panelApi.start(tool).then(
          () => null,
          () => notStarted[tool],
        ),
      change: ((session, action) =>
        done(panelApi.change(session.id, action))) as FocusSession['change'],
      adjust: ((session, minutes) =>
        done(panelApi.adjust(session.id, minutes))) as FocusSession['adjust'],
      save: () => done(panelApi.save()),
    }),
    [],
  )
  return { open: read?.open ?? null, shown: read?.shown ?? null, ...commands }
}
export type OpenSession = ReturnType<typeof useOpenSession>
