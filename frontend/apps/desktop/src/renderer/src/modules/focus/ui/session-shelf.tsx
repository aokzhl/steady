import { Pause, Play, Square, Timer } from 'lucide-react'
import { timeToolName } from '@steady/task-sync/time-results'
import { sessionTitle } from '@steady/task-sync/time-session'
import { Button } from '@/shared/ui/button'
import type { FocusSession } from '../model/session'
import { SessionTime } from './session-time'

/**
 * The session at the bottom of the window, whatever module is open; nothing without one. `onStopped`
 * takes the focus, which goes with its buttons.
 */
export function SessionShelf({ focus, onStopped }: { focus: FocusSession; onStopped: () => void }) {
  const { shown, failure, change } = focus
  if (!shown) return null
  const { session } = shown
  const title = sessionTitle(session)
  const action = session.running ? 'Пауза' : 'Продолжить'
  return (
    <section aria-label="Активная сессия фокуса" className="focus-shelf">
      <div className="focus-owner" title={title}>
        <Timer aria-hidden />
        <span>
          <strong>{title}</strong>
          <small>{timeToolName(session.tool)}</small>
        </span>
      </div>
      {failure !== null && (
        <p role="alert" className="focus-shelf-failure">
          {failure}
        </p>
      )}
      <SessionTime shown={shown} className="focus-shelf-time" />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        aria-label={action}
        // A double click is one press: the second one would take the first back.
        onClick={(event) =>
          event.detail <= 1 && void change(session, session.running ? 'pause' : 'resume')
        }
      >
        {session.running ? <Pause /> : <Play />}
        <span>{action}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Стоп"
        title="Стоп"
        onClick={async (event) => {
          if (event.detail <= 1 && (await change(session, 'stop'))) onStopped()
        }}
      >
        <Square />
      </Button>
    </section>
  )
}
