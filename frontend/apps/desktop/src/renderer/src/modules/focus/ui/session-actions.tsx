import { CircleAlert, Coffee, Pause, Play, Square, type LucideIcon } from 'lucide-react'
import type { Session } from '@steady/stores'
import { sessionActionLabels, sessionActions } from '@steady/task-sync/time-session'
import type { SessionAction } from '@/shared/api'
import { Button } from '@/shared/ui/button'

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
  session: Session
  /** Only these of its actions. */
  only?: readonly SessionAction[]
  /** In the shelf there are only the main action and «Стоп». */
  compact?: boolean
  /** Takes the focus, which goes with the buttons of a session that ended. */
  onStopped: () => void
}

/** What there is to do with the session. Each button keeps its place and the focus as its action changes. */
export const SessionActions = ({
  session,
  only,
  compact = false,
  onStopped,
}: SessionActionsProps) => {
  const actions = only ?? sessionActions(session.data)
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
              const done = await session.change(action)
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
export const SaveError = ({
  session,
  compact = false,
}: Pick<SessionActionsProps, 'session' | 'compact'>) => {
  if (!session.data.unsaved) return null
  return (
    <div role="alert" className="save-error" data-compact={compact || undefined}>
      <CircleAlert aria-hidden />
      <span>Не удалось сохранить сессию{!compact && '. Повторите попытку.'}</span>
      <Button type="button" size="sm" variant="secondary" onClick={() => void session.save()}>
        Повторить
      </Button>
    </div>
  )
}
