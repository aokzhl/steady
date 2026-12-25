import type { DetailsRecord } from '@steady/task-sync'
import { autorun } from 'mobx'
import { expect, test } from 'vitest'
import {
  createFakeSpace,
  label,
  occurrence,
  project,
  row,
  snapshot,
  task,
  today,
} from './tooling/fake-space.ts'

const records = {
  projects: [project('home', 'Дом'), project('work', 'Работа')],
  labels: [label('urgent', 'срочно'), label('later', 'потом')],
}
/** «Зарядка» on two days, «Отчёт» with two subtasks, one of them done. */
const everything = () =>
  snapshot({
    ...records,
    tasks: [
      task('exercise', 'Зарядка', { projectId: 'home', labelIds: ['later'] }),
      task('report', 'Отчёт', { projectId: 'work' }),
      ...[task('text', 'Текст', { projectId: 'work' }), task('sums', 'Цифры')],
    ],
    occurrences: [
      occurrence('wed', 'exercise'),
      occurrence('thu', 'exercise', { scheduledOn: '2026-12-24' }),
      ...[occurrence('r', 'report'), occurrence('t', 'text')],
      occurrence('s', 'sums', { completed: true }),
    ],
    list: [
      row('wed'),
      row('r', { children: [row('t'), row('s')], progress: { done: 1, total: 2 } }),
    ],
  })

async function openTasks(first = everything()) {
  const fake = createFakeSpace()
  await fake.space.place.restore()
  const stop = fake.space.watch()
  fake.send(first)
  return { ...fake, stop, tasks: fake.space.tasks }
}

/** What each of the occurrences shows, each time it changes. */
function drawn(tasks: Awaited<ReturnType<typeof openTasks>>['tasks'], ids: string[]) {
  const all: string[] = []
  for (const id of ids)
    autorun(() => {
      const shown = tasks.occurrence(id)!
      const { title, project: own } = shown.task
      all.push([id, title, own?.name ?? '-', shown.completed ? 'x' : 'o'].join(' '))
    })
  return () => all.splice(0)
}

test('a record finds its relations, and only what shows a change hears of it', async () => {
  const { tasks, send } = await openTasks()
  const take = drawn(tasks, ['wed', 'thu', 'r'])
  expect(take()).toEqual(['wed Зарядка Дом o', 'thu Зарядка Дом o', 'r Отчёт Работа o'])
  expect(tasks.occurrence('wed')!.task.labels.map(({ name }) => name)).toEqual(['потом'])

  send(everything())
  expect(take()).toEqual([])
  const renamed = everything()
  renamed.tasks[0] = task('exercise', 'Бег', { projectId: 'home' })
  send(renamed)
  expect(take()).toEqual(['wed Бег Дом o', 'thu Бег Дом o'])
  send({ ...renamed, projects: [project('home', 'Дом'), project('work', 'Офис')] })
  expect(take()).toEqual(['r Отчёт Офис o'])
})

test('a row does not hear of what it does not show of its project and labels', async () => {
  const { tasks, send } = await openTasks()
  let drawings = 0
  autorun(() => void (tasks.itemOf(tasks.rows![0]!) && drawings++))
  const counted = everything()
  counted.projects = counted.projects.map((own) => ({ ...own, open: own.open + 1 }))
  counted.labels = counted.labels.map((own) => ({ ...own, delivery: { state: 'pending' } }))
  send(counted)
  expect(drawings).toBe(1)
})

test('the list keeps its rows while only what they show changes', async () => {
  const { tasks, send } = await openTasks()
  let lists = 0
  autorun(() => void (tasks.rows && lists++))
  const marked = everything()
  marked.occurrences[0] = occurrence('wed', 'exercise', { completed: true })
  send(marked)
  expect(lists).toBe(1)
  send({ ...marked, list: [row('wed')] })
  expect(lists).toBe(2)
})

test('a row stays the same one until what the list says of it changes', async () => {
  const { tasks, send } = await openTasks()
  const [wed, report] = tasks.rows!
  const next = everything()
  next.list![1] = { ...next.list![1]!, progress: { done: 2, total: 2 } }
  next.list!.push(row('thu'))
  send(next)
  expect(tasks.rows![0]).toBe(wed)
  expect(tasks.rows![1]).not.toBe(report)
  const { rows } = tasks
  send(structuredClone(next))
  expect(tasks.rows).toBe(rows)
})

test('a row and the details read as the items of the lists', async () => {
  const { tasks, send } = await openTasks()
  expect(tasks.itemOf(tasks.rows![1]!)).toMatchObject({
    ...{ id: 'r', taskId: 'report', title: 'Отчёт', progress: { done: 1, total: 2 } },
    project: { id: 'work', name: 'Работа' },
    children: [{ title: 'Текст' }, { title: 'Цифры', completed: true }],
  })
  const deliveries = {} as DetailsRecord['deliveries']
  const revisions = { title: 3 } as DetailsRecord['revisions']
  const details = { id: 'r', note: 'к пятнице', pomodoroPlan: null, parentPlan: null }
  send({
    ...everything(),
    details: { ...details, deliveries, revisions, subtasks: [row('t'), row('s')] },
  })
  await tasks.occurrence('t')!.setCompleted(true)
  await tasks.task('report')!.rename('Отчёт за год')
  const open = tasks.openDetails!
  expect(open.item('all', today)).toMatchObject({
    ...{ title: 'Отчёт за год', progress: { done: 2, total: 2 } },
    group: { kind: 'project', project: 'work' },
  })
  // The revision is of the title that was listed.
  expect([open.listed.title, open.revisions.title, open.note]).toEqual(['Отчёт', 3, 'к пятнице'])
})

