import { deliveryNote } from '@steady/task-sync/delivery-note'
import { activeTimeLabel, timeToolName } from '@steady/task-sync/time-results'
import { Text, View } from 'react-native'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { useTaskResults } from '../model/time-results'

/**
 * «История фокуса» of a task (`taskId`): what the time tools counted for it, the latest first; nothing
 * without results.
 */
export function FocusHistory({
  owner,
  task,
  opening,
}: {
  owner: string
  task: string
  opening: number
}) {
  const colors = useColors()
  const results = useTaskResults(owner, task, opening)
  if (results.length === 0) return null
  const line = {
    fontSize: typography.caption.size,
    lineHeight: typography.caption.lineHeight,
    color: colors['muted-foreground'],
  }
  return (
    <View
      style={{
        gap: spacing['space-2'],
        paddingTop: spacing['space-4'],
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: colors.foreground, fontSize: typography.label.size, fontWeight: '600' }}
      >
        История фокуса
      </Text>
      {results.map((result) => {
        const tool = timeToolName(result.tool)
        const time = activeTimeLabel(result)
        const refused =
          result.refused && deliveryNote({ state: 'rejected', reason: result.refused })
        return (
          <View
            key={result.id}
            accessible
            accessibilityLabel={[tool, refused, time].filter(Boolean).join(', ')}
            testID="focus-result"
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              gap: spacing['space-2'],
              paddingVertical: 2,
            }}
          >
            <Text style={[line, { flexShrink: 1 }]}>
              {tool}
              {refused && <Text style={{ color: colors.destructive }}>{' · ' + refused}</Text>}
            </Text>
            <Text style={[line, { fontVariant: ['tabular-nums'] }]}>{time}</Text>
          </View>
        )
      })}
    </View>
  )
}
