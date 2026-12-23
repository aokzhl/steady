import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { filterKey } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { searchTasks, watchSearched, type TaskSearch } from '@/shared/api'

/**
 * What `search` finds in the space of `scope`, anew after each change of its tasks. Until it is
 * read, `data` is of the previous search and `stale` tells so.
 */
export function useSearchResults(scope: string, search: TaskSearch) {
  const queryClient = useQueryClient()
  const { query, list, filter, today, everywhere } = search
  const found = useQuery({
    queryKey: ['search', scope, query, listKey(list), filterKey(filter), today, everywhere],
    queryFn: () => searchTasks(scope, search),
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
    networkMode: 'always',
  })
  useEffect(
    () => watchSearched(scope, () => void queryClient.invalidateQueries({ queryKey: ['search'] })),
    [scope, queryClient],
  )
  return {
    data: found.data ?? null,
    stale: found.isPlaceholderData,
    failed: found.isError,
    retry: () => void found.refetch(),
  }
}
