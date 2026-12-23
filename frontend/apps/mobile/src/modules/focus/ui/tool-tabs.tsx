import type { SessionTool } from '@steady/task-sync'
import { timeToolName } from '@steady/task-sync/time-results'
import Clock3 from 'lucide-react-native/icons/clock-3'
import Timer from 'lucide-react-native/icons/timer'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import { touchTarget, useColors } from '@/shared/ui/theme'

const tools = [
  { tool: 'pomodoro', icon: Timer },
  { tool: 'stopwatch', icon: Clock3 },
] as const satisfies { tool: SessionTool; icon: unknown }[]

/** The tools of «Фокус», one of them chosen. While a session goes on they only tell which it is of. */
export function ToolTabs({
  value,
  locked,
  onChange,
}: {
  value: SessionTool
  locked: boolean
  onChange: (tool: SessionTool) => void
}) {
  const colors = useColors()
  const stacked = useWindowDimensions().fontScale > 1.3
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Инструменты времени"
      style={{
        width: '100%',
        maxWidth: 312,
        flexDirection: stacked ? 'column' : 'row',
        padding: 4,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 14,
        backgroundColor: colors.card,
      }}
    >
      {tools.map(({ tool, icon: Icon }) => {
        const chosen = tool === value
        const color = colors[chosen ? 'primary' : 'muted-foreground']
        return (
          <Pressable
            key={tool}
            accessibilityRole="tab"
            accessibilityLabel={timeToolName(tool)}
            accessibilityState={{ selected: chosen, disabled: locked }}
            testID={'tool-' + tool}
            disabled={locked}
            onPress={() => {
              if (!chosen) onChange(tool)
            }}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => ({
              flexGrow: 1,
              flexBasis: stacked ? 'auto' : 0,
              minHeight: touchTarget - 8,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              borderRadius: 10,
              backgroundColor: chosen ? colors.active : pressed ? colors.accent : 'transparent',
              opacity: locked && !chosen ? 0.5 : 1,
            })}
          >
            <Icon size={17} color={color} />
            <Text style={{ color, fontSize: 13, fontWeight: '500' }}>{timeToolName(tool)}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}
