import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/**
 * Where the user works with the selected task. A wide window always shows its details beside
 * the list; a narrower one shows them in place of the list while the user works in them.
 * Opening the details moves the focus to their schedule chip, leaving them returns it to the
 * row that opened them. A task that leaves the list, as after «Выполнить» in «Входящие», takes
 * its details with it: the user is back in the list, on the row selected now if the focus was
 * in the details. Choosing a list, also the current one, leaves the details for it: `visit`
 * counts the choices. Without that row, as of a subtask a filter leaves out, the focus goes to
 * `focusList`.
 */
export function useDetailsFocus(selectedId: string | null, visit: number, focusList: () => void) {
  /** The task whose details the user works in. */
  const [detailsOf, setDetailsOf] = useState<string | null>(null)
  const [seenVisit, setSeenVisit] = useState(visit)
  const [focusRequest, setFocusRequest] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  /** Whether the focus is inside the details, so it goes away with them. */
  const focusInside = useRef(false)
  // The last request the chip took: details of another task, as after changing the list, mount
  // without taking the focus again.
  const taken = useRef(0)
  const takeFocus = useCallback((request: number) => {
    if (request <= taken.current) return false
    taken.current = request
    return true
  }, [])
  // Another task is selected now: its details stay closed, also when this one comes back.
  if (detailsOf !== null && (detailsOf !== selectedId || visit !== seenVisit)) setDetailsOf(null)
  if (visit !== seenVisit) setSeenVisit(visit)
  const inDetails = detailsOf !== null && detailsOf === selectedId
  const wasInDetails = useRef(false)
  useLayoutEffect(() => {
    if (wasInDetails.current && !inDetails) {
      if (restoreFocus.current || focusInside.current) {
        if (trigger.current) trigger.current.focus()
        else focusList()
      }
      restoreFocus.current = false
      focusInside.current = false
    }
    wasInDetails.current = inDetails
  }, [inDetails, focusList])
  return {
    inDetails,
    focusRequest,
    /** The title button of the selected row. */
    trigger,
    /** Whether the chip should take the focus for `request`; each request is taken once. */
    takeFocus,
    /** Opens the details of `id`, which the same click selects. */
    open: useCallback((id: string) => {
      setDetailsOf(id)
      setFocusRequest((request) => request + 1)
    }, []),
    /** The focus entered the details, by the row or directly. */
    enter() {
      focusInside.current = true
      setDetailsOf(selectedId)
    },
    /** The focus left the details for the list or a menu; the details stay as they are. */
    exit() {
      focusInside.current = false
    },
    /** Closes the details for the list or the new task, which take the focus themselves. */
    close() {
      setDetailsOf(null)
    },
    leave() {
      restoreFocus.current = true
      setDetailsOf(null)
    },
  }
}
