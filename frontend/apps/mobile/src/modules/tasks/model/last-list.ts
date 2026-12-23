import type { ListContext, ListFilter, ViewModule, ViewState } from '@steady/task-sync'
import { noFilter, openedFilter } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { withExpanded } from '@steady/task-sync/subtask'
import { firstView } from '@steady/task-sync/view-state'
import { useLastPlace } from '@/modules/task-space'

/**
 * The open module, and in the tasks the open list, what narrows it, as the user chose it, and the
 * tasks whose subtasks show.
 */
export type Place = Pick<ViewState, 'module' | 'list' | 'filter' | 'expanded'>

const placeOf = ({ module, list, filter, expanded }: ViewState): Place => ({
  module,
  list,
  filter,
  expanded,
})
const first = placeOf(firstView)

/** The module and the list on screen in the space of `owner`, as the user left them, see `useLastPlace`. */
export function useLastList(owner: string) {
  const { place, restore, keep } = useLastPlace(owner, placeOf, first)
  return {
    place,
    restore,
    /**
     * Opens a list with `filter`, else with what stays of the one on screen, see `openedFilter`, and
     * the subtasks of `parent` (`taskId`) shown; `module` opens too, the same one by default.
     */
    show(
      list: ListContext,
      {
        filter,
        parent,
        module,
      }: { filter?: ListFilter; parent?: string; module?: ViewModule } = {},
    ) {
      const { expanded } = place ?? first
      keep({
        module: module ?? (place ?? first).module,
        // The context of a project may be a new object of the list on screen, which is watched already.
        list: place !== null && listKey(place.list) === listKey(list) ? place.list : list,
        filter: filter ?? openedFilter(list, place?.filter ?? noFilter),
        expanded: parent === undefined ? expanded : withExpanded(expanded, parent, true),
      })
    },
    showModule(module: ViewModule) {
      if (place !== null && place.module !== module) keep({ ...place, module })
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
