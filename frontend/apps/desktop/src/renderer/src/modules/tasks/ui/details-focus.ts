import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/**
 * Where the user works with the selected task. A wide window always shows its details beside
 * the list; a narrower one shows them in place of the list while the user works in them.
 * Opening the details moves the focus to their schedule chip, leaving them returns it to the
 * row that opened them.
 */
export function useDetailsFocus() {
  const [inDetails, setInDetails] = useState(false)
  const [focusRequest, setFocusRequest] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  // The last request the chip took: details of another task, as after changing the list, mount
  // without taking the focus again.
  const taken = useRef(0)
  const takeFocus = useCallback((request: number) => {
    if (request <= taken.current) return false
    taken.current = request
    return true
  }, [])
  useLayoutEffect(() => {
    if (!inDetails && restoreFocus.current) {
      trigger.current?.focus()
      restoreFocus.current = false
    }
  }, [inDetails])
  return {
    inDetails,
    focusRequest,
    /** The title button of the selected row. */
    trigger,
    /** Whether the chip should take the focus for `request`; each request is taken once. */
    takeFocus,
    open() {
      setInDetails(true)
      setFocusRequest((request) => request + 1)
    },
    /** The focus entered the details, by the row or directly. */
    enter: () => setInDetails(true),
    leave() {
      restoreFocus.current = true
      setInDetails(false)
    },
  }
}
