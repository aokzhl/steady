import type { ReportGroup, ReportGroupRow, ReportPlace, TimeReport } from '@steady/task-sync'
import { projectLabel } from '@steady/task-sync/project'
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
import type { LucideIcon } from 'lucide-react-native'
import BarChart3 from 'lucide-react-native/icons/bar-chart-3'
import Check from 'lucide-react-native/icons/check'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import History from 'lucide-react-native/icons/history'
import SearchX from 'lucide-react-native/icons/search-x'
import { useState, type PropsWithChildren, type ReactNode } from 'react'
import { ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { ResultNote } from '@/modules/focus'
import { ProjectDot } from '@/modules/projects'
import { Action } from '@/shared/ui/action'
import { Segments } from '@/shared/ui/segments'
import { spacing, surfaceRadius, typography, useColors } from '@/shared/ui/theme'

const views = [
  { value: 'summary', name: 'Сводка' },
  { value: 'timeline', name: 'Хронология' },
] as const

const groupings = reportGroups.map((value) => ({ value, name: reportGroupNames[value] }))

/** How many rows are drawn at a time. */
const portion = 60

function Card({ children }: PropsWithChildren) {
  const colors = useColors()
  return (
    <View
      testID="report-card"
      style={{
        gap: spacing['space-4'],
        padding: spacing['space-4'],
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: surfaceRadius,
        backgroundColor: colors.card,
      }}
    >
      {children}
    </View>
  )
}

/** The active time of a period with «Сводка» or «Хронология» of it, or why there is nothing. */
export function ReportCard({
  report,
  reading,
  view,
  group,
  today,
  onView,
  onGroup,
  onReset,
}: {
  report: TimeReport
  /** Whether it is still the one of the period before. */
  reading: boolean
  view: ReportPlace['view']
  /** What «Сводка» sums the time up by. */
  group: ReportGroup
  today: string
  onView: (view: ReportPlace['view']) => void
  onGroup: (group: ReportGroup) => void
  /** «Сбросить фильтры»: everything counts again. */
  onReset: () => void
}) {
  const colors = useColors()
  const empty = emptyReport(report, view)
  return (
    <View accessibilityState={{ busy: reading }} style={{ opacity: reading ? 0.5 : 1 }}>
      <Card>
        <View style={{ gap: spacing['space-2'] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-2'] }}>
            <BarChart3 size={17} color={colors.primary} />
            <Text
              accessibilityRole="header"
              style={{ color: colors.foreground, fontSize: 15, fontWeight: '500' }}
            >
              Активное время
            </Text>
          </View>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'baseline',
              columnGap: 14,
            }}
          >
            <Text
              testID="report-time"
              maxFontSizeMultiplier={1.6}
              style={{
                color: colors.foreground,
                fontSize: 32,
                lineHeight: 40,
                fontWeight: '700',
                letterSpacing: -1.3,
              }}
            >
              {durationLabel(report.seconds)}
            </Text>
            <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
              Полные помодоро · {report.fullPomodoros}
            </Text>
          </View>
        </View>
        <View style={{ alignItems: 'flex-start' }}>
          <Segments
            label="Вид отчёта"
            options={views}
            value={view}
            testID="report-view"
            maxTextScale={1.6}
            onChange={onView}
          />
          {view === 'summary' && (
            // A larger text scrolls out under the edges of the card.
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ alignSelf: 'stretch', flexGrow: 0, marginHorizontal: -spacing['space-4'] }}
              contentContainerStyle={{ paddingHorizontal: spacing['space-4'] }}
            >
              <Segments
                label="Группировка"
                options={groupings}
                value={group}
                testID="report-group"
                maxTextScale={1.6}
                onChange={onGroup}
              />
            </ScrollView>
          )}
        </View>
        {empty ? (
          <Note kind={empty}>
            {empty === 'filter' && (
              <Action
                label="Сбросить фильтры"
                variant="secondary"
                testID="reset-report"
                onPress={onReset}
              />
            )}
          </Note>
        ) : view === 'summary' ? (
          <Summary rows={report.groups[group]} group={group} />
        ) : (
          <Timeline report={report} today={today} />
        )}
      </Card>
    </View>
  )
}

/** In the place of the report that could not be read. */
export function ReportError({ onRetry }: { onRetry: () => void }) {
  return (
    <Card>
      <Note kind="error">
        <Action label="Повторить" variant="secondary" testID="retry-report" onPress={onRetry} />
      </Note>
    </Card>
  )
}

const noteIcons: Record<keyof typeof reportNotes, LucideIcon> = {
  history: History,
  period: BarChart3,
  filter: SearchX,
  error: CircleAlert,
}

function Note({ kind, children }: { kind: keyof typeof reportNotes; children?: ReactNode }) {
  const colors = useColors()
  const { title, hint } = reportNotes[kind]
  const Icon = noteIcons[kind]
  const failed = kind === 'error'
  return (
    <View testID={'report-' + kind} style={{ flexDirection: 'row', gap: 12, paddingVertical: 10 }}>
      <Icon size={20} color={colors[failed ? 'destructive' : 'muted-foreground']} />
      <View style={{ flex: 1, gap: spacing['space-2'] }}>
        <Text
          {...(failed ? { accessibilityRole: 'alert' as const } : {})}
          style={{
            color: colors[failed ? 'destructive' : 'foreground'],
            fontSize: typography.body.size + 1,
            fontWeight: '600',
          }}
        >
          {title}
        </Text>
        <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
          {hint}
        </Text>
        {children}
      </View>
    </View>
  )
}

/**
 * The title of a task, with the one of its parent before it, and its time at the end; `mark` stands before it
 * all. A subtask under its task is `small`.
 */
