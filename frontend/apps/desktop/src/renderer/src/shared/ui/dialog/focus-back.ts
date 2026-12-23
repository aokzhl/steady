import { useState } from 'react'

/**
 * For the `onCloseAutoFocus` of a dialog without a trigger of its own, which would lose the focus: it goes
 * back to what had it as the dialog was mounted, or to what `to` tells.
 */
export function useFocusBack(to?: () => HTMLElement | null) {
  const [from] = useState(() => document.activeElement)
  return (event: Event) => {
    event.preventDefault()
    const back = to ? to() : from
    if (back instanceof HTMLElement && back.isConnected) back.focus()
  }
}
