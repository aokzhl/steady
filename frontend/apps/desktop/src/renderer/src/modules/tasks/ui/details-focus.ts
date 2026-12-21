import { useLayoutEffect, useRef, useState } from 'react'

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
