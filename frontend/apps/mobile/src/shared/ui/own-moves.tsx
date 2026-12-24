import {
  createContext,
  use,
  useEffect,
  useRef,
  type PropsWithChildren,
  type RefObject,
} from 'react'
import { View, type HostInstance } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'

/** A part of the content of a sheet, from its start, in points. */
export type Area = { from: number; to: number }

type Sheet = {
  /** What the content scrolls in, and how far it is scrolled. */
  viewport: RefObject<HostInstance | null>
  scrolled: SharedValue<number>
  area: SharedValue<Area | null>
}

export const SheetContext = createContext<Sheet | null>(null)

/** What moves under the finger by itself, as the wheel of a time: the finger does not pull the sheet there. */
export function OwnMoves({ children }: PropsWithChildren) {
  const sheet = use(SheetContext)
  const part = useRef<HostInstance>(null)
  useEffect(() => () => sheet?.area.set(null), [sheet])
  return (
    <View
      ref={part}
      collapsable={false}
      onLayout={() => {
        const viewport = sheet?.viewport.current
        if (!viewport) return
        part.current?.measureLayout(viewport, (_x, y, _width, height) => {
          const from = y + sheet.scrolled.get()
          sheet.area.set({ from, to: from + height })
        })
      }}
    >
      {children}
    </View>
  )
}
