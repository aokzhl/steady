import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Hash from 'lucide-react-native/icons/hash'
import { Pressable, Text, View } from 'react-native'
import { segmentHeight } from '@/shared/ui/segments'
import { spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'

/** The chip «Метки», which names the chosen ones and opens `LabelFilterSheet`. */
export function LabelsChip({ chosen, onPress }: { chosen: string | null; onPress: () => void }) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={chosen === null ? 'Фильтр по меткам' : 'Фильтр по меткам: ' + chosen}
      accessibilityHint="Открывает выбор меток"
      testID="label-filter"
      onPress={onPress}
      style={{ maxWidth: 280, minHeight: touchTarget, justifyContent: 'center' }}
    >
      {({ pressed }) => (
        <View
          style={{
            minHeight: segmentHeight,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing['space-1'],
            paddingHorizontal: 11,
            borderWidth: 1,
            borderColor: chosen === null ? colors.border : 'transparent',
            borderRadius: 10,
            backgroundColor: pressed
              ? colors.accent
              : chosen === null
                ? 'transparent'
                : colors.card,
            boxShadow: chosen === null ? undefined : `0 1px 2px ${colors['shadow-color']}2E`,
          }}
        >
          <Hash size={12} color={colors['muted-foreground']} />
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: chosen === null ? colors['muted-foreground'] : colors.foreground,
              fontSize: typography.label.size - 0.5,
              fontWeight: '500',
            }}
          >
            {chosen ?? 'Метки'}
          </Text>
          <ChevronDown size={12} color={colors['muted-foreground']} />
        </View>
      )}
    </Pressable>
  )
}
