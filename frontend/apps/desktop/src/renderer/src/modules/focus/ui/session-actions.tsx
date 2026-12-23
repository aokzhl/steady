import { CircleAlert, Coffee, Pause, Play, Square, type LucideIcon } from 'lucide-react'
import { sessionActionLabels, sessionActions } from '@steady/task-sync/time-session'
import type { SessionAction } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import type { FocusSession, ShownSession } from '../model/session'

const icons: Record<SessionAction, LucideIcon> = {
  pause: Pause,
  resume: Play,
  startBreak: Play,
  startNextInterval: Play,
  takeBreak: Coffee,
  backToWork: Coffee,
  skipBreak: Coffee,
  stop: Square,
}

type SessionActionsProps = {
  focus: Pick<FocusSession, 'change' | 'save'>
  shown: ShownSession
  /** Only these of its actions. */
  only?: readonly SessionAction[]
  /** In the shelf there are only the main action and «Стоп». */
  compact?: boolean
  /** Takes the focus, which goes with the buttons of a session that ended. */
  onStopped: () => void
}

/** What there is to do with the session. Each button keeps its place and the focus as its action changes. */
export function SessionActions({
  focus,
  shown,
  only,
  compact = false,
  onStopped,
}: SessionActionsProps) {
  const { session } = shown
  const actions = only ?? sessionActions(session)
  const shownActions = compact
    ? actions.filter((action, index) => index === 0 || action === 'stop')
    : actions
  return (
    <div className="focus-actions">
      {shownActions.map((action, index) => {
        const Icon = icons[action]
        const label = sessionActionLabels[action]
        const main = index === 0 && action !== 'stop'
        const iconOnly = compact && action === 'stop'
        return (
          <Button
            key={action === 'stop' ? 'stop' : index}
            type="button"
            variant={main ? (compact ? 'secondary' : 'default') : 'ghost'}
            size={iconOnly ? 'icon-sm' : 'sm'}
            aria-label={label}
            title={iconOnly ? label : undefined}
            // A double click is one press: the second one would take the first back.
            onClick={async (event) => {
              if (event.detail > 1) return
              const done = await focus.change(session, action)
              if (done && (action === 'stop' || action === 'skipBreak')) onStopped()
            }}
          >
            <Icon />
            {!iconOnly && <span>{label}</span>}
          </Button>
        )
      })}
    </div>
  )
}

/** The session could not be written: it stands on a pause with its time until it is. */
export function SaveError({
  focus,
  shown,
  compact = false,
}: Omit<SessionActionsProps, 'onStopped' | 'only'>) {
  if (!shown.session.unsaved) return null
  return (
    <div role="alert" className="save-error" data-compact={compact || undefined}>
      <CircleAlert aria-hidden />
      <span>Не удалось сохранить сессию{!compact && '. Повторите попытку.'}</span>
      <Button type="button" size="sm" variant="secondary" onClick={() => void focus.save()}>
        Повторить
      </Button>
    </div>
  )
}
