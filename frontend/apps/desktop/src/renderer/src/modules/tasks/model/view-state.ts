import { useCallback, useEffect, useRef, useState } from 'react'
import { readViewState, saveViewState, type ViewState } from '@/shared/api'

/** The place of the first run, and of a window without tasks to keep one for. */
export const firstView: ViewState = {
  module: 'tasks',
  list: 'today',
  occurrence: null,
  sidebarHidden: false,
}

/**
 * The place the user is at in the space of `scope`: the one they left it at, read once, then
 * every change of it, saved at once. Null until it is read. A place that cannot be read or saved
 * does not get in the way: the window opens Today, and a change that was not saved goes along
 * with the next one.
 */
export function useViewState(scope: string) {
  const [view, setView] = useState<ViewState | null>(null)
  /** Whether the shown place is the user's: restored, or changed by them since. */
  const settled = useRef(false)
  const unsaved = useRef<Partial<ViewState>>({})

  /** Shows the stored place unless the shown one is the user's already. */
  const restore = useCallback((): Promise<void> => {
    if (settled.current) return Promise.resolve()
    return readViewState(scope).then(
      (stored) => {
        if (settled.current) return
        settled.current = true
        setView(stored)
      },
      // The list reports a file that cannot be read; «Повторить» restores the place as well.
      () => setView((shown) => shown ?? firstView),
    )
  }, [scope])

  useEffect(() => void restore(), [restore])

  function move(change: Partial<ViewState>) {
    settled.current = true
    setView((shown) => ({ ...(shown ?? firstView), ...change }))
    const saving = { ...unsaved.current, ...change }
    unsaved.current = saving
    saveViewState(scope, saving).then(
      () => {
        if (unsaved.current === saving) unsaved.current = {}
      },
      () => {},
    )
  }

  return { view, restore, move }
}
