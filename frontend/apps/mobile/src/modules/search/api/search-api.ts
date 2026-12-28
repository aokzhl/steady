import type { SearchResults, TaskSearch } from '@steady/task-sync'
import { tasksFor, watchSpace } from '@/modules/task-space'

/** The search of a space. A test may give a fake one. */
export type SearchApi = {
  search: (search: TaskSearch) => Promise<SearchResults>
  /** Calls the first listener after each change of what is searched, and the other one if it cannot be read. */
  watch: (onChanged: () => void, onUnreadable: () => void) => () => void
}

export const searchApi = (owner: string): SearchApi => ({
  search: async (search) => tasksFor(owner).searchTasks(search),
  watch: (onChanged, onUnreadable) =>
    watchSpace(owner, (space, onError) => space.watchSearched(onChanged, onError), onUnreadable),
})
