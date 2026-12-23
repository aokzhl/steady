import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('@/shared/api', () => ({ setTaskNote: vi.fn(), setUnsavedInput: vi.fn() }))

import { createNotes } from './notes'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setUp() {
  const file = new Map<string, string | null>()
  const state = { broken: false, held: 0, ready: Promise.resolve() as Promise<void> }
  const notes = createNotes(
    async (task, note) => {
      await state.ready
      if (state.broken) throw new Error('database is locked')
      file.set(task, note)
    },
    () => {
      state.held += 1
      return () => {
        state.held -= 1
      }
    },
  )
  const open = (task: string) => {
    const hide = notes.show(task)
    notes.of(task).receive(file.get(task) ?? null, 1)
    return hide
  }
  return { file, state, notes, open, settled: () => vi.advanceTimersByTimeAsync(0) }
}

test('what is typed right before leaving the task is saved without waiting for the pause', async () => {
  const { file, state, notes, open, settled } = setUp()
  const hide = open('a')
  notes.of('a').change('Набрано')
  expect(state.held).toBe(1)
  hide()
  const other = open('b')
  await settled()
  expect(file.get('a')).toBe('Набрано')
  expect(state.held).toBe(0)
  other()
})

test('what is typed during a write is saved after leaving too', async () => {
  const { file, state, notes, open, settled } = setUp()
  let release = () => {}
  state.ready = new Promise((resolve) => {
    release = resolve
  })
  const hide = open('a')
  notes.of('a').change('Раз')
  await vi.advanceTimersByTimeAsync(1_000)
  notes.of('a').change('Раз два')
  hide()
  release()
  await settled()
  await settled()
  expect(file.get('a')).toBe('Раз два')
  expect(state.held).toBe(0)
})

test('a note that could not be written waits here, and the window asks about it', async () => {
  const { file, state, notes, open, settled } = setUp()
  state.broken = true
  const hide = open('a')
  notes.of('a').change('Набрано')
  hide()
  await settled()
  expect(state.held).toBe(1)
  // The details opened again show it with the failure, whatever the file has.
  const again = open('a')
  expect(notes.of('a').state()).toMatchObject({ note: 'Набрано', status: 'failed' })
  state.broken = false
  expect(await notes.save(['a'])).toBe(true)
  expect(file.get('a')).toBe('Набрано')
  expect(state.held).toBe(0)
  again()
})

test('the note of a task that is gone, and of a closed space, is given up', async () => {
  const { file, state, notes, open, settled } = setUp()
  const hide = open('a')
  open('b')
  notes.of('a').change('Набрано')
  notes.of('b').change('И здесь')
  open('c')
  notes.of('c').change('И тут')
  expect(state.held).toBe(3)
  notes.drop(['a', 'c'])
  hide()
  expect(state.held).toBe(1)
  notes.end()
  await vi.advanceTimersByTimeAsync(5_000)
  await settled()
  expect(file.size).toBe(0)
  expect(state.held).toBe(0)
})
