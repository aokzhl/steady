import type { PlaceStore } from '@steady/stores'
import { followToday } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { computed, computedStruct, makeObservable } from 'mobx'
import type { ListContext, ListFilter, ViewModule } from '@/shared/api'

type WindowPlaceProps = {
  /** The current local day of what the window shows. */
  day: { readonly today: string; setToday: (today: string) => void }
  place: PlaceStore
  /** Calls the listener as the Mac wakes up. */
  onResumed: (listener: () => void) => () => void
  /** What the open space makes of it; without one nothing is lost and nothing narrows a list. */
  space?: {
    readonly list: { readonly filter: ListFilter }
    /** Runs what leaves the place once nothing that was typed is lost with it. */
    afterTitle: (go: () => void) => void
    onLeft: (to: 'list' | 'module') => void
  } | null
}

/**
 * Where the user is in the window, and how they go elsewhere: what would take an unsaved title away waits
 * for it. One for an open space, so whoever takes it from the Context is not drawn anew for it; what
 * reads it is an `observer`.
 */
export class WindowPlace {
  readonly place: PlaceStore
  private readonly day: WindowPlaceProps['day']
  private readonly onResumed: WindowPlaceProps['onResumed']
  private readonly space: NonNullable<WindowPlaceProps['space']> | null

  constructor({ day, place, onResumed, space = null }: WindowPlaceProps) {
    this.day = day
    this.place = place
    this.onResumed = onResumed
    this.space = space
    makeObservable(this, {
      ...{ isRestored: computed, today: computed, module: computed, calendar: computed },
      ...{ focusTool: computed, report: computed, list: computed, filter: computedStruct },
      ...{ sidebarHidden: computed, detailsHidden: computed },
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
    return this.space?.list.filter ?? this.view.filter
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

  /** Opens `list` in the module of the tasks. */
  readonly showList = (list: ListContext) =>
    this.leave(() => {
      this.space?.onLeft('list')
      this.place.openList(list)
    })
  readonly showModule = (module: ViewModule) =>
    this.leave(() => {
      if (module === this.module) return
      this.space?.onLeft('module')
      this.place.openModule(module)
    })
  /** Opens «Хронология» of today. */
  readonly openTimeline = () =>
    this.leave(() => {
      this.space?.onLeft('module')
      this.place.openTimeline()
    })

  /** Follows the day until the returned stop is called. */
  start() {
    const { day, onResumed } = this
    // The day may have changed since it was shown: the clock reports it at once. It moves on at
    // midnight, within a minute of a change of the time zone and at once after the Mac wakes up.
    const clock = followToday((today) => day.setToday(today), day.today)
    const stopResumed = onResumed(clock.check)
    return () => {
      stopResumed()
      clock.stop()
    }
  }

  private leave(go: () => void) {
    if (this.space) this.space.afterTitle(go)
    else go()
  }
}
