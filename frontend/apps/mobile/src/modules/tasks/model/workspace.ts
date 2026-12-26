import type { PlaceStore } from '@steady/stores'
import type { ListContext, ListFilter, ViewModule } from '@steady/task-sync'
import { firstView } from '@steady/task-sync/view-state'
import { computed, makeObservable } from 'mobx'
import { followDay } from '@/shared/lib/today'
import type { OpenSpace } from './open-space'

type WorkspaceProps = {
  /** The current local day, which the lists are read for. */
  day: { readonly today: string; setToday: (today: string) => void }
  place: PlaceStore
  /** Null while the account cannot be read, so there are no tasks to show. */
  space: OpenSpace | null
}

/**
 * Whose tasks the screen shows and where the user is in them. One for an open space, so whoever takes it
 * from the Context is not drawn anew for it; what reads it is an `observer`.
 */
export class Workspace {
  readonly space: OpenSpace | null
  private readonly place: PlaceStore
  private readonly day: WorkspaceProps['day']

  constructor({ day, place, space }: WorkspaceProps) {
    this.day = day
    this.place = place
    this.space = space
    makeObservable(this, {
      ...{ isRestored: computed, today: computed, module: computed },
      ...{ list: computed, filter: computed, expanded: computed },
    })
  }

  private get view() {
    return this.place.view ?? firstView
  }
  /** Whether the place the user left the tasks at is known. */
  get isRestored() {
    return this.place.view !== null
  }
  get today() {
    return this.day.today
  }
  /** The open module, which the user returns to; the lists stay as they were left meanwhile. */
  get module() {
    return this.view.module
  }
  get list() {
    return this.view.list
  }
  /** What narrows the list, as the user chose it; see `OpenSpace.working` for what of it works. */
  get filter() {
    return this.view.filter
  }
  /** The tasks whose subtasks show under them; see `childrenShown`. */
  get expanded() {
    return this.view.expanded
  }

  readonly showModule = (module: ViewModule) => {
    if (module !== this.module) this.place.openModule(module)
  }
  /** Opens a list, from another module too. */
  readonly showList = (list: ListContext) => this.place.openList(list)
  readonly narrow = (filter: ListFilter) => this.place.narrow(filter)

  /** Follows the day and the space until the returned stop is called. */
  start() {
    const stops = [followDay(this.day), this.space?.start()]
    return () => stops.forEach((stop) => stop?.())
  }
}
