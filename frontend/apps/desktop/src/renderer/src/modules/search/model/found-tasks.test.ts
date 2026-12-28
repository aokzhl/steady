import { noFilter } from '@steady/task-sync/list-filter'
import { expect, test, vi } from 'vitest'
import type { TaskSearch } from '@/shared/api'
import { FoundTasks, type SearchApi } from './found-tasks'

const search = (query: string): TaskSearch => ({
  ...{ query, list: 'all', filter: noFilter, today: '2026-12-23', everywhere: false },
})
const answer = (total: number) => ({ results: [], total })

/** A search whose answers the test gives itself, in any order. */
function openSearch() {
  const asked: { query: string; resolve: (total: number) => void; reject: () => void }[] = []
  let changed = () => {}
  const stop = vi.fn()
  const api: SearchApi = {
    search: ({ query }) =>
      new Promise((resolve, reject) =>
        asked.push({
          query,
          resolve: (total) => resolve(answer(total)),
          reject: () => reject(new Error('disk')),
        }),
      ),
    onChanged(listener) {
      changed = listener
      return stop
    },
  }
  const found = new FoundTasks(api)
  const unwatch = found.watch()
  /** What shows for a query: the count, `…` while it is of the one before, and `!` after a failure. */
  const shown = (query: string) => {
    const { data, isStale, isFailed } = found.stateOf(search(query))
    return `${data?.total ?? '-'}${isStale ? '…' : ''}${isFailed ? '!' : ''}`
  }
  return {
    ...{ found, asked, stop, unwatch, shown },
    ask: (query: string) => found.ask(search(query)),
    changed: () => changed(),
    /** Lets the answers that were given arrive. */
    settle: () => vi.waitFor(() => Promise.resolve()),
  }
}

test('the results of the search before stay until the ones of the next one come', async () => {
  const { ask, asked, shown, settle } = openSearch()
  ask('макет')
  expect(shown('макет')).toBe('-')
  asked[0]!.resolve(3)
  await settle()
  expect(shown('макет')).toBe('3')
  // Also in the render that has not asked for the next one yet.
  expect(shown('макеты')).toBe('3…')
  ask('макеты')
  expect(shown('макеты')).toBe('3…')
  asked[1]!.resolve(1)
  await settle()
  expect(shown('макеты')).toBe('1')
})

test('what was found before another search is not taken for an answer of now', async () => {
  const { ask, asked, shown, settle } = openSearch()
  ask('макет')
  asked[0]!.resolve(1)
  await settle()
  ask('отчёт')
  ask('макет')
  // The task may have been deleted in between.
  expect(shown('макет')).toBe('1…')
  asked[2]!.resolve(0)
  await settle()
  expect(shown('макет')).toBe('0')
})

test('an answer that comes late does not take the place of a newer one', async () => {
  const { ask, asked, shown, settle } = openSearch()
  ask('м')
  ask('макет')
  asked[1]!.resolve(3)
  await settle()
  asked[0]!.resolve(50)
  await settle()
  expect(shown('макет')).toBe('3')
  // Nor does its failure tell anything of the newer one.
  ask('м')
  ask('макеты')
  asked[2]!.reject()
  await settle()
  expect(shown('макеты')).toBe('3…')
})

test('the same search is asked once, and anew after a change of the tasks', async () => {
  const { ask, asked, shown, changed, settle } = openSearch()
  changed()
  expect(asked).toHaveLength(0)
  ask('макет')
  ask('макет')
  expect(asked).toHaveLength(1)
  changed()
  changed()
  expect(asked.map(({ query }) => query)).toEqual(['макет', 'макет', 'макет'])
  // The tasks may change faster than they are searched: each answer shows, but none after a newer one.
  asked[1]!.resolve(2)
  await settle()
  expect(shown('макет')).toBe('2')
  asked[0]!.resolve(1)
  await settle()
  expect(shown('макет')).toBe('2')
  asked[2]!.resolve(3)
  await settle()
  expect(shown('макет')).toBe('3')
})

test('a failure is of its own search, and is told until another try succeeds', async () => {
  const { found, ask, asked, shown, changed, settle } = openSearch()
  ask('макет')
  asked[0]!.resolve(3)
  await settle()
  ask('отчёт')
  asked[1]!.reject()
  await settle()
  expect(shown('отчёт')).toBe('-!')
  // «Повторить» keeps its place, and the focus, until the next answer.
  found.retry()
  expect(shown('отчёт')).toBe('-!')
  asked[2]!.reject()
  await settle()
  expect(shown('отчёт')).toBe('-!')
  found.retry()
  asked[3]!.resolve(2)
  await settle()
  expect(shown('отчёт')).toBe('2')
  // What was read stays beside a failure to read it anew.
  changed()
  asked[4]!.reject()
  await settle()
  expect(shown('отчёт')).toBe('2!')
  found.retry()
  expect(shown('отчёт')).toBe('2!')
  asked[5]!.resolve(2)
  await settle()
  expect(shown('отчёт')).toBe('2')
})

test('a closed search asks for nothing more', async () => {
  const { ask, asked, changed, unwatch, stop, shown, settle } = openSearch()
  ask('макет')
  unwatch()
  expect(stop).toHaveBeenCalledOnce()
  changed()
  asked[0]!.resolve(3)
  await settle()
  expect([asked.length, shown('макет')]).toEqual([1, '-'])
})
