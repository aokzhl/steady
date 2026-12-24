import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'

import type { TaskChangeOperation } from './index.ts'
import { newDraft } from './model/task-draft.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { itemsOf } from './tooling/watches.ts'

const today = '2026-12-24'
const wrong = 'Неверная'
const titleOf = (operation: TaskChangeOperation) =>
  'data' in operation ? (operation.data as Record<string, unknown>).title : undefined

/** Creates a task with subtasks in one transaction: 2 operations for each of them. */
async function createWith(mac: ReturnType<typeof device>, titles: string[]) {
  const children = titles.map((title) => ({ id: randomUUID(), title, note: null, labels: [] }))
  await mac.saveDraft({ ...newDraft('today', today), title: 'Поход', day: today, children })
  return mac.createTaskFromDraft()
}

test('one row Focus does not take is refused alone, and the others arrive', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const titles = ['Палатка', 'Спальник', wrong, 'Карта', 'Компас']
  const sent: number[] = []
  let failures = 1
  focus.respond = (operations) => {
    sent.push(operations.length)
    // Focus checks a request as a whole and applies nothing of it.
    if (operations.some((operation) => titleOf(operation) === wrong)) return 'invalid'
    if (sent.length === 5 && failures-- > 0) throw new Error('timeout')
    return null
  }
  const task = await createWith(mac, titles)
  await sync(mac, focus)
  const [shown] = await itemsOf(mac, today, 'today')
  expect(shown).toMatchObject({ id: task.id, delivery: { state: 'confirmed' } })
  expect(shown!.children.map(({ title, delivery }) => [title, delivery.state])).toEqual(
    titles.map((title) => [title, title === wrong ? 'rejected' : 'confirmed']),
  )
  // What Focus took it got once, also over the failure in the middle: only the parts are smaller.
  expect(new Set(focus.received.map(({ id }) => id)).size).toBe(focus.received.length)
  expect(sent[0]).toBe(12)
  expect(sent).toContain(1)
  const phone = device('phone', focus)
  await sync(phone, focus)
  const [seen] = await itemsOf(phone, today, 'today')
  expect(seen!.children.map(({ title }) => title)).toEqual(titles.filter((each) => each !== wrong))
})

test('a request that runs out of time goes again in smaller ones', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const titles = Array.from({ length: 20 }, (_, index) => 'Дело ' + index)
  let clock = 0
  const time = vi.spyOn(performance, 'now').mockImplementation(() => clock)
  const sent: number[] = []
  focus.respond = (operations) => {
    sent.push(operations.length)
    if (operations.length <= 12) return null
    clock += 10_000
    throw new Error('timeout')
  }
  await createWith(mac, titles)
  await sync(mac, focus)
  expect(sent.slice(0, 3)).toEqual([42, 21, 11])
  expect(await mac.unsentChanges()).toBe(0)
  expect(new Set(focus.received.map(({ id }) => id)).size).toBe(focus.received.length)
  time.mockRestore()
})

test('a request that was refused as a whole is not asked again after a failure', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const titles = Array.from({ length: 40 }, (_, index) => (index % 3 ? 'Дело ' + index : wrong))
  let requests = 0
  const refused: string[] = []
  focus.respond = (operations) => {
    // Every third request gets no answer.
    if (++requests % 3 === 0) throw new Error('timeout')
    if (!operations.some((operation) => titleOf(operation) === wrong)) return null
    refused.push(operations.map(({ id }) => id).join())
    return 'invalid'
  }
  await createWith(mac, titles)
  await sync(mac, focus)
  expect(new Set(refused).size).toBe(refused.length)
  const [shown] = await itemsOf(mac, today, 'today')
  expect(shown!.children.filter(({ delivery }) => delivery.state === 'confirmed')).toHaveLength(26)
  expect(new Set(focus.received.map(({ id }) => id)).size).toBe(focus.received.length)
}, 30_000)