function TitleLine({
  title,
  parent,
  time,
  mark = null,
  small = false,
}: {
  title: string | null
  parent: string | null
  time?: string
  mark?: ReactNode
  small?: boolean
}) {
  const colors = useColors()
  const large = useWindowDimensions().fontScale > 1.3
  const text = small ? { fontSize: 13, lineHeight: 18 } : { fontSize: 15, lineHeight: 21 }
  return (
    <View
      style={{
        flexDirection: large ? 'column' : 'row',
        gap: large ? 0 : 10,
      }}
    >
      {mark && <View style={{ height: text.lineHeight, justifyContent: 'center' }}>{mark}</View>}
      <Text style={[text, large ? null : { flex: 1 }, { color: colors.foreground }]}>
        {parent !== null && (
          <Text style={{ color: colors['muted-foreground'] }}>{parent + ' › '}</Text>
        )}
        {title ?? 'Без задачи'}
      </Text>
      {time !== undefined && (
        <Text
          style={[
            text,
            {
              color: colors.foreground,
              fontWeight: small ? '400' : '600',
              textAlign: large ? 'left' : 'right',
              maxWidth: large ? '100%' : '42%',
              fontVariant: ['tabular-nums'],
            },
          ]}
        >
          {time}
        </Text>
      )}
    </View>
  )
}

function Detail({ children }: PropsWithChildren) {
  const colors = useColors()
  return (
    <Text
      style={{
        color: colors['muted-foreground'],
        fontSize: typography.label.size,
        lineHeight: typography.label.lineHeight,
      }}
    >
      {children}
    </Text>
  )
}

/** The rows of a long period, some at a time. */
function Rows<Item>({
  items,
  children,
}: {
  items: readonly Item[]
  children: (item: Item) => ReactNode
}) {
  const [drawn, setDrawn] = useState(portion)
  return (
    <View style={{ gap: spacing['space-4'] }}>
      {items.slice(0, drawn).map(children)}
      {items.length > drawn && (
        <Action
          label="Показать ещё"
          variant="text"
          centered
          testID="more-rows"
          onPress={() => setDrawn(drawn + portion)}
        />
      )}
    </View>
  )
}

const nameOf = ({ title, parent }: { title: string | null; parent: string | null }) =>
  (parent === null ? '' : parent + ' › ') + (title ?? 'Без задачи')

function Summary({ rows, group }: { rows: readonly ReportGroupRow[]; group: ReportGroup }) {
  return <Rows items={rows}>{(row) => <SummaryRow key={row.key} row={row} group={group} />}</Rows>
}

/** A task with its subtasks, a project or a tool: its time, the tools of it and its part of the period. */
function SummaryRow({ row, group }: { row: ReportGroupRow; group: ReportGroup }) {
  const colors = useColors()
  const title = projectLabel({ name: row.title, archived: row.project?.archived ?? false })
  // The row of a tool is named after it already.
  const byTool = group === 'tools' ? null : byToolLabel(row.byTool)
  return (
    <View style={{ gap: spacing['space-2'] }}>
      <View
        accessible
        accessibilityLabel={[title, durationLabel(row.seconds), byTool]
          .filter((part) => part !== null)
          .join(', ')}
        testID="report-row"
        style={{ gap: 3 }}
      >
        <TitleLine
          title={title}
          parent={null}
          time={durationLabel(row.seconds)}
          mark={row.project && <ProjectDot color={row.project.color} />}
        />
        {byTool !== null && <Detail>{byTool}</Detail>}
        <View
          style={{
            height: 4,
            marginTop: 3,
            overflow: 'hidden',
            borderRadius: 2,
            backgroundColor: colors.secondary,
          }}
        >
          <View
            style={{
              width: `${row.share * 100}%`,
              height: '100%',
              borderRadius: 2,
              backgroundColor: colors.primary,
            }}
          />
        </View>
      </View>
      {row.children.map((child) => (
        <View
          key={child.task ?? 'title ' + child.title}
          accessible
          accessibilityLabel={[
            nameOf({ title: child.title, parent: row.title }),
            durationLabel(child.seconds),
            byToolLabel(child.byTool),
          ].join(', ')}
          testID="report-subtask"
          style={{
            gap: 2,
            marginLeft: 18,
            paddingLeft: 10,
            borderLeftWidth: 2,
            borderLeftColor: colors.border,
          }}
        >
          <TitleLine title={child.title} parent={null} time={durationLabel(child.seconds)} small />
          <Detail>{byToolLabel(child.byTool)}</Detail>
        </View>
      ))}
    </View>
  )
}

function Timeline({ report, today }: { report: TimeReport; today: string }) {
  const colors = useColors()
  return (
    <Rows items={report.timeline}>
      {(entry) => {
        if (entry.kind === 'mark') {
          const when = markLabel(entry, today)
          return (
            <View
              key={'mark ' + entry.id}
              accessible
              accessibilityLabel={nameOf(entry) + ', ' + when}
              testID="report-mark"
              style={{ gap: 3 }}
            >
              <TitleLine
                title={entry.title}
                parent={entry.parent}
                mark={<Check size={16} color={colors.primary} />}
              />
              <Detail>{when}</Detail>
            </View>
          )
        }
        const rest = sessionRestLabel(entry)
        return (
          <View key={entry.id} accessible testID="report-session" style={{ gap: 3 }}>
            <TitleLine
              title={entry.title}
              parent={entry.parent}
              time={durationLabel(entry.seconds)}
            />
            <Detail>
              {sessionLabel(entry, today)}
              <ResultNote delivery={entry.delivery} />
            </Detail>
            {rest !== null && <Detail>{rest}</Detail>}
          </View>
        )
      }}
    </Rows>
  )
}
