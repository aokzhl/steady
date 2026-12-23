import type { TaskLabel } from '@steady/task-sync'
import Hash from 'lucide-react-native/icons/hash'
import X from 'lucide-react-native/icons/x'
import type { PropsWithChildren } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { touchTarget, typography, useColors } from '@/shared/ui/theme'

/** The space after a chip, which the touch target of its × takes too. */
const gap = 6

/**
 * Labels as chips, each with × to take it away unless `onRemove` is null, and `children` after them.
 * The chips are drawn small, but × has the touch target of the platform.
 */
export function LabelChips({
  labels,
  disabled = false,
  onRemove,
  children,
}: PropsWithChildren<{
  labels: readonly TaskLabel[]
  disabled?: boolean
  onRemove: ((label: TaskLabel) => void) | null
}>) {
  const colors = useColors()
  const onMovingChip = useMovingRows()
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
      {labels.map((label) => (
        <View
          key={label.id}
          style={{
            maxWidth: '100%',
            minHeight: onRemove ? touchTarget : undefined,
            flexDirection: 'row',
            alignItems: 'center',
            paddingRight: gap,
            paddingVertical: onRemove ? 0 : gap / 2,
            opacity: disabled ? 0.5 : 1,
          }}
        >
          <View
            style={{
              minHeight: 26,
              flexShrink: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 3,
              paddingLeft: 7,
              paddingRight: onRemove ? 24 : 9,
              borderRadius: 6,
              backgroundColor: colors.secondary,
            }}
          >
            <Hash size={11} color={colors['muted-foreground']} />
            <Text
              numberOfLines={2}
              accessibilityLabel={'Метка: ' + label.name}
              style={{
                flexShrink: 1,
                color: colors.foreground,
                fontSize: typography.label.size - 1,
                fontWeight: '500',
              }}
            >
              {label.name}
            </Text>
          </View>
          {onRemove && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Убрать метку ' + label.name}
              accessibilityState={{ disabled }}
              disabled={disabled}
              testID="remove-label"
              onPress={() =>
                // The next chip moves to the place of this one.
                void onMovingChip(async () => {
                  onRemove(label)
                  return true
                })
              }
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                bottom: 0,
                width: touchTarget,
                alignItems: 'flex-end',
                justifyContent: 'center',
                paddingRight: gap + 6,
              }}
            >
              <X size={12} color={colors['muted-foreground']} />
            </Pressable>
          )}
        </View>
      ))}
      {children}
    </View>
  )
}
