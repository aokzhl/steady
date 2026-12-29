import { Fragment } from 'react'
import { ArrowRight, CircleAlert } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { ProposedSettings, ProposedTimer, SessionTool } from '@steady/task-sync'
import { projectLabel } from '@steady/task-sync/project'
import { settingsRows } from '@steady/task-sync/proposal'
import { planLabel } from '@steady/task-sync/time-session'
import { ProjectDot } from '@/modules/projects'
import { useProjects } from '@/modules/space'

/** The session that keeps the tools busy, for a card that starts another one. */
export type BusySession = { tool: SessionTool; title: string | null }

type TimerBodyProps = {
  timer: ProposedTimer
  /** Null when nothing is in the way. */
  busy: BusySession | null
}

/** What a time tool is for, and what a pomodoro starts with. */
export const TimerBody = observer(function TimerBody({ timer, busy }: TimerBodyProps) {
  const { task, title, plan } = timer
  const project = useProjects().find(timer.project)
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
                  <ProjectDot project={project} />
                  {project ? projectLabel(project) : 'Входящие'}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
})

/** «Было → стало» of each setting. */
export const SettingsBody = ({ settings }: { settings: ProposedSettings }) => (
  <dl className="assistant-changes">
    {settingsRows(settings).map(({ label, before, after }) => (
      <Fragment key={label}>
        <dt>{label}</dt>
        <dd>
          {before !== null && (
            <>
              <s>{before}</s>
              <ArrowRight aria-label="станет" />
            </>
          )}
          <span>{after}</span>
        </dd>
      </Fragment>
    ))}
  </dl>
)
