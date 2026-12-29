import { Fragment } from 'react'
import { CircleAlert } from 'lucide-react'
import type { ProposedSettings, ProposedTimer, SessionTool } from '@steady/task-sync'
import { settingsRows } from '@steady/task-sync/proposal'
import { planLabel } from '@steady/task-sync/time-session'
import { ProjectName } from './project-name'
import { Turned } from './turned'

/** The session that keeps the tools busy, for a card that starts another one. */
export type BusySession = { tool: SessionTool; title: string | null }

type TimerBodyProps = {
  timer: ProposedTimer
  /** Null when nothing is in the way. */
  busy: BusySession | null
}

/** What a time tool is for, and what a pomodoro starts with. */
export const TimerBody = ({ timer, busy }: TimerBodyProps) => {
  const { task, title, plan } = timer
  return (
    <>
      {busy && (
        <p className="assistant-warning">
          <CircleAlert aria-hidden />
          <span>
            Уже идёт {busy.tool === 'pomodoro' ? 'помодоро' : 'секундомер'}{' '}
            {busy.title === null ? 'без задачи' : `«${busy.title}»`}. Остановите эту сессию, чтобы
            начать новую.
          </span>
        </p>
      )}
      <div className="assistant-row">
        <div className="assistant-row-body">
          <span className="assistant-row-title">{title ?? 'Без задачи'}</span>
          {(plan || task !== null) && (
            <div className="assistant-row-meta">
              {plan && <span>{planLabel(plan)}</span>}
              {task !== null && (
                <span>
                  <ProjectName project={timer.project} />
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

/** «Было → стало» of each setting. */
export const SettingsBody = ({ settings }: { settings: ProposedSettings }) => (
  <ChangedRows rows={settingsRows(settings)} />
)

type ChangedRowsProps = {
  /** `before` is null where nothing is replaced, or it is not known. */
  rows: readonly { label: string; before: string | null; after: string }[]
}

export const ChangedRows = ({ rows }: ChangedRowsProps) => (
  <dl className="assistant-changes">
    {rows.map(({ label, before, after }) => (
      <Fragment key={label}>
        <dt>{label}</dt>
        <dd>
          {before === null ? (
            <span>{after}</span>
          ) : (
            <Turned was={before} now={<span>{after}</span>} />
          )}
        </dd>
      </Fragment>
    ))}
  </dl>
)
