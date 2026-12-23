import { projectWeek, projectWeekLabel, reportNotes } from '@steady/task-sync/time-report'
import BarChart3 from 'lucide-react-native/icons/bar-chart-3'
import { Text, View } from 'react-native'
import { whileStale } from '@/shared/lib/shown-again'
import { Action } from '@/shared/ui/action'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { useReport } from '../model/report'

/** The time a project took this week, under its name, and the way to its report. */
export function ProjectSummary({
  owner,
  opening,
  project,
  today,
  onOpen,
}: {
  owner: string
  opening: number
  /** Its id. */
  project: string
  today: string
  onOpen: () => void
}) {
  const colors = useColors()
  const { report, failed, stale } = useReport(owner, projectWeek(project, today), opening)
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 10,
        rowGap: spacing['space-2'],
        marginTop: spacing['space-2'],
        paddingBottom: spacing['space-2'],
      }}
    >
      <Text
        testID="project-week"
        style={[
          {
            // The line has its height before it is read, so the list under it stays.
            color: colors[failed ? 'destructive' : 'muted-foreground'],
            fontSize: typography.label.size - 1,
            lineHeight: typography.label.lineHeight,
          },
          whileStale(stale),
        ]}
      >
        {failed ? reportNotes.error.title : report ? projectWeekLabel(report) : ' '}
      </Text>
      <Action
        label="Открыть в отчёте"
        icon={BarChart3}
        variant="link"
        testID="open-report"
        onPress={onOpen}
      />
    </View>
  )
}
