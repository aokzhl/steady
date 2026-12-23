import type { ReportPlace, TimeReport } from '@steady/task-sync'
import {
  byToolLabel,
  durationLabel,
  emptyReport,
  markLabel,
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
import { Text, useWindowDimensions, View } from 'react-native'
import { ResultNote } from '@/modules/focus'
import { Action } from '@/shared/ui/action'
import { Segments } from '@/shared/ui/segments'
import { spacing, surfaceRadius, typography, useColors } from '@/shared/ui/theme'

const views = [
  { value: 'summary', name: 'Сводка' },
  { value: 'timeline', name: 'Хронология' },
] as const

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
  today,
  onView,
  onAllTools,
}: {
  report: TimeReport
  /** Whether it is still the one of the period before. */
  reading: boolean
  view: ReportPlace['view']
  today: string
  onView: (view: ReportPlace['view']) => void
  /** «Сбросить фильтр»: every tool counts again. */
  onAllTools: () => void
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
        <View style={{ alignSelf: 'flex-start' }}>
          <Segments
            label="Вид отчёта"
            options={views}
            value={view}
            testID="report-view"
            maxTextScale={1.6}
            onChange={onView}
          />
        </View>
        {empty ? (
          <Note kind={empty}>
            {empty === 'filter' && (
              <Action
                label="Сбросить фильтр"
                variant="secondary"
                testID="all-tools"
                onPress={onAllTools}
              />
            )}
          </Note>
        ) : view === 'summary' ? (
          <Summary report={report} />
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

/** The title of a task, with the one of its parent before it, and its time at the end. */
function TitleLine({
  title,
  parent,
  time,
  done = false,
}: {
  title: string | null
  parent: string | null
  time?: string
  done?: boolean
}) {
  const colors = useColors()
  const large = useWindowDimensions().fontScale > 1.3
  const text = { fontSize: 15, lineHeight: 21 } as const
  return (
    <View
      style={{
        flexDirection: large ? 'column' : 'row',
        gap: large ? 0 : 10,
      }}
    >
      {done && <Check size={16} color={colors.primary} style={{ marginTop: 3 }} />}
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
              fontWeight: '600',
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

function Summary({ report }: { report: TimeReport }) {
  const colors = useColors()
  return (
    <Rows items={report.rows}>
      {(row) => (
        <View
          key={row.task ?? 'title ' + row.title}
          accessible
          accessibilityLabel={[
            nameOf(row),
            durationLabel(row.seconds),
            byToolLabel(row.byTool),
          ].join(', ')}
          testID="report-row"
          style={{ gap: 3 }}
        >
          <TitleLine {...row} time={durationLabel(row.seconds)} />
          <Detail>{byToolLabel(row.byTool)}</Detail>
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
      )}
    </Rows>
  )
}

function Timeline({ report, today }: { report: TimeReport; today: string }) {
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
              <TitleLine title={entry.title} parent={entry.parent} done />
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
