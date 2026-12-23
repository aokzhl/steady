import type { ListContext, ListFilter, ViewState } from '@steady/task-sync'
import { noFilter, openedFilter } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { withExpanded } from '@steady/task-sync/subtask'
import { firstView } from '@steady/task-sync/view-state'
import { useCallback, useEffect, useRef, useState } from 'react'
import { tasksFor } from '@/modules/task-space'

/** The open list, what narrows it, as the user chose it, and the tasks whose subtasks show. */
export type Place = Pick<ViewState, 'list' | 'filter' | 'expanded'>

const readPlace = async (owner: string): Promise<Place> => {
  const { list, filter, expanded } = await tasksFor(owner).readViewState()
  return { list, filter, expanded }
}
const keepPlace = async (owner: string, place: Place) => tasksFor(owner).saveViewState(place)

/** The last list is not a task: a failure with it shows nowhere on the screen. */
const report = (error: unknown) => console.error('Steady last list', error)

/**
 * The list on screen in the space of `owner` with its filter and the subtasks it shows: as the user
 * left them, read once, then as they choose, kept at once. Null until they are read. A place that cannot be
 * read or kept does not get in the way: Today opens, and what was not kept goes along with the next
 * choice or `restore`.
 */
export function useLastList(owner: string) {
  const [place, setPlace] = useState<Place | null>(null)
  /** Whether the kept place was read. */
  const known = useRef(false)
  /** The place the user chose and the file does not hold yet, a new object with each choice. */
  const unsaved = useRef<Place | null>(null)

  const save = useCallback(() => {
    const saving = unsaved.current
    if (saving === null) return
    keepPlace(owner, saving).then(() => {
      if (unsaved.current === saving) unsaved.current = null
    }, report)
  }, [owner])

  /** Reads the kept place if it is not known yet; one the user chose meanwhile stays. */
  const restore = useCallback(async () => {
    if (known.current) return save()
    try {
      const kept = await readPlace(owner)
      if (known.current) return
      known.current = true
      setPlace(unsaved.current ?? kept)
      save()
    } catch (error) {
      report(error)
      // The screen tells that the file cannot be read; «Повторить» restores the list as well.
      setPlace((shown) => shown ?? { list: firstView.list, filter: noFilter, expanded: [] })
    }
  }, [owner, save])

  useEffect(() => void restore(), [restore])

  function keep(next: Place) {
    setPlace(next)
    unsaved.current = next
    // While the kept place is not known, this one is saved only after it was read.
    void restore()
  }

  return {
    place,
    restore,
    /**
     * Opens a list with `filter`, else with what stays of the one on screen, see `openedFilter`, and
     * the subtasks of `parent` (`taskId`) shown.
     */
    show(list: ListContext, filter?: ListFilter, parent?: string) {
      const expanded = place?.expanded ?? []
      keep({
        // The context of a project may be a new object of the list on screen, which is watched already.
        list: place !== null && listKey(place.list) === listKey(list) ? place.list : list,
        filter: filter ?? openedFilter(list, place?.filter ?? noFilter),
        expanded: parent === undefined ? expanded : withExpanded(expanded, parent, true),
      })
    },
    /** Narrows the list on screen. */
    narrow(filter: ListFilter) {
      if (place !== null) keep({ ...place, filter })
    },
    /** Shows the subtasks of a task (`taskId`) under it, or hides them, in every list. */
    expand(task: string, shown: boolean) {
      if (place !== null) keep({ ...place, expanded: withExpanded(place.expanded, task, shown) })
    },
  }
}
