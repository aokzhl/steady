import { firstView } from '@steady/task-sync/view-state'
import { autorun } from 'mobx'
import { expect, test } from 'vitest'
import { createFakeSpace, occurrence, row, snapshot, task, today } from './tooling/fake-space.ts'

const [thu, fri] = ['2026-12-24', '2026-12-25']
const week = { period: 'week', on: '2026-12-21', rule: [] } as never
/** «Врач» and «Обед» today, «Ужин» on Thursday, «Идея» without a day and «Итоги» of this week. */
const month = () =>
  snapshot({
    tasks: ['doctor', 'lunch', 'dinner', 'idea', 'review'].map((id) => task(id, id)),
    occurrences: [
      occurrence('doctor', 'doctor', { plannedTime: 600 }),
      occurrence('lunch', 'lunch', { plannedTime: 780 }),
      occurrence('dinner', 'dinner', { scheduledOn: thu, plannedTime: 720 }),
      occurrence('idea', 'idea', { scheduledOn: null }),
      occurrence('review', 'review', { scheduledOn: null, series: week }),
    ],
    calendar: {
      planned: [row('doctor'), row('lunch'), row('dinner')],
      undated: [row('idea')],
      week: [row('review')],
    },
  })

async function openCalendar() {
  const view = { ...firstView, module: 'calendar' } as const
  const fake = createFakeSpace({ view })
  await fake.space.place.restore()
  fake.space.watch()
  fake.send(month())
  const { calendar, tasks } = fake.space
  const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id)
  /** What each place shows, each time it is drawn. */
  const drawn: string[] = []
  const places = { [today]: 0, [thu]: 0, [fri]: 0 }
  for (const day of Object.keys(places))
    autorun(() => void drawn.push(day.slice(8) + ' ' + ids(calendar.rowsOn(day)).join()))
  autorun(() => void drawn.push('undated ' + ids(calendar.undated).join()))
  autorun(() => void drawn.push('week ' + ids(calendar.week).join()))
  return { ...fake, calendar, tasks, take: () => drawn.splice(0) }
}

test('each place has its own tasks, and a new snapshot of the same draws none', async () => {
  const { take, send } = await openCalendar()
  expect(take()).toEqual([
    ...['23 doctor,lunch', '24 dinner', '25 '],
    ...['undated idea', 'week review'],
  ])
  send(month())
  expect(take()).toEqual([])
  const renamed = month()
  renamed.tasks[0] = task('doctor', 'Врач')
  send(renamed)
  expect(take()).toEqual([])
})

test('a task that is being moved is on its new day at once, and draws only the two of them', async () => {
  const { take, tasks, send, api } = await openCalendar()
  take()
  let fail = () => {}
  api.tasks.moveTask.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error('disk')))),
  )
  const moving = tasks.occurrence('doctor')!.move(thu)
  // By its time among the others of the day.
  expect(take()).toEqual(['23 lunch', '24 doctor,dinner'])
  // What another device changes meanwhile does not bring it back.
  send(month())
  expect(take()).toEqual([])
  fail()
  expect(await moving).toBeNull()
  expect(take()).toEqual(['23 doctor,lunch', '24 dinner'])
})

test('a task goes to the group of its kind without a day, and one of them to a day', async () => {
  const { take, tasks } = await openCalendar()
  take()
  await tasks.occurrence('doctor')!.move(null)
  expect(take()).toEqual(['23 lunch', 'undated doctor,idea'])
  await tasks.occurrence('review')!.move(fri)
  expect(take()).toEqual(['25 review', 'week '])
})

test('a mark takes the task out of its day, unless the done ones show', async () => {
  const { take, tasks, space, calendar } = await openCalendar()
  take()
  await tasks.occurrence('lunch')!.setCompleted(true)
  await tasks.occurrence('idea')!.setCompleted(true)
  expect(take()).toEqual(['23 doctor', 'undated '])
  expect([calendar.countIn('2026-12'), calendar.countIn('2027-01')]).toEqual([
    { all: 3, shown: 2 },
    { all: 0, shown: 0 },
  ])
  space.place.moveCalendar({ completed: true })
  // The groups without a day have the open tasks only.
  expect(take()).toEqual(['23 doctor,lunch'])
  expect(calendar.countIn('2026-12')).toEqual({ all: 3, shown: 3 })
})

test('a done task with an open subtask still has something to do', async () => {
  const { take, send } = await openCalendar()
  take()
  const next = month()
  next.tasks.push(task('call', 'call'))
  next.occurrences[0] = occurrence('doctor', 'doctor', { completed: true, plannedTime: 600 })
  next.occurrences.push(occurrence('call', 'call'))
  next.calendar!.planned[0] = row('doctor', { children: [row('call')] })
  send(next)
  expect(take()).toEqual(['23 doctor,lunch'])
})

test('a task that was done meanwhile is found though it shows no more', async () => {
  const { calendar, send } = await openCalendar()
  const next = month()
  next.occurrences[0] = occurrence('doctor', 'doctor', { completed: true, plannedTime: 600 })
  send(next)
  expect(calendar.rowsOn(today).map(({ id }) => id)).toEqual(['lunch'])
  expect(calendar.find('doctor')?.id).toBe('doctor')
})

test('a task is found wherever it is now, until the calendar has it no more', async () => {
  const { calendar, tasks, send, space } = await openCalendar()
  await tasks.occurrence('doctor')!.move(null)
  expect(calendar.find('doctor')?.id).toBe('doctor')
  expect(calendar.find('gone')).toBeNull()
  expect([calendar.isRead, calendar.rows.length]).toEqual([true, 5])
  send(snapshot())
  expect([calendar.isRead, calendar.find('doctor'), calendar.rowsOn(today)]).toEqual([
    ...[false, null],
    [],
  ])
  expect(space.tasks.calendar).toBeNull()
})
