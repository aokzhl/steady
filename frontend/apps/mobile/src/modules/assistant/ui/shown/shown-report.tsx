import type { ShownResult } from '@steady/stores/assistant'
import { reportDaysTitle } from '@steady/task-sync/time-report'
import { observer } from 'mobx-react-lite'
import { Text, useWindowDimensions, View } from 'react-native'
import { useSpace } from '@/modules/space'
import { useColors } from '@/shared/ui/theme'
import { Card, cardPadding, CardTitle } from '../card'
import { largeLetters, told } from '../chat-text'

type ShownReportProps = Pick<Extract<ShownResult, { kind: 'report' }>, 'report'>

/** The time the Assistant has counted: the whole of it and the rows, each beside the longest one. */
export const ShownReport = observer(function ShownReport({ report }: ShownReportProps) {
  const colors = useColors()
  // Beside the time large letters would leave the title a few in a line.
  const isLarge = useWindowDimensions().fontScale > largeLetters
  const { today } = useSpace()
  const { from, through, time, rows, more } = report
  const longest = Math.max(...rows.map(({ seconds }) => seconds))
  return (
    <Card testID="shown-report">
      <CardTitle size={time}>{'Фокус, ' + reportDaysTitle(from, through, today)}</CardTitle>
      <View style={{ gap: 11, paddingTop: 8, paddingBottom: 14, paddingHorizontal: cardPadding }}>
        {rows.map((row, index) => (
          <View key={index} accessible accessibilityLabel={`${row.title}, ${row.time}`}>
            <View style={{ flexDirection: isLarge ? 'column' : 'row', columnGap: 12 }}>
              <Text style={{ ...told, flexGrow: 1, flexShrink: 1, color: colors.foreground }}>
                {row.title}
              </Text>
              <Text
                style={{
                  ...told,
                  color: colors.foreground,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {row.time}
              </Text>
            </View>
            <View
              style={{
                width: `${(row.seconds / longest) * 100}%`,
                height: 5,
                marginTop: 5,
                borderRadius: 3,
                backgroundColor: colors.primary,
              }}
            />
          </View>
        ))}
        {more > 0 && (
          <Text style={{ ...told, color: colors['muted-foreground'] }}>
            Ещё строк: {more}. Все – в «Отчёте»
          </Text>
        )}
      </View>
    </Card>
  )
})
