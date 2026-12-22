import { useCallback, useEffect, useRef, useState } from 'react'
import { firstView } from '@steady/task-sync/view-state'
import { readViewState, saveViewState, type ViewState } from '@/shared/api'

/**
 * The place the user is at in the space of `scope`: the one they left it at, read once, then
 * every change of it, saved at once. Null until it is read. A place that cannot be read or saved
 * does not get in the way: the window opens Today, and what was not saved goes along with the
 * next change or `restore`.
 */
export function useViewState(scope: string) {
  const [view, setView] = useState<ViewState | null>(null)
  /** Whether the stored place was read. */
  const known = useRef(false)
  /** What the user changed and the file does not hold yet. */
  const unsaved = useRef<Partial<ViewState>>({})

  const save = useCallback(() => {
    const saving = unsaved.current
    if (Object.keys(saving).length === 0) return
    saveViewState(scope, saving).then(
      () => {
        if (unsaved.current === saving) unsaved.current = {}
      },
      () => {},
    )
  }, [scope])

  /** Reads the stored place if it is not known yet; what the user changed meanwhile stays. */
  const restore = useCallback((): Promise<void> => {
    if (known.current) {
      save()
      return Promise.resolve()
    }
    return readViewState(scope).then(
      (stored) => {
        if (known.current) return
        known.current = true
        setView({ ...stored, ...unsaved.current })
        save()
      },
      // The list reports a file that cannot be read; «Повторить» restores the place as well.
      () => setView((shown) => shown ?? firstView),
    )
  }, [scope, save])

  useEffect(() => void restore(), [restore])

  function move(change: Partial<ViewState>) {
    setView((shown) => ({ ...(shown ?? firstView), ...change }))
    unsaved.current = { ...unsaved.current, ...change }
    // A place still being read must not come back older than a change saved meanwhile: the change
    // is saved once the place is known.
    if (known.current) save()
    else void restore()
  }

  return { view, restore, move }
}
