import { useCallback, useRef, useState } from 'react'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { firstView } from '@steady/task-sync/view-state'
import { readViewState, saveViewState, type ViewState } from '@/shared/api'

/**
 * The place the user left the space of `scope` at. The window reads it once: from then on it
 * moves only with the user, so nothing refetches it. The next opening of the space reads it anew.
 */
export function viewStateQuery(scope: string) {
  return queryOptions({
    queryKey: ['tasks', scope, 'view-state'],
    queryFn: () => readViewState(scope),
    staleTime: 'static',
    gcTime: 0,
    retry: false,
    networkMode: 'always',
  })
}

/**
 * The place the user is at in the space of `scope`: the one they left it at with what they
 * changed since, saved at once. Null until it is read. A place that cannot be read or saved does
 * not get in the way: the window opens Today, and what was not saved goes along with the next
 * change or `restore`.
 */
export function useViewState(scope: string) {
  const queryClient = useQueryClient()
  const stored = useQuery(viewStateQuery(scope))
  /** What the user changed in this window, over the stored place whenever that is read. */
  const [changed, setChanged] = useState<Partial<ViewState>>({})
  /** The same for a save that waits for the place, which takes the changes made meanwhile. */
  const unsaved = useRef<Partial<ViewState>>({})
  // Every save carries all the changes, so one after a failed save repeats what that one lost.
  // A place that could not be read is read first: with the file back, the user returns to it.
  const { mutate, mutateAsync } = useMutation({
    mutationFn: async () => {
      await queryClient.query(viewStateQuery(scope))
      if (Object.keys(unsaved.current).length > 0) await saveViewState(scope, unsaved.current)
    },
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })

  /** Reads the place of a space opened anew if it is not known yet, and saves the changes. */
  const restore = useCallback(async () => {
    // A read that began before the space was opened anew fails with the closed one.
    await queryClient.cancelQueries({ queryKey: viewStateQuery(scope).queryKey })
    // The list reports a file that cannot be read.
    await mutateAsync().catch(() => {})
  }, [queryClient, scope, mutateAsync])

  const move = useCallback(
    (change: Partial<ViewState>) => {
      unsaved.current = { ...unsaved.current, ...change }
      setChanged(unsaved.current)
      mutate()
    },
    [mutate],
  )

  return {
    view: stored.isFetched ? { ...firstView, ...stored.data, ...changed } : null,
    /** Whether the stored place was read, so `view` is not a stand-in for it. */
    known: stored.isSuccess,
    restore,
    move,
  }
}
