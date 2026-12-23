import type { ListContext } from '@steady/task-sync'
import { listKey } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { useCallback, useEffect, useRef, useState } from 'react'
import { tasksFor } from '../service/task-spaces'

const readList = async (owner: string) => (await tasksFor(owner).readViewState()).list
const keepList = async (owner: string, list: ListContext) => tasksFor(owner).saveViewState({ list })

/** The last list is not a task: a failure with it shows nowhere on the screen. */
const report = (error: unknown) => console.error('Steady last list', error)

/**
 * The list on screen in the space of `owner`: the one the user left it at, read once, then every
 * list they open, kept at once. Null until it is read. A list that cannot be read or kept does not
 * get in the way: Today opens, and what was not kept goes along with the next list or `restore`.
 */
export function useLastList(owner: string) {
  const [list, setList] = useState<ListContext | null>(null)
  /** Whether the kept list was read. */
  const known = useRef(false)
  /** The list the user opened and the file does not hold yet, a new object with each opening. */
  const unsaved = useRef<{ list: ListContext } | null>(null)

  const save = useCallback(() => {
    const saving = unsaved.current
    if (saving === null) return
    keepList(owner, saving.list).then(() => {
      if (unsaved.current === saving) unsaved.current = null
    }, report)
  }, [owner])

  /** Reads the kept list if it is not known yet; one the user opened meanwhile stays. */
  const restore = useCallback(async () => {
    if (known.current) return save()
    try {
      const kept = await readList(owner)
      if (known.current) return
      known.current = true
      setList(unsaved.current?.list ?? kept)
      save()
    } catch (error) {
      report(error)
      // The screen tells that the file cannot be read; «Повторить» restores the list as well.
      setList((shown) => shown ?? firstView.list)
    }
  }, [owner, save])

  useEffect(() => void restore(), [restore])

  function show(next: ListContext) {
    // The context of a project may be a new object of the list on screen, which is watched already.
    setList((shown) => (shown !== null && listKey(shown) === listKey(next) ? shown : next))
    unsaved.current = { list: next }
    // While the kept list is not known, this one is saved only after it was read.
    void restore()
  }

  return { list, restore, show }
}
