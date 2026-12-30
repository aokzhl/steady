import { createContext, use, useCallback, useRef, type RefObject } from 'react'
import type {
  HostInstance,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
} from 'react-native'

/** Scrolls a part of the content into the space the keyboard leaves. */
export type Reveal = (part: RefObject<HostInstance | null>) => void

export const RevealContext = createContext<Reveal>(() => {})

/**
 * Brings a part of the sheet or the screen around into view, as a field that moved down under the
 * keyboard: iOS scrolls to a field neither when it takes the focus nor when it moves.
 */
export const useReveal = () => use(RevealContext)

const margin = 12

/**
 * Scrolls `content` inside `viewport` so that a part of it stands clear of the edges, and of the
 * `covered` points at its end that something stands over. `scrolled` tells how far the content is scrolled
 * where the UI thread follows that; else it takes `onScroll`. Without `glides` the content is there at once.
 */
export function useContentReveal(
  content: RefObject<ScrollViewInstance | null>,
  {
    covered = 0,
    scrolled,
    glides = true,
  }: { covered?: number; scrolled?: { readonly value: number }; glides?: boolean } = {},
) {
  const viewport = useRef<HostInstance>(null)
  const offset = useRef(0)
  const reveal = useCallback<Reveal>(
    (part) =>
      part.current?.measureInWindow((_x, y, _width, height) =>
        viewport.current?.measureInWindow((_left, top, _across, room) => {
          // Of what does not fit the system shows the caret itself.
          if (height + margin > room - covered) return
          const below = y + height + margin - (top + room - covered)
          const above = top + margin - y
          if (below <= 0 && above <= 0) return
          const from = scrolled ? scrolled.value : offset.current
          const next = from + (below > 0 ? below : -above)
          content.current?.scrollTo({ y: Math.max(0, next), animated: glides })
        }),
      ),
    [content, covered, scrolled, glides],
  )
  return {
    viewport,
    reveal,
    /** How far the content is scrolled. */
    offset,
    onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
      offset.current = nativeEvent.contentOffset.y
    },
  }
}
