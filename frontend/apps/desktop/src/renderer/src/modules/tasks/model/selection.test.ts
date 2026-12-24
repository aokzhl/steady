import { expect, test } from 'vitest'
import type { TaskListItem } from '@/shared/api'
import {
  afterChoice,
  afterItems,
  nothingChosen,
  selectionAt,
  type SelectionState,
} from './selection'

const task = (id: string) => ({ id, parent: null, children: [] }) as unknown as TaskListItem
const [report, call, gift] = [task('report'), task('call'), task('gift')]

/** The window with one list at a time, which records every task its details showed. */
function windowAt(items: TaskListItem[], occurrence: string | null = null) {
  let state: SelectionState = nothingChosen
  const place = { occurrence, items: items as TaskListItem[] | null, editing: false }
  let narrowing = false
  const shown: (string | null)[] = []
  function render() {
    state = afterItems(state, { ...place, narrowing })
    const { selected } = selectionAt(state, { ...place, narrowing })
    shown.push(selected?.id ?? null)
    // The first task takes the place of one the list does not have.
    if (selected && !narrowing) place.occurrence = selected.id
  }
  const choose = (next: TaskListItem | null, keep = false) => {
    state = afterChoice(state, { ...place, narrowing }, next, keep)
    if (next) place.occurrence = next.id
  }
  render()
  return {
    /** Every task shown since the last call. */
    shown: () => shown.splice(0),
    select(next: TaskListItem, keep = false) {
      choose(next, keep)
      render()
    },
    /** Leaves for another list or module, whose items are not read yet. */
    leave() {
      choose(null)
      place.items = null
      narrowing = false
      render()
    },
    /** Changes the filter of the list, which shows the items of before meanwhile. */
    narrow() {
      choose(null)
      narrowing = true
      render()
    },
    read(items: TaskListItem[]) {
      place.items = items
      narrowing = false
      render()
    },
  }
}

test('the task of the list before does not come up in an empty project as its period changes', () => {
  const window = windowAt([report, call])
  window.select(call)
  window.leave()
  window.read([])
  window.shown()
  for (let period = 0; period < 3; period += 1) {
    window.narrow()
    window.read([])
  }
  window.leave()
  window.read([gift])
  expect(window.shown()).toEqual([...Array(7).fill(null), 'gift'])
})

test('nor as lists and periods change faster than they are read, or after the calendar', () => {
  const window = windowAt([report, call], 'call')
  window.shown()
  for (let step = 0; step < 3; step += 1) window.leave()
  window.narrow()
  window.narrow()
  window.read([])
  window.narrow()
  window.read([gift])
  expect(window.shown()).toEqual([...Array(7).fill(null), 'gift'])
})

test('a task the details showed stays while the list is narrowed', () => {
  const window = windowAt([report])
  // As a subtask the filter leaves out.
  window.select(call)
  window.shown()
  window.narrow()
  window.narrow()
  window.read([report])
  expect(window.shown()).toEqual(['call', 'call', 'report'])
})

test('a new task is the same one before and after the list shows it', () => {
  const place = { occurrence: 'gift', editing: false, narrowing: false }
  const created = { ...nothingChosen, last: gift, awaited: 'gift' }
  const before = { ...place, items: [report] }
  expect(selectionAt(afterItems(created, before), before).selected?.id).toBe('gift')
  const listed = { ...place, items: [report, task('gift')] }
  const after = afterItems(afterItems(created, before), listed)
  expect(selectionAt(after, listed).selected?.id).toBe('gift')
  // From now on it goes with its row.
  expect(selectionAt(after, before).selected?.id).toBe('report')
})

test('a held task stays without its row until another list is chosen', () => {
  const window = windowAt([report, call])
  window.select(call, true)
  window.read([report])
  window.leave()
  window.read([report])
  expect(window.shown()).toEqual(['report', 'call', 'call', null, 'report'])
})
