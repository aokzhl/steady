import type { ViewState } from '@steady/task-sync'
import { useCallback, useEffect, useRef, useState } from 'react'
import { tasksFor } from '../service/task-spaces'

/** The place is not a task: a failure with it shows nowhere on the screen. */
const report = (error: unknown) => console.error('Steady last place', error)

/**
 * The parts of the last place in the space of `owner` that a screen keeps, as `partOf` picks them: as
 * the user left them, read once, then as they choose, kept at once. Null until they are read. A place
 * that cannot be read or kept does not get in the way: `first` shows, and what was not kept goes along
 * with the next choice or `restore`. `partOf` and `first` stay the same ones.
 */
export function useLastPlace<Place extends Partial<ViewState>>(
  owner: string,
  partOf: (view: ViewState) => Place,
  first: Place,
) {
  const [place, setPlace] = useState<Place | null>(null)
  /** Whether the kept place was read. */
  const known = useRef(false)
  /** The place the user chose and the file does not hold yet, a new object with each choice. */
  const unsaved = useRef<Place | null>(null)

  const save = useCallback(() => {
    const saving = unsaved.current
    if (saving === null) return
    void Promise.resolve()
      .then(() => tasksFor(owner).saveViewState(saving))
      .then(() => {
        if (unsaved.current === saving) unsaved.current = null
      }, report)
  }, [owner])

  /** Reads the kept place if it is not known yet; one the user chose meanwhile stays. */
  const restore = useCallback(async () => {
    if (known.current) return save()
    try {
      const kept = partOf(await tasksFor(owner).readViewState())
      if (known.current) return
      known.current = true
      setPlace(unsaved.current ?? kept)
      save()
    } catch (error) {
      report(error)
      // The screen tells that the file cannot be read; «Повторить» restores the place as well.
      setPlace((shown) => shown ?? first)
    }
  }, [owner, partOf, first, save])

  useEffect(() => void restore(), [restore])

  const keep = useCallback(
    (next: Place) => {
      setPlace(next)
      unsaved.current = next
      // While the kept place is not known, this one is saved only after it was read.
      void restore()
    },
    [restore],
  )
  return { place, restore, keep }
}
