import type { SpaceStore } from '@steady/stores'
import { action, makeObservable, observable, runInAction } from 'mobx'
import type { FirstLoad } from '@/shared/api'
import type { WindowApi } from '../api/window-api'

type SpaceOpeningProps = {
  /** The scope of the account context. */
  scope: string
  stores: SpaceStore
  api: Pick<WindowApi, 'watchFirstLoad' | 'reopen' | 'onResumed'>
}

/** What the window follows of its space, and how that is opened anew after it could not be read. */
export class SpaceOpening {
  readonly scope: string
  /** Whether the account's tasks have reached this Mac; null until it is known. */
  firstLoad: FirstLoad | null = null
  /** The openings by `retry`: what is read apart from the stores begins anew with each one. */
  count = 0
  /** While it is being opened anew. */
  isRunning = false
  /** Between `start` and its stop. */
  private isStarted = false
  private unfollow = () => {}
  private unfollowFocus = () => {}
  private readonly stores: SpaceStore
  private readonly api: SpaceOpeningProps['api']

  constructor({ scope, stores, api }: SpaceOpeningProps) {
    this.scope = scope
    this.stores = stores
    this.api = api
    makeObservable<this, 'receiveFirstLoad'>(this, {
      ...{ firstLoad: observable, count: observable, isRunning: observable },
      receiveFirstLoad: action,
    })
  }

  /** Follows the space until the returned stop is called. */
  start() {
    void this.stores.place.restore()
    this.isStarted = true
    this.follow()
    // The clock of the window stops while the Mac sleeps, and the one of main does not.
    const stopResumed = this.api.onResumed(() => this.followFocus())
    return () => {
      this.isStarted = false
      stopResumed()
      this.unfollow()
      this.unfollowFocus()
    }
  }

  /**
   * Reads the tasks and the place anew after they could not be read; with `keepList`, as for a
   * title typed for the day of the list, the list stays. The failure shows until the list answers.
   */
  readonly retry = async (keepList: boolean) => {
    const { place } = this.stores
    if (keepList && place.view) place.move({ list: place.view.list })
    runInAction(() => (this.isRunning = true))
    // Also after a refusal, which the watches report.
    await this.api.reopen().catch(() => {})
    await place.restore()
    runInAction(() => {
      this.isRunning = false
      this.count += 1
    })
    this.follow()
  }

  /** Watches the space, anew if it does already. */
  private follow() {
    // It may have been closed while it was being opened anew.
    if (!this.isStarted) return
    this.unfollow()
    this.followFocus()
    const stops = [
      this.stores.watch(),
      this.api.watchFirstLoad((load) => this.receiveFirstLoad(load)),
    ]
    this.unfollow = () => stops.forEach((stop) => stop())
  }
  private followFocus() {
    this.unfollowFocus()
    this.unfollowFocus = this.stores.focus.watch()
  }
  private receiveFirstLoad(load: FirstLoad | null) {
    this.firstLoad = load ?? 'loaded'
  }
}
