import type { ReportPlace, SessionTool, ViewState } from '@steady/task-sync'
import { reportRangeLabel } from '@steady/task-sync/time-report'
import { timeToolName } from '@steady/task-sync/time-results'
import { firstView } from '@steady/task-sync/view-state'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import { useEffect, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { PendingResults } from '@/modules/focus'
import { useLastPlace } from '@/modules/task-space'
import { whileStale } from '@/shared/lib/shown-again'
import { Action } from '@/shared/ui/action'
import { IconButton } from '@/shared/ui/icon-button'
import { ScreenContent, ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
import { Segments } from '@/shared/ui/segments'
import { Select } from '@/shared/ui/select'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { keptReportDay, nextReport, shownReport, useReport } from '../model/report'
import { ReportCard, ReportError } from './report-card'

type Place = Pick<ViewState, 'report'>
const placeOf = ({ report }: ViewState): Place => ({ report })
const first = placeOf(firstView)

const periods = [
  { value: 'day', name: 'День' },
  { value: 'week', name: 'Неделя' },
  { value: 'month', name: 'Месяц' },
] as const
const tools: readonly (SessionTool | null)[] = [null, 'pomodoro', 'stopwatch']
const toolLabel = (tool: SessionTool | null) => (tool ? timeToolName(tool) : 'Все инструменты')

/**
 * «Отчёт»: what the time tools counted in a day, a week or a month. `space` is null while there are no tasks
 * to show, which `children` tells about; `covered` is how high the bar of the modules stands over it.
 */
export function ReportScreen({
  space,
  requested,
  onFollowed,
  today,
  covered,
  onSignIn,
  children,
}: {
  space: { owner: string; opening: number; retry: () => void } | null
  /** The place another module led to, until `onFollowed`. */
  requested: ReportPlace | null
  onFollowed: () => void
  today: string
  covered: number
  onSignIn: () => void
  children?: ReactNode
}) {
  return (
    <ScreenContent covered={covered}>
      {space ? (
        <Report
          key={space.owner}
          {...space}
          requested={requested}
          onFollowed={onFollowed}
          today={today}
          onSignIn={onSignIn}
        >
          {children}
        </Report>
      ) : (
        <>
          <ScreenHeading title="Отчёт" />
          {children}
        </>
      )}
    </ScreenContent>
  )
}

function Report({
  owner,
  opening,
  retry,
  requested,
  onFollowed,
  today,
  onSignIn,
  children,
}: {
  owner: string
  opening: number
  retry: () => void
  /** The place another module led to, until `onFollowed`. */
  requested: ReportPlace | null
  onFollowed: () => void
  today: string
  onSignIn: () => void
  children?: ReactNode
}) {
  const { place, keep, restore } = useLastPlace(owner, placeOf, first)
  const { toStart } = useScreenScroll()
  // The file could not be read before it was opened anew.
  useEffect(() => void restore(), [restore, opening])
  useEffect(() => {
    if (requested === null) return
    keep({ report: requested })
    toStart()
    // It is for once: the effects run again each time the module is shown.
    onFollowed()
  }, [requested, keep, toStart, onFollowed])
  if (place === null) return null
  return (
    <ShownReport
      owner={owner}
      opening={opening}
      place={place.report}
      today={today}
      onMove={(change) => keep({ report: { ...place.report, ...change } })}
      onSignIn={onSignIn}
      onRetry={retry}
    >
      {children}
    </ShownReport>
  )
}

function ShownReport({
  owner,
  opening,
  place,
  today,
  onMove,
  onSignIn,
  onRetry,
  children,
}: {
  owner: string
  opening: number
  place: ReportPlace
  today: string
  onMove: (change: Partial<ReportPlace>) => void
  onSignIn: () => void
  /** Opens the file anew. */
  onRetry: () => void
  children?: ReactNode
}) {
  const colors = useColors()
  const { period, view, tool } = place
  const { day, current } = shownReport(place, today)
  const { report, reading, failed, stale } = useReport(owner, { period, day, tool }, opening)
  const go = (count: 1 | -1) => onMove({ day: nextReport({ period, day }, count, today) })
  return (
    <>
      <View>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            // The arrow is drawn at the edge of the content, and its touch target is larger.
            marginLeft: -spacing['space-3'],
          }}
        >
          <IconButton
            label="Предыдущий период"
            icon={ChevronLeft}
            iconSize={16}
            testID="report-before"
            onPress={() => go(-1)}
          />
          <Text
            testID="report-range"
            maxFontSizeMultiplier={1.6}
            accessibilityLiveRegion="polite"
            style={{
              color: colors['muted-foreground'],
              fontSize: typography.label.size,
              fontWeight: '500',
            }}
          >
            {reportRangeLabel(period, day, today)}
          </Text>
          <IconButton
            label="Следующий период"
            icon={ChevronRight}
            iconSize={16}
            testID="report-after"
            onPress={() => go(1)}
          />
          <Action
            label="Сегодня"
            accessibilityLabel="Вернуться к сегодняшнему дню"
            variant="secondary"
            centered
            room="narrow"
            testID="report-today"
            disabled={current}
            onPress={() => onMove({ day: null })}
          />
        </View>
        <ScreenHeading title="Отчёт" />
      </View>
      {children}
      <PendingResults owner={owner} opening={opening} onSignIn={onSignIn} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <Segments
          label="Период"
          options={periods}
          value={period}
          testID="report-period"
          maxTextScale={1.6}
          onChange={(next) => onMove({ period: next, day: keptReportDay(next, day, today) })}
        />
        <View style={{ flexGrow: 1, minWidth: 176, maxWidth: 260 }}>
          <Select
            label="Инструмент отчёта"
            hint="Открывает список инструментов"
            value={tool}
            valueText={toolLabel(tool)}
            choices={tools.map((each) => ({ value: each, label: toolLabel(each) }))}
            testID="report-tool"
            onChange={(next) => onMove({ tool: next })}
          />
        </View>
      </View>
      {failed ? (
        <ReportError onRetry={onRetry} />
      ) : (
        report && (
          <View style={whileStale(stale)}>
            <ReportCard
              // Another view or period begins with its first rows.
              key={[view, period, day, tool].join()}
              report={report}
              reading={reading}
              view={view}
              today={today}
              onView={(next) => onMove({ view: next })}
              onAllTools={() => onMove({ tool: null })}
            />
          </View>
        )
      )}
    </>
  )
}
