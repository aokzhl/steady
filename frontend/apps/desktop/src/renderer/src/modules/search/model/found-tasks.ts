import { filterKey } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { compareStructural, makeAutoObservable, observableRef, runInAction } from 'mobx'
import { searchTasks, watchSearched, type TaskSearch } from '@/shared/api'

type Answer = Awaited<ReturnType<typeof searchTasks>>

/** The search of a space. A test gives a fake one. */
export type SearchApi = {
  search: (search: TaskSearch) => Promise<Answer>
  /** Calls the listener after each change of what is searched. */
  onChanged: (listener: () => void) => () => void
}

export const searchApi = (scope: string): SearchApi => ({
  search: (search) => searchTasks(scope, search),
  onChanged: (listener) => watchSearched(scope, listener),
})

const keyOf = ({ query, list, filter, today, everywhere }: TaskSearch) =>
  JSON.stringify([query, listKey(list), filterKey(filter), today, everywhere])

/**
 * What the open search finds, anew after each change of the tasks. An answer shows unless a newer one
 * came before it, and the ones of the search before stay until the next ones come.
 */
export class FoundTasks {
  /** The last answer, its place among the requests and its search; null once another one was asked for. */
  private found: { key: string | null; data: Answer; turn: number } | null = null
  /** The search that could not be made. */
  private failed: string | null = null
  private asked: { key: string; search: TaskSearch } | null = null
  private turn = 0
  private readonly api: SearchApi

  constructor(api: SearchApi) {
    this.api = api
    makeAutoObservable<this, 'api' | 'asked' | 'turn' | 'found'>(
      this,
      { api: false, asked: false, turn: false, found: observableRef, stateOf: false },
      { autoBind: true },
    )
  }

  /** What there is to show for a search, whether or not it was asked for already. */
  stateOf(search: TaskSearch) {
    const { found, failed } = this
    const key = keyOf(search)
    const isFailed = failed === key
    const isOwn = found?.key === key
    // After a failure the results of another search are no answer.
    const data = isOwn || !isFailed ? (found?.data ?? null) : null
    return { data, isStale: data !== null && !isOwn, isFailed }
  }

  /** Follows the tasks until the returned stop is called: then nothing comes any more. */
  watch() {
    const stop = this.api.onChanged(this.retry)
    return () => {
      stop()
      this.asked = null
    }
  }

  ask(search: TaskSearch) {
    const key = keyOf(search)
    if (this.asked?.key === key) return
    this.asked = { key, search }
    this.failed = null
    // The tasks were not followed for it since: also the same search has to be answered anew.
    if (this.found) this.found = { ...this.found, key: null }
    void this.read()
  }
  /** Reads the last search anew; a failure stays until its answer comes, and «Повторить» with the focus. */
  retry() {
    if (this.asked) void this.read()
  }

  private async read() {
    const { key, search } = this.asked!
    const turn = (this.turn += 1)
    const data = await this.api.search(search).catch(() => null)
    if (this.asked?.key !== key) return
    runInAction(() => {
      if (data === null) {
        if (turn === this.turn) this.failed = key
        return
      }
      const { found } = this
      if (found?.key === key && found.turn > turn) return
      const isSame = found && compareStructural(found.data, data)
      this.found = { key, turn, data: isSame ? found.data : data }
      if (turn === this.turn) this.failed = null
    })
  }
}
