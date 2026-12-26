import { useRef, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { noFilter, withLabel } from '@steady/task-sync/list-filter'
import {
  inboxProject,
  noReportFilter,
  reportProjectLabel,
  reportRangeLabel,
  workingReport,
} from '@steady/task-sync/time-report'
import { timeToolName } from '@steady/task-sync/time-results'
import { LabelFilter } from '@/modules/labels'
import { ProjectDot } from '@/modules/projects'
import type { ProjectListItem, ReportPlace, SessionTool, TaskLabel } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Segments } from '@/shared/ui/segments'
import { keptReportDay, nextReport, shownReport, useReport } from '../model/report'
import { ReportCard } from './report-card'

type Placed = {
  /** Where the user is in the report. */
  place: ReportPlace
  today: string
  onMove: (change: Partial<ReportPlace>) => void
}

/** The period of the report with the arrows to the ones beside it; `aside` is what stands at its end. */
export const ReportHeading = ({ place, today, onMove, aside }: Placed & { aside?: ReactNode }) => {
  const { period } = place
  const { day, current } = shownReport(place, today)
  const go = (count: 1 | -1) => onMove({ day: nextReport({ period, day }, count, today) })
  return (
    <header className="calendar-heading report-heading">
      <div>
        <div className="report-range">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Предыдущий период"
            onClick={() => go(-1)}
          >
            <ChevronLeft />
          </Button>
          <p className="meta-line" aria-live="polite">
            {reportRangeLabel(period, day, today)}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Следующий период"
            onClick={() => go(1)}
          >
            <ChevronRight />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            // It keeps the focus once it has brought the user back.
            className="aria-disabled:opacity-50"
            aria-disabled={current || undefined}
            onClick={() => current || onMove({ day: null })}
          >
            Сегодня
          </Button>
        </div>
        <h1>Отчёт</h1>
      </div>
      {aside}
    </header>
  )
}

const periods = [
  { value: 'day', name: 'День' },
  { value: 'week', name: 'Неделя' },
  { value: 'month', name: 'Месяц' },
] as const
/** Radix menus take only strings for the values of their items. */
const allTools = 'all'
const tools: readonly SessionTool[] = ['pomodoro', 'stopwatch']
const toolLabel = (tool: SessionTool | null) => (tool ? timeToolName(tool) : 'Все инструменты')

/** The archived projects come last. */
const inOrder = (projects: readonly ProjectListItem[]) => [
  ...projects.filter(({ archived }) => !archived),
  ...projects.filter(({ archived }) => archived),
]
/** `null` as a value of the menu: every project. */
const allProjects = 'all'

type ReportWorkspaceProps = Placed & {
  scope: string
  opening: number
  /** Every project of the space, archived ones too, null until they are read, and every label. */
  projects: readonly ProjectListItem[] | null
  labels: readonly TaskLabel[]
  /** Reads the space anew after it could not be read. */
  onRetry: () => void
}

/** «Отчёт»: what the time tools counted in the period, by tasks or in the order of time. */
export const ReportWorkspace = ({
  scope,
  opening,
  projects: known,
  labels,
  place,
  today,
  onMove,
  onRetry,
}: ReportWorkspaceProps) => {
  const projects = known ?? []
  const { period, view, group, tool, match } = place
  // What is chosen and not there any more narrows nothing, and comes back with it.
  const shown = workingReport(place, projects, labels)
  const { day } = shownReport(place, today)
  const { report, of, reading, failed } = useReport(
    { scope, opening },
    { period, day, tool, match, project: place.project, labels: place.labels },
  )
  const chosenProject = useRef<HTMLButtonElement>(null)
  const project = projects.find(({ id }) => id === shown.project) ?? null
  // The chosen one has no name until the projects are read.
  const isNamed = known !== null || place.project === null
  const projectName = isNamed ? reportProjectLabel(shown.project, projects) : '\u00a0'
  return (
    <>
      <div className="report-filters">
        <Segments
          label="Период"
          options={periods}
          value={period}
          onChange={(period) => onMove({ period, day: keptReportDay(period, day, today) })}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={chosenProject}
              type="button"
              variant="outline"
              size="sm"
              className="report-project"
              aria-label={'Проект отчёта: ' + projectName}
            >
              {project && <ProjectDot project={project} />}
              <span className="truncate">{projectName}</span>
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-72">
            <DropdownMenuRadioGroup
              value={shown.project ?? allProjects}
              onValueChange={(value) => onMove({ project: value === allProjects ? null : value })}
            >
              <DropdownMenuRadioItem value={allProjects}>Все проекты</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value={inboxProject}>Входящие</DropdownMenuRadioItem>
              {inOrder(projects).map((each) => (
                <DropdownMenuRadioItem key={each.id} value={each.id}>
                  <ProjectDot project={each} />
                  <span className="truncate">{each.name}</span>
                  {each.archived && (
                    <span className="flex-none text-muted-foreground">в архиве</span>
                  )}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <LabelFilter
          large
          chosen={shown.labels}
          match={match}
          labels={labels}
          onToggle={(label) =>
            onMove({ labels: withLabel({ ...noFilter, labels: place.labels }, label).labels })
          }
          onMatch={(match) => onMove({ match })}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={'Инструмент отчёта: ' + toolLabel(tool)}
            >
              {toolLabel(tool)}
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              value={tool ?? allTools}
              onValueChange={(value) =>
                onMove({ tool: tools.find((each) => each === value) ?? null })
              }
            >
              {[null, ...tools].map((each) => (
                <DropdownMenuRadioItem key={each ?? allTools} value={each ?? allTools}>
                  {toolLabel(each)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {(failed || report) && (
        <ReportCard
          report={failed ? null : report}
          of={of}
          reading={reading}
          view={view}
          group={group}
          today={today}
          onView={(view) => onMove({ view })}
          onGroup={(group) => onMove({ group })}
          onResetFilters={() => {
            // The button goes with the empty state.
            chosenProject.current?.focus()
            onMove(noReportFilter)
          }}
          onRetry={onRetry}
        />
      )}
    </>
  )
}
