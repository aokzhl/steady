import type { ReactNode } from 'react'
import { BarChart3, Check, CircleAlert, History, SearchX } from 'lucide-react'
import {
  byToolLabel,
  durationLabel,
  emptyReport,
  markLabel,
  reportNotes,
  sessionLabel,
  sessionRestLabel,
} from '@steady/task-sync/time-report'
import { ResultDeliveryNote } from '@/modules/focus'
import type { ReportPlace, TimeReport } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Segments } from '@/shared/ui/segments'

const views = [
  { value: 'summary', name: 'Сводка' },
  { value: 'timeline', name: 'Хронология' },
] as const
type ReportCardProps = {
  /** Null when it could not be read. */
  report: TimeReport | null
  /** Whether it is still the one of the period before. */
  reading: boolean
  view: ReportPlace['view']
  today: string
  onView: (view: ReportPlace['view']) => void
  /** «Сбросить фильтр»: every tool counts again. */
  onAllTools: () => void
  onRetry: () => void
}

/** The active time of a period with «Сводка» or «Хронология» of it, or why there is nothing. */
export function ReportCard({
  report,
  reading,
  view,
  today,
  onView,
  onAllTools,
  onRetry,
}: ReportCardProps) {
  if (!report)
    return (
      <div className="report-card">
        <ReportNote kind="error">
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            Повторить
          </Button>
        </ReportNote>
      </div>
    )
  const empty = emptyReport(report, view)
  return (
    <section className="report-card" aria-label="Активное время" aria-busy={reading}>
      <h2>
        <BarChart3 aria-hidden /> Активное время
      </h2>
      <p className="report-stats">
        <strong>{durationLabel(report.seconds)}</strong>
        <span>Полные помодоро · {report.fullPomodoros}</span>
      </p>
      <div>
        <Segments label="Вид отчёта" options={views} value={view} onChange={onView} />
      </div>
      {empty ? (
        <ReportNote kind={empty}>
          {empty === 'filter' && (
            <Button type="button" variant="secondary" size="sm" onClick={onAllTools}>
              Сбросить фильтр
            </Button>
          )}
        </ReportNote>
      ) : view === 'summary' ? (
        <Summary report={report} />
      ) : (
        <Timeline report={report} today={today} />
      )}
    </section>
  )
}

const noteIcons = { history: History, period: BarChart3, filter: SearchX, error: CircleAlert }

function ReportNote({ kind, children }: { kind: keyof typeof reportNotes; children?: ReactNode }) {
  const { title, hint } = reportNotes[kind]
  const Icon = noteIcons[kind]
  const isError = kind === 'error'
  return (
    <div
      className="report-empty"
      data-error={isError || undefined}
      role={isError ? 'alert' : 'status'}
    >
      <Icon aria-hidden />
      <div>
        <strong>{title}</strong>
        <p>{hint}</p>
      </div>
      {children}
    </div>
  )
}

/** The title of a task, with the one of its parent before it. */
function TaskTitle({ title, parent }: { title: string | null; parent: string | null }) {
  const name = title ?? 'Без задачи'
  return (
    <span className="report-title" title={parent === null ? name : `${parent} › ${name}`}>
      {parent !== null && <span className="text-muted-foreground">{parent} › </span>}
      {name}
    </span>
  )
}

function Summary({ report }: { report: TimeReport }) {
  return (
    <ul className="report-rows" aria-label="Сводка по задачам">
      {report.rows.map((row) => (
        <li key={row.task ?? 'title ' + row.title}>
          <div className="report-row">
            <TaskTitle title={row.title} parent={row.parent} />
            <strong>{durationLabel(row.seconds)}</strong>
          </div>
          <small className="report-detail">{byToolLabel(row.byTool)}</small>
          <div aria-hidden className="report-progress">
            <i style={{ width: `${row.share * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

function Timeline({ report, today }: { report: TimeReport; today: string }) {
  return (
    <ol className="report-rows" aria-label="Хронология">
      {report.timeline.map((entry) => {
        if (entry.kind === 'mark')
          return (
            <li key={'mark ' + entry.id}>
              <div className="report-row">
                <Check aria-hidden />
                <TaskTitle title={entry.title} parent={entry.parent} />
              </div>
              <p className="report-when">{markLabel(entry, today)}</p>
            </li>
          )
        const rest = sessionRestLabel(entry)
        return (
          <li key={entry.id}>
            <div className="report-row">
              <TaskTitle title={entry.title} parent={entry.parent} />
              <strong>{durationLabel(entry.seconds)}</strong>
            </div>
            <p className="report-when">
              {sessionLabel(entry, today)}
              <ResultDeliveryNote delivery={entry.delivery} />
            </p>
            {rest !== null && <p className="report-detail">{rest}</p>}
          </li>
        )
      })}
    </ol>
  )
}
