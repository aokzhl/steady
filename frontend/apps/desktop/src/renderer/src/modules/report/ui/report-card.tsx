import type { ReactNode } from 'react'
import { BarChart3, Check, CircleAlert, History, SearchX } from 'lucide-react'
import {
  byToolLabel,
  durationLabel,
  emptyReport,
  markLabel,
  reportGroupNames,
  reportGroups,
  reportNotes,
  sessionLabel,
  sessionRestLabel,
} from '@steady/task-sync/time-report'
import { projectLabel } from '@steady/task-sync/project'
import { ResultDeliveryNote } from '@/modules/focus'
import { ProjectDot } from '@/modules/projects'
import type { ReportPlace, TimeReport } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Swap } from '@/shared/ui/motion'
import { Segments } from '@/shared/ui/segments'

const views = [
  { value: 'summary', name: 'Сводка' },
  { value: 'timeline', name: 'Хронология' },
] as const
const groups = reportGroups.map((value) => ({ value, name: reportGroupNames[value] }))
const summaryNames: Record<ReportPlace['group'], string> = {
  tasks: 'Сводка по задачам',
  projects: 'Сводка по проектам',
  tools: 'Сводка по инструментам',
}

type ReportCardProps = {
  /** Null when it could not be read. */
  report: TimeReport | null
  /** The period and the filter it is of, as a key. */
  of: string
  /** Whether it is still the one of the period before. */
  reading: boolean
  view: ReportPlace['view']
  /** What the rows of «Сводка» are of. */
  group: ReportPlace['group']
  today: string
  onView: (view: ReportPlace['view']) => void
  onGroup: (group: ReportPlace['group']) => void
  /** «Сбросить фильтры»: everything of the period counts again. */
  onResetFilters: () => void
  onRetry: () => void
}

/** The active time of a period with «Сводка» or «Хронология» of it, or why there is nothing. */
export function ReportCard({
  report,
  of,
  reading,
  view,
  group,
  today,
  onView,
  onGroup,
  onResetFilters,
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
      <Swap of={of}>
        <p className="report-stats">
          <strong>{durationLabel(report.seconds)}</strong>
          <span>Полные помодоро · {report.fullPomodoros}</span>
        </p>
      </Swap>
      <div className="report-views">
        <Segments label="Вид отчёта" options={views} value={view} onChange={onView} />
        {view === 'summary' && (
          <Segments label="Группировка" options={groups} value={group} onChange={onGroup} />
        )}
      </div>
      <Swap of={[of, view, group].join()}>
        {empty ? (
          <ReportNote kind={empty}>
            {empty === 'filter' && (
              <Button type="button" variant="secondary" size="sm" onClick={onResetFilters}>
                Сбросить фильтры
              </Button>
            )}
          </ReportNote>
        ) : view === 'summary' ? (
          <Summary report={report} group={group} />
        ) : (
          <Timeline report={report} today={today} />
        )}
      </Swap>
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

/** The rows of a group; the subtasks stand under their task, which has their time already. */
function Summary({ report, group }: { report: TimeReport; group: ReportPlace['group'] }) {
  return (
    <ul className="report-rows" aria-label={summaryNames[group]}>
      {report.groups[group].map((row) => (
        <li key={row.key}>
          <div className="report-row">
            {row.project && <ProjectDot project={row.project} />}
            <span className="report-title" title={row.title}>
              {row.project ? projectLabel({ ...row.project, name: row.title }) : row.title}
            </span>
            <strong>{durationLabel(row.seconds)}</strong>
          </div>
          {group !== 'tools' && <small className="report-detail">{byToolLabel(row.byTool)}</small>}
          <div aria-hidden className="report-progress">
            <i style={{ width: `${row.share * 100}%` }} />
          </div>
          {row.children.length > 0 && (
            <ul className="report-children" aria-label={'Подзадачи: ' + row.title}>
              {row.children.map((child) => (
                <li key={child.task}>
                  <div className="report-row">
                    <span className="report-title" title={child.title ?? undefined}>
                      {child.title}
                    </span>
                    <span>{durationLabel(child.seconds)}</span>
                  </div>
                  <small className="report-detail">{byToolLabel(child.byTool)}</small>
                </li>
              ))}
            </ul>
          )}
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
