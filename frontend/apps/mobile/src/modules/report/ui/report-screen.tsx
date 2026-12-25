import type { LabelListItem, ProjectListItem, ReportPlace, ViewState } from '@steady/task-sync'
import { noReportFilter, reportRangeLabel, workingReport } from '@steady/task-sync/time-report'
import { firstView } from '@steady/task-sync/view-state'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import { useEffect, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { PendingResults } from '@/modules/focus'
import { useLastPlace } from '@/modules/task-space'
import { whileStale } from '@/shared/lib/shown-again'
import { Action } from '@/shared/ui/action'
import { Appear } from '@/shared/ui/appear'
import { IconButton } from '@/shared/ui/icon-button'
import { ScreenContent, ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
import { Segments } from '@/shared/ui/segments'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { keptReportDay, nextReport, shownReport, useReport } from '../model/report'
import { ReportCard, ReportError } from './report-card'
import { ReportFilters } from './report-filters'

type Place = Pick<ViewState, 'report'>
const placeOf = ({ report }: ViewState): Place => ({ report })
const first = placeOf(firstView)

const periods = [
  { value: 'day', name: 'День' },
  { value: 'week', name: 'Неделя' },
  { value: 'month', name: 'Месяц' },
] as const

type Space = {
  owner: string
  opening: number
  /** Opens the file anew. */
  retry: () => void
  /** Null until they are read. */
  projects: { all: readonly ProjectListItem[] | null }
  labels: { all: readonly LabelListItem[] | null }
}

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
  space: Space | null
  /** What of the place another module led to, until `onFollowed`; the rest stays as it was. */
  requested: Partial<ReportPlace> | null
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
          space={space}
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
  space,
  requested,
  onFollowed,
  today,
  onSignIn,
  children,
}: {
  space: Space
  requested: Partial<ReportPlace> | null
  onFollowed: () => void
  today: string
  onSignIn: () => void
  children?: ReactNode
}) {
  const { owner, opening } = space
  const { place, keep, restore } = useLastPlace(owner, placeOf, first)
  const { toStart } = useScreenScroll()
  // The file could not be read before it was opened anew.
  useEffect(() => void restore(), [restore, opening])
  useEffect(() => {
    if (requested === null || place === null) return
    keep({ report: { ...place.report, ...requested } })
    toStart()
    // It is for once: the effects run again each time the module is shown.
    onFollowed()
  }, [requested, place, keep, toStart, onFollowed])
  if (place === null) return null
  return (
    <ShownReport
      space={space}
      place={place.report}
      today={today}
      onMove={(change) => keep({ report: { ...place.report, ...change } })}
      onSignIn={onSignIn}
    >
      {children}
    </ShownReport>
  )
}

function ShownReport({
  space: { owner, opening, retry, projects, labels },
  place: kept,
  today,
  onMove,
  onSignIn,
  children,
}: {
  space: Space
  place: ReportPlace
  today: string
  onMove: (change: Partial<ReportPlace>) => void
  onSignIn: () => void
  children?: ReactNode
}) {
  const colors = useColors()
  // Until the projects and the labels are read none of the chosen ones is taken for a deleted one.
  const place = projects.all && labels.all ? workingReport(kept, projects.all, labels.all) : kept
  const { period, view, group, tool, project, match } = place
  const { day, current } = shownReport(place, today)
  const { report, shown, reading, failed, stale } = useReport(
    owner,
    { period, day, tool, project, labels: place.labels, match },
    opening,
  )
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
        <ReportFilters
          place={place}
          kept={kept}
          projects={projects}
          labels={labels}
          onChange={onMove}
        />
      </View>
      {failed ? (
        <ReportError onRetry={retry} />
      ) : (
        report && (
          <View style={whileStale(stale)}>
            {/* Another view, grouping or period begins with its first rows. */}
            <Appear key={[view, group, shown].join(' ')}>
              <ReportCard
                report={report}
                reading={reading}
                view={view}
                group={group}
                today={today}
                onView={(next) => onMove({ view: next })}
                onGroup={(next) => onMove({ group: next })}
                onReset={() => onMove(noReportFilter)}
              />
            </Appear>
          </View>
        )
      )}
    </>
  )
}
