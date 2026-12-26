import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import {
  Pressable,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import type { NoticeStore } from '@/shared/lib/notice-store'
import { Swap } from './appear'
import { spacing, touchTarget, useColors } from './theme'

/** How high the mockups draw «Отменить»; its touch target reaches past it. */
const undoHeight = 24

/**
 * The notice at the bottom of a screen or, with `sheet`, of the sheet over it: «Задача создана»
 * with «Отменить». It never takes the focus.
 */
export const NoticeBar = observer(function NoticeBar({
  notice,
  sheet = false,
}: {
  notice: NoticeStore
  sheet?: boolean
}) {
  const colors = useColors()
  const { text, isFailed, isFinal, isPending, undo, isInSheet, setInSheet } = notice
  // Beside «Отменить» the largest text would have room for a letter in a line.
  const stacked = useWindowDimensions().fontScale > 1.6
  useEffect(() => {
    if (!sheet) return
    setInSheet(true)
    return () => setInSheet(false)
  }, [sheet, setInSheet])
  const font = { color: colors['popover-foreground'], fontSize: 12, lineHeight: 18 } as const
  return (
    <Swap id={text === null || isInSheet !== sheet ? null : 'notice'} rises>
      <View
        testID="notice"
        style={{
          maxWidth: 290,
          flexDirection: stacked ? 'column' : 'row',
          alignItems: stacked ? 'flex-start' : 'center',
          gap: stacked ? 0 : 10,
          paddingVertical: 6,
          paddingHorizontal: 10,
          borderWidth: 1,
          borderColor: colors['shell-edge'],
          borderRadius: 10,
          backgroundColor: colors.popover,
          boxShadow: '0 8px 26px #07081055',
        }}
      >
        <Text style={[font, { flexShrink: 1 }]}>{text}</Text>
        {!isFinal && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isPending }}
            testID="notice-undo"
            disabled={isPending}
            onPress={() => void undo()}
            hitSlop={(touchTarget - undoHeight) / 2}
            style={({ pressed }) => ({
              minHeight: undoHeight,
              justifyContent: 'center',
              paddingHorizontal: spacing['space-2'],
              borderRadius: 8,
              backgroundColor: pressed ? colors.accent : 'transparent',
              opacity: isPending ? 0.5 : 1,
            })}
          >
            <Text style={[font, { fontWeight: '500' }]}>{isFailed ? 'Повторить' : 'Отменить'}</Text>
          </Pressable>
        )}
      </View>
    </Swap>
  )
})

/** The notice in a sheet or a drawer, with the room of `told` only while there is one. */
export const SheetNotice = observer(function SheetNotice({
  notice,
  style,
  told,
}: {
  notice: NoticeStore
  style?: StyleProp<ViewStyle>
  told?: ViewStyle | undefined
}) {
  return (
    <View pointerEvents="box-none" style={[style, notice.text !== null && told]}>
      <NoticeBar notice={notice} sheet />
    </View>
  )
})
