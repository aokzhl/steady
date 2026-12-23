import { useRef, useState, type ReactNode } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { spacing } from './theme'

/**
 * A row of buttons on one line, with `end` at its end: while it does not fit, it is drawn a level
 * tighter, from 0, as it should be, to `levels`, and then takes another line. Its own width decides, so
 * it holds for any screen and any size of text.
 */
export function FittedRow({
  levels,
  contentKey,
  end,
  children,
}: {
  levels: number
  /** Changes with what the row holds, to be fitted anew. */
  contentKey: string
  end: ReactNode
  children: (level: number) => ReactNode
}) {
  const key = contentKey + useWindowDimensions().fontScale
  const [fit, setFit] = useState({ key, level: 0 })
  const level = fit.key === key ? fit.level : 0
  /** How wide the row is, and where its content ends; 0 until this level is laid out. */
  const measured = useRef({ width: 0, right: 0 })
  function check() {
    const { width, right } = measured.current
    if (level === levels || width === 0 || right <= width + 0.5) return
    measured.current.right = 0
    setFit({ key, level: level + 1 })
  }
  return (
    <View
      testID="fitted-row"
      onLayout={({ nativeEvent: { layout } }) => {
        const resized = measured.current.width !== layout.width
        measured.current.width = layout.width
        if (resized && level > 0) setFit({ key, level: 0 })
        else check()
      }}
      style={{
        flex: 1,
        flexDirection: 'row',
        flexWrap: level === levels ? 'wrap' : 'nowrap',
        alignItems: 'center',
        gap: spacing[level === 0 ? 'space-2' : 'space-1'],
      }}
    >
      {children(level)}
      <View
        testID="fitted-row-end"
        onLayout={({ nativeEvent: { layout } }) => {
          measured.current.right = layout.x + layout.width
          check()
        }}
        style={{ marginLeft: 'auto' }}
      >
        {end}
      </View>
    </View>
  )
}
