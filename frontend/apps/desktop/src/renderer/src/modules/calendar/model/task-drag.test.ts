import { movedMeanwhileProblem } from '@steady/task-sync/task-refusal'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { TaskListItem } from '@/shared/api'
import { TaskDrag } from './task-drag'

const [today, friday] = ['2026-12-23', '2026-12-25']
const item = (scheduledOn: string | null) =>
  ({
    ...{ id: 'doctor', scheduledOn, series: null, completed: false, skipped: false },
    ...{ project: null, deletedAt: null, children: [] },
  }) as unknown as TaskListItem

class FakeElement {
  constructor(readonly dataset: { drop?: string }) {}
  closest() {
    return this.dataset.drop === undefined ? null : this
  }
}
beforeEach(() => {
  vi.stubGlobal('Element', FakeElement)
  vi.stubGlobal('window', new EventTarget())
})
afterEach(() => void vi.unstubAllGlobals())

/** A calendar with one task, which another device may move while it is dragged. */
function openDrag() {
  let now: TaskListItem | null = item(today)
  let answer = () => {}
  const onMove = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)))
  const onRefuse = vi.fn()
  const drag = new TaskDrag({ today: () => today, find: () => now, onMove, onRefuse })
  const event = (drop?: string) =>
    ({
      target: new FakeElement(drop === undefined ? {} : { drop }),
      dataTransfer: { setData: vi.fn() },
      preventDefault: vi.fn(),
    }) as never
  return {
    ...{ drag, onMove, onRefuse, event },
    answer: () => answer(),
    change: (next: TaskListItem | null) => (now = next),
    start: () => drag.start(event(), item(today)),
  }
}
/** A place of the calendar with the preview of a task. */
const place = () => {
  const preview = { focus: vi.fn() }
  return { preview, element: { querySelector: () => preview } as unknown as Element }
}
const rows = [{ id: 'doctor' }]

test('a dropped task goes to the day under the pointer, which takes the focus once it shows it', async () => {
  const { drag, onMove, event, start, answer } = openDrag()
  start()
  drag.targets.onDragOver(event(friday))
  expect(drag.over).toBe(friday)
  drag.targets.onDrop(event(friday))
  expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'doctor' }), friday)
  expect([drag.dragged, drag.over]).toEqual([null, null])
  const { preview, element } = place()
  drag.takeFocus(element, today, rows)
  drag.takeFocus(element, friday, [])
  expect(preview.focus).not.toHaveBeenCalled()
  drag.takeFocus(element, friday, rows)
  drag.takeFocus(element, friday, rows)
  expect(preview.focus).toHaveBeenCalledOnce()
  answer()
})

test('a task that was not moved after all takes no focus later', async () => {
  const { drag, event, start, answer } = openDrag()
  start()
  drag.targets.onDrop(event(friday))
  answer()
  await Promise.resolve()
  const { preview, element } = place()
  drag.takeFocus(element, friday, rows)
  expect(preview.focus).not.toHaveBeenCalled()
})

test('a task another device moved or took away meanwhile stays where it is now', () => {
  for (const next of [item(friday), null]) {
    const { drag, onMove, onRefuse, event, start, change } = openDrag()
    start()
    change(next)
    drag.targets.onDrop(event('2026-12-24'))
    expect(onMove).not.toHaveBeenCalled()
    expect(onRefuse).toHaveBeenCalledWith(movedMeanwhileProblem)
  }
})

test('a drag whose preview went away is over once the pointer moves again', () => {
  const { drag, event, start } = openDrag()
  start()
  drag.targets.onDragOver(event(friday))
  window.dispatchEvent(new Event('pointermove'))
  expect([drag.dragged, drag.over]).toEqual([null, null])
})
