import type { PlaceStore } from '@steady/stores'
import { followToday } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { computed, computedStruct, makeObservable } from 'mobx'
import type { ListContext, ListFilter, ViewModule } from '@/shared/api'
import type { OpenSpace } from './open-space'

type TaskWindowProps = {
  /** The current local day of what the window shows. */
  day: { readonly today: string; setToday: (today: string) => void }
  place: PlaceStore
  /** Null without one, as when the account cannot be read. */
  space: OpenSpace | null
  /** Calls the listener as the Mac wakes up. */
  onResumed: (listener: () => void) => () => void
}

/**
 * Where the user is in the window, and how they go elsewhere: what would take an unsaved title away waits
 * for it. One for an open space, so whoever takes it from the Context is not drawn anew for it; what
 * reads it is an `observer`.
 */
export class TaskWindow {
  readonly place: PlaceStore
  readonly space: OpenSpace | null
  private readonly day: TaskWindowProps['day']
  private readonly onResumed: TaskWindowProps['onResumed']

  constructor({ day, place, space, onResumed }: TaskWindowProps) {
    this.day = day
    this.place = place
    this.space = space
    this.onResumed = onResumed
    makeObservable(this, {
      ...{ isRestored: computed, today: computed, module: computed, calendar: computed },
      ...{ focusTool: computed, report: computed, list: computed, filter: computedStruct },
      ...{ sidebarHidden: computed, detailsHidden: computed, expanded: computed },
    })
  }

  private get view() {
    return this.place.view ?? firstView
  }
  /** Whether the place the user left the window at is known. */
  get isRestored() {
    return this.place.view !== null
  }
  /** The current local day, which the lists are watched for. */
  get today() {
    return this.day.today
  }
  /** What the window shows: the lists or another module. */
  get module() {
    return this.view.module
  }
  /** Where the user is in the calendar. */
  get calendar() {
    return this.view.calendar
  }
  /** The tool «Фокус» starts. */
  get focusTool() {
    return this.view.focusTool
  }
  /** Where the user is in «Отчёт». */
  get report() {
    return this.view.report
  }
  get list() {
    return this.view.list
  }
  /** What narrows the list, as far as it works there. */
  get filter(): ListFilter {
    return this.space?.filter ?? this.view.filter
  }
  /** Counts the choices of a list and of a module; each one leaves the details for it. */
  get visit() {
    return this.place.visit
  }
  get sidebarHidden() {
    return this.view.sidebarHidden
  }
  /** Whether the user closed the details beside the lists. */
  get detailsHidden() {
    return this.view.detailsHidden
  }
  /** The tasks whose subtasks show under them, by the ids of the tasks. */
  get expanded() {
    return this.view.expanded
  }

  /** Opens `list` in the module of the tasks. */
  readonly showList = (list: ListContext) =>
    this.leave(() => {
      this.space?.selection.choose(null)
      this.place.openList(list)
    })
  readonly showModule = (module: ViewModule) =>
    this.leave(() => {
      if (module === this.module) return
      this.space?.selection.choose(null)
      this.space?.newTask.close()
      this.place.openModule(module)
    })
  /** Opens «Хронология» of today. */
  readonly openTimeline = () =>
    this.leave(() => {
      this.space?.selection.choose(null)
      this.space?.newTask.close()
      this.place.openTimeline()
    })

  /** Follows the day and the space until the returned stop is called. */
  start() {
    const { day, onResumed, space } = this
    // The day may have changed since it was shown: the clock reports it at once. It moves on at
    // midnight, within a minute of a change of the time zone and at once after the Mac wakes up.
    const clock = followToday((today) => day.setToday(today), day.today)
    const stopResumed = onResumed(clock.check)
    const close = space?.start()
    return () => {
      close?.()
      stopResumed()
      clock.stop()
    }
  }

  private leave(go: () => void) {
    if (this.space) this.space.afterTitle(go)
    else go()
  }
}
