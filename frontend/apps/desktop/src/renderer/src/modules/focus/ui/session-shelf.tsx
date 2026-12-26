import { Timer } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { FocusStore } from '@steady/stores'
import { sessionStatus, sessionTitle } from '@steady/task-sync/time-session'
import { moving } from '@/shared/lib/motion'
import { SaveError, SessionActions } from './session-actions'
import { SessionTime } from './session-time'
import { TimeAdjustment } from './time-adjustment'

const rises = moving({
  to: { opacity: '0', translate: '0 42px' },
  motion: '--motion-sheet',
  fade: '--motion-appear',
})

type SessionShelfProps = {
  focus: FocusStore
  /** Opens «Фокус». */
  onOpen: () => void
  /** Takes the focus, which goes with the buttons of a session that ended. */
  onStopped: () => void
}

/** The session at the bottom of the window, whatever module is open; nothing without one. */
export const SessionShelf = observer(function SessionShelf({
  focus: { session },
  onOpen,
  onStopped,
}: SessionShelfProps) {
  if (!session) return null
  const title = sessionTitle(session.data)
  return (
    <section ref={rises} aria-label="Активная сессия фокуса" className="focus-shelf">
      <button type="button" className="focus-owner" title={title} onClick={onOpen}>
        <Timer aria-hidden />
        <span>
          <strong>{title}</strong>
          <small>{sessionStatus(session.data)}</small>
        </span>
      </button>
      <SessionTime session={session} className="focus-shelf-time" />
      <TimeAdjustment session={session} />
      <SaveError session={session} compact />
      <SessionActions session={session} compact onStopped={onStopped} />
    </section>
  )
})
