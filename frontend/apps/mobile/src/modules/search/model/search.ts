import type { SearchResults, TaskSearch } from '@steady/task-sync'
import { useEffect, useRef, useState } from 'react'
import { tasksFor, watchSpace } from '@/modules/task-space'

/** Where the search begins: the open list with its filter and the current day. */
export type SearchPlace = Pick<TaskSearch, 'list' | 'filter' | 'today'> & {
  /** Whether it looks through every task from the start. */
  everywhere?: boolean
}

/** The results on screen with what they are of. */
export type ShownResults = SearchResults & Pick<TaskSearch, 'query' | 'everywhere'>

/**
 * The search of the space of `owner` from `place`: it asks on every letter and after every change of
 * the tasks, and keeps the last results until the next ones. Each `opening` of the file is asked anew.
 */
export function useSearch(
  owner: string,
  { list, filter, today, everywhere: wide = false }: SearchPlace,
  opening: number,
) {
  const [query, setQuery] = useState('')
  const [everywhere, setEverywhere] = useState(wide)
  const [shown, setShown] = useState<ShownResults | null>(null)
  const [failed, setFailed] = useState(false)
  /** Counts the changes of the tasks and the tries after a failure. */
  const [asked, setAsked] = useState(0)
  const again = () => setAsked((count) => count + 1)
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) => space.watchSearched(again, onError),
        () => setFailed(true),
      ),
    [owner, opening],
  )
  /** The searches in their order: a late answer does not take the place of a newer one. */
  const order = useRef({ last: 0, shown: 0 })
  useEffect(() => {
    let open = true
    const own = (order.current.last += 1)
    void Promise.resolve()
      .then(() => tasksFor(owner).searchTasks({ query, list, filter, today, everywhere }))
      .then(
        (results) => {
          if (own < order.current.shown) return
          order.current.shown = own
          setShown({ ...results, query, everywhere })
          setFailed(false)
        },
        (error: unknown) => {
          // The space may have been closed meanwhile, with the screen.
          if (!open || own < order.current.shown) return
          order.current.shown = own
          console.error('Steady search', error)
          setFailed(true)
        },
      )
    return () => {
      open = false
    }
  }, [owner, opening, query, everywhere, list, filter, today, asked])
  return {
    query,
    type: setQuery,
    everywhere,
    widen: () => setEverywhere(true),
    /** What was found last; null until the first answer. */
    shown,
    /** The last search could not read the tasks. */
    failed,
    again,
  }
}
