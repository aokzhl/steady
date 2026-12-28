import type { SearchResults, TaskSearch } from '@steady/task-sync'
import {
  action,
  compareStructural,
  computedStruct,
  makeObservable,
  observable,
  observableRef,
  reaction,
  runInAction,
} from 'mobx'
import type { SearchApi } from '../api/search-api'

/** Where the search begins: the open list with its filter and the current day. */
export type SearchPlace = Pick<TaskSearch, 'list' | 'filter' | 'today'> & {
  /** Whether it looks through every task from the start. */
  everywhere?: boolean
}

/** The results on screen, and whether they are of every task. */
export type ShownResults = SearchResults & Pick<TaskSearch, 'everywhere'>

/**
 * The open search: what is typed and what it found. It asks on every letter and after every change of the
 * tasks. An answer shows unless a newer one came before it, and the last one stays until the next.
 */
export class FoundTasks {
  query = ''
  isEverywhere: boolean
  /** What was found last; null until the first answer. */
  shown: ShownResults | null = null
  /** Whether the last search could not read the tasks; it stays until an answer comes. */
  isFailed = false
  private place: SearchPlace
  /** The searches in their order: the last one asked for and the one on screen. */
  private readonly turn = { asked: 0, shown: 0 }
  private readonly api: SearchApi

  constructor(api: SearchApi, place: SearchPlace) {
    this.api = api
    this.place = place
    this.isEverywhere = place.everywhere ?? false
    makeObservable<this, 'place' | 'search'>(this, {
      ...{ query: observable, isEverywhere: observable, shown: observableRef },
      ...{ isFailed: observable, place: observableRef, search: computedStruct },
      ...{ type: action, widen: action, lookIn: action },
    })
  }

  private get search(): TaskSearch {
    const { query, isEverywhere } = this
    const { list, filter, today } = this.place
    return { query, list, filter, today, everywhere: isEverywhere }
  }

  readonly type = (query: string) => {
    this.query = query
  }
  /** «Искать во всех задачах». */
  readonly widen = () => {
    this.isEverywhere = true
  }
  /** Another list is open under the search, as once a device took the label of the last one away. */
  readonly lookIn = (place: SearchPlace) => {
    this.place = place
  }
  /** Asks the same anew: the tasks have changed, or it failed. */
  readonly retry = () => void this.read(this.search)

  /** Searches until the returned stop is called: then nothing comes any more. */
  watch() {
    const stops = [
      reaction(
        () => this.search,
        (search) => void this.read(search),
        { fireImmediately: true },
      ),
      this.api.watch(this.retry, () => runInAction(() => (this.isFailed = true))),
    ]
    return () => {
      stops.forEach((stop) => stop())
      // What is still being read was asked for before this.
      this.turn.asked += 1
      this.turn.shown = this.turn.asked
    }
  }

  private async read(search: TaskSearch) {
    const { turn } = this
    const own = (turn.asked += 1)
    try {
      const results = await this.api.search(search)
      if (own < turn.shown) return
      this.show(own, { ...results, everywhere: search.everywhere })
    } catch (error) {
      // Another search has begun meanwhile, or this one is closed with its space.
      if (own < turn.asked) return
      console.error('Steady search', error)
      this.show(own, null)
    }
  }
  /** Shows an answer, or tells with null that there is none. */
  private show(own: number, results: ShownResults | null) {
    this.turn.shown = own
    runInAction(() => {
      this.isFailed = results === null
      // The same ones are not drawn anew.
      if (results && !compareStructural(this.shown, results)) this.shown = results
    })
  }
}