test('a command reaches a task no screen shows any more', async () => {
  const { tasks, api, send } = await openTasks()
  send(snapshot(records))
  expect(await tasks.taskFor('exercise').rename('Бег', 2)).toBe(true)
  expect(api.tasks.renameTask).toHaveBeenCalledWith('exercise', 'Бег', 2)
  api.tasks.setCompleted.mockRejectedValueOnce(new Error('disk'))
  expect(await tasks.occurrenceFor({ id: 'wed' }).setCompleted(true)).toBe(false)
  expect(tasks.problem('completed')?.id).toBe('wed')
})

test('a mark shows at once wherever the occurrence does, and goes back if it is not saved', async () => {
  const { tasks, api } = await openTasks()
  const text = tasks.occurrence('t')!
  const report = tasks.rows![1]!
  expect(tasks.progressOf(report)).toEqual({ done: 1, total: 2 })
  api.tasks.setCompleted.mockRejectedValueOnce(new Error('disk'))
  const marking = text.setCompleted(true)
  expect([text.completed, text.isMarking]).toEqual([true, true])
  expect(tasks.progressOf(report)).toEqual({ done: 2, total: 2 })
  expect(await marking).toBe(false)
  expect([text.completed, text.isMarking]).toEqual([false, false])
  expect(tasks.progressOf(report)).toEqual({ done: 1, total: 2 })
  expect(tasks.problem('completed')).toEqual({
    ...{ id: 't', refused: false },
    text: 'Не удалось изменить отметку. Повторите попытку.',
  })
  // A command of another kind does not take it away.
  await tasks.task('report')!.setPriority('high')
  expect(tasks.problem('completed')).not.toBeNull()
  await text.setCompleted(true)
  expect(tasks.problem('completed')).toBeNull()
})

test('of a mark and a skip the later one shows', async () => {
  const { tasks, api } = await openTasks()
  const week = tasks.occurrence('wed')!
  await Promise.all([week.setCompleted(true), week.setSkipped(true)])
  expect([week.completed, week.skipped]).toEqual([false, true])
  await week.setCompleted(true)
  expect([week.completed, week.skipped]).toEqual([true, false])
  api.tasks.setSkipped.mockRejectedValueOnce(new Error('Error: Сначала нажмите «Стоп».'))
  expect(await week.setSkipped(true)).toBe(false)
  expect(tasks.problem('skipped')).toMatchObject({ text: 'Сначала нажмите «Стоп».', refused: true })
})

test('changes of several fields neither wait for each other nor take each other back', async () => {
  const { tasks, api, send } = await openTasks()
  const exercise = tasks.task('exercise')!
  let fail = () => {}
  api.tasks.setTaskProject.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error('disk')))),
  )
  const moving = exercise.setProject('work')
  await exercise.setPriority('high')
  await Promise.all([exercise.setLabel('urgent', true), exercise.setLabel('later', false)])
  expect(exercise.project?.name).toBe('Работа')
  fail()
  expect(await moving).toBe(false)
  expect([exercise.project?.name, exercise.priority]).toEqual(['Дом', 'high'])
  expect(exercise.labels.map(({ id }) => id)).toEqual(['urgent'])
  // The list has all of it by now, and from then on it decides.
  send(everything())
  expect([exercise.priority, exercise.labelIds]).toEqual([null, ['later']])
})

test('a failed label leaves the other one that was chosen with it', async () => {
  const { tasks, api } = await openTasks()
  const exercise = tasks.task('exercise')!
  api.tasks.setTaskLabel.mockRejectedValueOnce(new Error('disk'))
  await Promise.all([exercise.setLabel('later', false), exercise.setLabel('urgent', true)])
  expect(exercise.labels.map(({ id }) => id)).toEqual(['urgent', 'later'])
})

test('a title shows only once it is saved', async () => {
  const { tasks, api } = await openTasks()
  const exercise = tasks.task('exercise')!
  const saving = exercise.rename('Бег', 3)
  expect(exercise.title).toBe('Зарядка')
  expect(await saving).toBe(true)
  expect(exercise.title).toBe('Бег')
  expect(api.tasks.renameTask).toHaveBeenCalledWith('exercise', 'Бег', 3)
})

test('a move gives what undoes it, and a schedule what goes on', async () => {
  const { tasks, api } = await openTasks()
  const wed = tasks.occurrence('wed')!
  expect(await wed.move(null)).toEqual({ occurrence: 'wed', from: today, to: null })
  expect(wed.scheduledOn).toBeNull()
  const next = { ...occurrence('fri', 'exercise'), title: 'Зарядка' }
  api.tasks.setSchedule.mockResolvedValueOnce(next)
  const schedule = { day: '2026-12-25', plannedTime: 600 }
  expect(await wed.setSchedule(schedule, { schedule: 1 })).toEqual({ next })
  expect([wed.scheduledOn, wed.plannedTime]).toEqual(['2026-12-25', 600])
  api.tasks.moveTask.mockRejectedValueOnce(new Error('disk'))
  expect(await wed.move(today)).toBeNull()
})

test('a task that left every screen is not kept', async () => {
  const { tasks, send } = await openTasks()
  send(snapshot(records))
  expect([tasks.task('exercise'), tasks.occurrence('wed'), tasks.rows]).toEqual([null, null, null])
})
