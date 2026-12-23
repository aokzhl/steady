import { useRef, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { reportRangeLabel } from '@steady/task-sync/time-report'
import { timeToolName } from '@steady/task-sync/time-results'
import type { ReportPlace, SessionTool } from '@/shared/api'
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
export function ReportHeading({ place, today, onMove, aside }: Placed & { aside?: ReactNode }) {
  const { period, tool } = place
  const { day, current } = shownReport(place, today)
  const go = (count: 1 | -1) => onMove({ day: nextReport({ period, day, tool }, count, today) })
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

type ReportWorkspaceProps = Placed & {
  scope: string
  opening: number
  /** Reads the space anew after it could not be read. */
  onRetry: () => void
}

/** «Отчёт»: what the time tools counted in the period, by tasks or in the order of time. */
export function ReportWorkspace({
  scope,
  opening,
  place,
  today,
  onMove,
  onRetry,
}: ReportWorkspaceProps) {
  const { period, view, tool } = place
  const { day } = shownReport(place, today)
  const { report, reading, failed } = useReport({ scope, opening }, { period, day, tool })
  const chosenTool = useRef<HTMLButtonElement>(null)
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
              ref={chosenTool}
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
          reading={reading}
          view={view}
          today={today}
          onView={(view) => onMove({ view })}
          onAllTools={() => {
            // The button goes with the empty state.
            chosenTool.current?.focus()
            onMove({ tool: null })
          }}
          onRetry={onRetry}
        />
      )}
    </>
  )
}
