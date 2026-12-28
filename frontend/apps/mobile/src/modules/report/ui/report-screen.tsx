import { noReportFilter, reportRangeLabel, workingReport } from '@steady/task-sync/time-report'
import { firstView } from '@steady/task-sync/view-state'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import { observer } from 'mobx-react-lite'
import { useEffect, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { PendingResults } from '@/modules/focus'
import type { PhoneStore } from '@/modules/space'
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

const periods = [
  { value: 'day', name: 'День' },
  { value: 'week', name: 'Неделя' },
  { value: 'month', name: 'Месяц' },
] as const

/** What the report needs of the open space. */
type ReportSpace = {
  readonly owner: string
  readonly stores: Pick<PhoneStore, 'place' | 'projects' | 'labels' | 'today'>
  /** Counts the openings of its file: the report is read anew with each. */
  readonly opening: number
  /** Opens the file anew. */
  readonly retry: () => Promise<void>
}

/**
 * «Отчёт»: what the time tools counted in a day, a week or a month. `space` is null while there are no tasks
 * to show, which `children` tells about; `covered` is how high the bar of the modules stands over it.
 */
export const ReportScreen = observer(function ReportScreen({
  space,
  covered,
  children,
  ...props
}: Omit<ReportProps, 'space'> & { space: ReportSpace | null; covered: number }) {
  return (
    <ScreenContent covered={covered}>
      {space ? (
        <Report {...props} space={space}>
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
})

type ReportProps = {
  space: ReportSpace
  /** Another module led here, until `onFollowed`: the report shows from its start. */
  isRequested: boolean
  onFollowed: () => void
  onSignIn: () => void
  children?: ReactNode
}

const Report = observer(function Report({
  space: { owner, opening, retry, stores },
  isRequested,
  onFollowed,
  onSignIn,
  children,
}: ReportProps) {
  const { toStart } = useScreenScroll()
  useEffect(() => {
    if (!isRequested) return
    toStart()
    // It is for once: the effects run again each time the module is shown.
    onFollowed()
  }, [isRequested, toStart, onFollowed])
  const { today } = stores
  const kept = (stores.place.view ?? firstView).report
  const onMove = stores.place.moveReport
  const projects = stores.projects.data
  const labels = stores.labels.data
  const colors = useColors()
  // Until the projects and the labels are read none of the chosen ones is taken for a deleted one.
  const place = projects && labels ? workingReport(kept, projects, labels) : kept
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
        <ReportError onRetry={() => void retry()} />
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
})
