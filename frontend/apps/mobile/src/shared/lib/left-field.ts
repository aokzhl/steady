import { useRef } from 'react'

/**
 * For a field that keeps what is typed once the user leaves it: `keep` writes it, or tells why it
 * could not. The keyboard of Android may give its text only after the field lost the focus, and that
 * text must not stand there as if it were kept. The field calls `entered` with the focus, `left`
 * without it and `typed` after each change.
 */
export function useLeftField(keep: () => void) {
  const away = useRef(false)
  return {
    entered() {
      away.current = false
    },
    left() {
      away.current = true
      keep()
    },
    typed() {
      if (away.current) keep()
    },
  }
}
