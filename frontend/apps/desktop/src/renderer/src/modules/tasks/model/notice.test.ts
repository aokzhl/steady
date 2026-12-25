import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { NoticeStore } from './notice'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const shown = (run = vi.fn(async () => {})) => {
  const store = new NoticeStore()
  store.show({ label: 'Задача создана', undo: { run, failure: 'Не удалось отменить.' } })
  return { store, run }
}

test('a notice goes away by itself, but not while the user is on it', () => {
  const { store } = shown()
  vi.advanceTimersByTime(5400)
  store.hold(true)
  vi.advanceTimersByTime(60_000)
  expect(store.notice).not.toBeNull()
  store.hold(false)
  vi.advanceTimersByTime(5400)
  expect(store.notice).not.toBeNull()
  vi.advanceTimersByTime(100)
  expect(store.notice).toBeNull()
})

test('a new notice takes the place of the one before for its whole time', () => {
  const { store } = shown()
  vi.advanceTimersByTime(5400)
  store.show({ label: 'Метка удалена', undo: null })
  vi.advanceTimersByTime(5400)
  expect(store.notice?.label).toBe('Метка удалена')
})

test('it stays while its undo runs, and a failure can be repeated', async () => {
  const { store, run } = shown()
  let fail = () => {}
  run.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error('disk')))),
  )
  const undoing = store.undo()
  vi.advanceTimersByTime(60_000)
  expect(store.pending).toBe(true)
  // A second press is the same undo.
  expect(await store.undo()).toBe(false)
  fail()
  expect(await undoing).toBe(false)
  expect([store.failure, store.refused, store.pending]).toEqual([
    'Не удалось отменить.',
    false,
    false,
  ])
  expect(await store.undo()).toBe(true)
  expect([store.notice, run.mock.calls.length]).toEqual([null, 2])
})

test('a refused undo is told in the words of the space, with nothing to press any more', async () => {
  const refusal = 'День уже изменили после переноса.'
  const { store } = shown(vi.fn(async () => Promise.reject(new Error(refusal))))
  expect(await store.undo()).toBe(true)
  expect([store.failure, store.refused]).toEqual([refusal, true])
})

test('the outcome of an undo says nothing about the notice after it', async () => {
  const { store, run } = shown()
  let done = () => {}
  run.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)))
  const undoing = store.undo()
  store.show({ label: 'Метка удалена', undo: null })
  expect(store.pending).toBe(false)
  done()
  expect(await undoing).toBe(true)
  expect(store.notice?.label).toBe('Метка удалена')
})
