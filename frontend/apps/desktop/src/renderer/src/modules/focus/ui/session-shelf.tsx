import { Timer } from 'lucide-react'
import { sessionStatus, sessionTitle } from '@steady/task-sync/time-session'
import { moving } from '@/shared/lib/motion'
import type { FocusSession } from '../model/session'
import { SaveError, SessionActions } from './session-actions'
import { SessionTime } from './session-time'
import { TimeAdjustment } from './time-adjustment'

const rises = moving({
  to: { opacity: '0', translate: '0 42px' },
  motion: '--motion-sheet',
  fade: '--motion-appear',
})

type SessionShelfProps = {
  focus: FocusSession
  /** Opens «Фокус». */
  onOpen: () => void
  /** Takes the focus, which goes with the buttons of a session that ended. */
  onStopped: () => void
}

/** The session at the bottom of the window, whatever module is open; nothing without one. */
export function SessionShelf({ focus, onOpen, onStopped }: SessionShelfProps) {
  const { shown } = focus
  if (!shown) return null
  const title = sessionTitle(shown.session)
  return (
    <section ref={rises} aria-label="Активная сессия фокуса" className="focus-shelf">
      <button type="button" className="focus-owner" title={title} onClick={onOpen}>
        <Timer aria-hidden />
        <span>
          <strong>{title}</strong>
          <small>{sessionStatus(shown.session)}</small>
        </span>
      </button>
      <SessionTime shown={shown} className="focus-shelf-time" />
      <TimeAdjustment focus={focus} shown={shown} />
      <SaveError focus={focus} shown={shown} compact />
      <SessionActions focus={focus} shown={shown} compact onStopped={onStopped} />
    </section>
  )
}
