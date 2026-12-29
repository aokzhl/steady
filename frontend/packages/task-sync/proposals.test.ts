import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type {
  AcceptedTasks,
  ProposalAnswer,
  ProposalResult,
  ProposedTask,
  Repeat,
  TaskSpace,
} from '@steady/task-sync'
import {
  proposalChangedProblem,
  proposalId,
  proposalStatus,
  proposedDayLabel,
  proposedDays,
  readChange,
  repeatWords,
} from '@steady/task-sync/proposal'
import { sessionOwnerProblem } from '@steady/task-sync/time-session'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { isEmpty, itemsOf, outline } from './tooling/watches.ts'

// The clock of the tests is on Wednesday.
const today = '2026-12-23'
const tomorrow = '2026-12-24'
const monday = '2026-12-28'
const mondays: Repeat = { kind: 'days', days: [1] }

const { open, closeAll } = testSpaces()
const message = '7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d'
const proposal = proposalId(message, 'call_AbC')

const task = (title: string, more: Partial<ProposedTask> = {}): ProposedTask => ({
  ...{ title, day: null, time: null, project: null, labels: [], repeat: null, subtasks: [] },
  ...more,
})
const change = (...tasks: ProposedTask[]): AcceptedTasks => ({
  ...{ kind: 'create', tasks: tasks.map((each, index) => ({ ...each, index })) },
})
const phrase = change(
  task('Сходить к врачу', { day: tomorrow, time: '10:00' }),
  task('Собрать документы', { day: '2026-12-30', subtasks: ['Паспорт', 'Справка'] }),
  task('Зал', { day: monday, repeat: mondays, subtasks: ['Разминка'] }),
)

const stateOf = (answer: ProposalAnswer) => {
  if ('state' in answer) return answer.state
  throw new Error('problem' in answer ? answer.problem : answer.stale)
}
const createdBy = (answer: ProposalAnswer) => {
  const { result } = stateOf(answer)
  if (result?.status !== 'applied' || !('tasks' in result)) throw new Error('Nothing was created')
  return result.tasks
}
const titles = async (tasks: TaskSpace) => outline(await itemsOf(tasks, today, 'all')).sort()
const allOfPhrase = [
  ...['Зал', 'Зал › Разминка', 'Собрать документы', 'Собрать документы › Паспорт'],
  ...['Собрать документы › Справка', 'Сходить к врачу'],
]

describe('a Proposal of new tasks', () => {
  test('creates them with all their fields, and nothing before', async () => {
    const tasks = open(accountA)
    const project = await tasks.createProject({ name: 'Личное' })
    const label = await tasks.createLabel({ name: 'важное' })
    const [doctor, documents, gym] = phrase.tasks
    const whole = { ...doctor!, project: project.id, labels: [label.id] }
    expect(
      await tasks.checkChange(proposal, { kind: 'create', tasks: [whole, documents!, gym!] }),
    ).toEqual([])
    expect(await tasks.readProposal(proposal, null)).toEqual({
      ...{ result: null, version: 0, isTold: true },
    })
    expect(await isEmpty(tasks)).toBe(true)

    const change: AcceptedTasks = { kind: 'create', tasks: [whole, documents!, gym!] }
    const answer = await tasks.applyProposal(proposal, change)
    // The model is told what there is now, by the ids of the tasks.
    const created = createdBy(answer)
    expect(created).toMatchObject([
      {
        ...{ title: 'Сходить к врачу', day: tomorrow, time: '10:00', repeat: null, subtasks: [] },
        ...{ project: project.id, labels: [label.id] },
      },
      { title: 'Собрать документы', time: null, project: null },
      { title: 'Зал', day: monday, repeat: mondays, subtasks: [{ title: 'Разминка' }] },
    ])
    expect(created[1]!.subtasks.map(({ title }) => title)).toEqual(['Паспорт', 'Справка'])
    expect(stateOf(answer)).toMatchObject({ version: 1, isTold: false })

    const items = await itemsOf(tasks, today, 'all')
    expect(outline(items).sort()).toEqual(allOfPhrase)
    expect(items.find(({ taskId }) => taskId === created[0]!.id)).toMatchObject({
      ...{ scheduledOn: tomorrow, plannedTime: 600 },
      ...{ project: { name: 'Личное' }, labels: [{ name: 'важное' }] },
    })
    expect(items.find(({ taskId }) => taskId === created[2]!.id)).toMatchObject({
      ...{ scheduledOn: monday, series: { period: 'day', on: monday } },
    })
  })

  test('creates only what the user left chosen, as they corrected it', async () => {
    const tasks = open(accountA)
    const [doctor, , gym] = phrase.tasks
    const corrected = { ...doctor!, title: '  Терапевт ', day: null, time: null }
    await tasks.applyProposal(proposal, { kind: 'create', tasks: [corrected, gym!] })
    expect(await titles(tasks)).toEqual(['Зал', 'Зал › Разминка', 'Терапевт'])
    const nothing = proposalId(message, 'call-2')
    expect(await tasks.applyProposal(nothing, { kind: 'create', tasks: [] })).toEqual({
      problem: 'Выберите хотя бы одну задачу.',
    })
  })

  test('is applied once, also after a restart', async () => {
    const tasks = open(accountA)
    const [first, second] = await Promise.all([
      tasks.applyProposal(proposal, phrase),
      tasks.applyProposal(proposal, phrase),
    ])
    expect(second).toEqual(first)
    await closeAll()
    const again = open(accountA)
    expect(await again.readProposal(proposal, null)).toEqual(stateOf(first))
    const corrected = change(task('Другое'))
    expect(await again.applyProposal(proposal, corrected)).toEqual(first)
    expect(await titles(again)).toEqual(allOfPhrase)
  })

  test('that cannot be applied as a whole changes nothing', async () => {
    const tasks = open(accountA)
    const project = await tasks.createProject({ name: 'Обучение' })
    const label = await tasks.createLabel({ name: 'чтение' })
    const last = task('Прочитать главу', { project: project.id, labels: [label.id] })
    const both = change(phrase.tasks[0]!, last)
    // Both were there when the card came.
    expect(await tasks.checkChange(proposal, both)).toEqual([])
    await tasks.archiveProject(project.id)
    await tasks.deleteLabel(label.id)
    expect(await tasks.applyProposal(proposal, both)).toEqual({
      problem: 'Проект в архиве. Выберите другой.',
    })
    expect(await isEmpty(tasks)).toBe(true)
    expect(proposalStatus(await tasks.readProposal(proposal, null))).toBe('pending')
    // A deleted label only stays away from the task.
    const moved = change(phrase.tasks[0]!, { ...last, project: null })
    expect(createdBy(await tasks.applyProposal(proposal, moved))[1]).toMatchObject({ labels: [] })
  })

  test('found valid stays so while the card waits, whatever becomes of its project', async () => {
    const tasks = open(accountA)
    const project = await tasks.createProject({ name: 'Обучение' })
    const both = change(task('Прочитать главу', { project: project.id }))
    expect(await tasks.checkChange(proposal, both)).toEqual([])
    await tasks.archiveProject(project.id)
    await closeAll()
    const again = open(accountA)
    expect(await again.checkChange(proposal, both)).toEqual([])
    expect(proposalStatus(await again.readProposal(proposal, null))).toBe('pending')
    expect(await again.checkChange(proposalId(message, 'call-2'), both)).toHaveLength(1)
  })

  test('declined changes nothing and takes no other decision', async () => {
    const tasks = open(accountA)
    const declined = await tasks.declineProposal(proposal, { byMessage: false })
    expect(declined.result).toEqual({ status: 'cancelled', closed_by_message: false })
    expect(stateOf(await tasks.applyProposal(proposal, phrase))).toEqual(declined)
    expect(await tasks.declineProposal(proposal, { byMessage: true })).toEqual(declined)
    expect(await isEmpty(tasks)).toBe(true)
  })
})

describe('«Отменить»', () => {
  test('takes away what was created, and the Proposal can be applied again', async () => {
    const tasks = open(accountA)
    const first = await tasks.applyProposal(proposal, phrase)
    const undone = await tasks.undoProposal(proposal, null)
    expect(stateOf(undone)).toEqual({ result: null, version: 2, isTold: false })
    expect(await isEmpty(tasks)).toBe(true)
    for (const list of ['deleted', 'completed'] as const)
      expect(await itemsOf(tasks, today, list)).toEqual([])
    // Repeating it changes nothing.
    expect(await tasks.undoProposal(proposal, null)).toEqual(undone)
    expect(createdBy(await tasks.applyProposal(proposal, phrase))).toEqual(createdBy(first))
    expect(await titles(tasks)).toEqual(allOfPhrase)
  })

  const changes: Record<string, (tasks: TaskSpace, id: string, occurrence: string) => unknown> = {
    'a new title': (tasks, id) => tasks.renameTask(id, 'Стоматолог'),
    'a note': (tasks, id) => tasks.setNote(id, 'Взять анализы'),
    'a priority': (tasks, id) => tasks.setPriority(id, 'high'),
    'a mark': (tasks, _id, occurrence) => tasks.setCompleted(occurrence, true),
    'another day': (tasks, _id, occurrence) =>
      tasks.moveTask({ occurrence, from: tomorrow, to: monday }),
    'a subtask': (tasks, id) => tasks.addChild(id, { title: 'Взять полис' }),
  }
  test.each(Object.entries(changes))('is refused as a whole after %s', async (_name, touch) => {
    const tasks = open(accountA)
    const [doctor] = createdBy(await tasks.applyProposal(proposal, phrase))
    const items = await itemsOf(tasks, today, 'all')
    await touch(tasks, doctor!.id, items.find(({ taskId }) => taskId === doctor!.id)!.id)
    expect(await tasks.undoProposal(proposal, null)).toEqual({ problem: proposalChangedProblem })
    expect(proposalStatus(await tasks.readProposal(proposal, null))).toBe('applied')
    const { length } = await itemsOf(tasks, today, 'all')
    expect(length + (await itemsOf(tasks, today, 'completed')).length).toBe(3)
  })

  test('is refused after a day of a series is done', async () => {
    const tasks = open(accountA)
    const gym = change(task('Зал', { day: monday, repeat: mondays }))
    await tasks.applyProposal(proposal, gym)
    const [item] = await itemsOf(tasks, today, 'all')
    await tasks.setCompleted(item!.id, true)
    expect(await tasks.undoProposal(proposal, null)).toEqual({ problem: proposalChangedProblem })
  })

  test('is refused during a session of a created task', async () => {
    const tasks = open(accountA)
    await tasks.applyProposal(proposal, change(task('Макет')))
    const [item] = await itemsOf(tasks, today, 'all')
    await tasks.startSession({ tool: 'stopwatch', occurrence: item!.id })
    expect(await tasks.undoProposal(proposal, null)).toEqual({ problem: sessionOwnerProblem })
    expect(await titles(tasks)).toEqual(['Макет'])
  })

  test('also takes away a task the user has deleted meanwhile', async () => {
    const tasks = open(accountA)
    const [doctor] = createdBy(await tasks.applyProposal(proposal, phrase))
    await tasks.deleteTask(doctor!.id)
    expect(proposalStatus(stateOf(await tasks.undoProposal(proposal, null)))).toBe('pending')
    expect(await itemsOf(tasks, today, 'deleted')).toEqual([])
  })
})

describe('what the service has heard', () => {
  const heard: ProposalResult = { status: 'cancelled', closed_by_message: true }

  test('gives way to a decision it has not heard of, and is kept after that', async () => {
    const tasks = open(accountA)
    expect(await tasks.readProposal(proposal, heard)).toEqual({
      ...{ result: heard, version: 0, isTold: true },
    })
    const applied = stateOf(await tasks.applyProposal(proposal, change(task('Макет'))))
    expect(await tasks.readProposal(proposal, heard)).toEqual(applied)
    // It hears of the first decision only after the second one: it does not know that yet.
    const undone = stateOf(await tasks.undoProposal(proposal, null))
    await tasks.keepTold(proposal, applied.version)
    expect(await tasks.readProposal(proposal, applied.result)).toEqual(undone)
    await tasks.keepTold(proposal, undone.version)
    expect((await tasks.readProposal(proposal, null)).isTold).toBe(true)
    // Another device has decided since.
    expect((await tasks.readProposal(proposal, heard)).result).toEqual(heard)
  })
})

describe('a Proposal applied on two devices', () => {
  const [doctor, documents, gym] = phrase.tasks

  test('makes no second tasks where the first ones have come already', async () => {
    const focus = fakeFocus()
    const [mac, other] = [device('mac', focus), device('other', focus)]
    const first = await mac.applyProposal(proposal, phrase)
    await sync(mac, focus)
    await sync(other, focus)
    const corrected = { ...phrase, tasks: [{ ...doctor!, title: 'Терапевт' }, documents!, gym!] }
    // What is there is told, not what was asked for.
    expect(createdBy(await other.applyProposal(proposal, corrected))).toEqual(createdBy(first))
    await sync(other, focus)
    expect(await titles(other)).toEqual(allOfPhrase)
    // There it is undone too, for all the devices.
    const { result } = stateOf(first)
    const third = device('third', focus)
    await sync(third, focus)
    expect(proposalStatus(stateOf(await third.undoProposal(proposal, result)))).toBe('pending')
    await sync(third, focus)
    expect(focus.rows.size).toBe(0)
  })

  test('is applied on the other one too, once its tasks have come', async () => {
    const focus = fakeFocus()
    const [mac, other] = [device('mac', focus), device('other', focus)]
    expect(await other.checkChange(proposal, phrase)).toEqual([])
    const first = await mac.applyProposal(proposal, phrase)
    await sync(mac, focus)
    await sync(other, focus)
    // The service has not heard of it from either of them.
    expect(await other.readProposal(proposal, null)).toMatchObject({
      ...{ result: { status: 'applied', tasks: createdBy(first) }, isTold: false },
    })
    // The card there still waited as the user wrote on.
    const declined = await other.declineProposal(proposal, { byMessage: true })
    expect(declined.result).toMatchObject({ status: 'applied', tasks: createdBy(first) })
    expect(proposalStatus(stateOf(await other.undoProposal(proposal, null)))).toBe('pending')
    expect(proposalStatus(await other.readProposal(proposal, null))).toBe('pending')
  })

  test('that do not know of each other ends with one set, as the first one has made it', async () => {
    const focus = fakeFocus()
    const [mac, other] = [device('mac', focus), device('other', focus)]
    await mac.applyProposal(proposal, { kind: 'create', tasks: [doctor!, documents!] })
    await sync(mac, focus)
    const corrected = { ...documents!, title: 'Документы', day: monday }
    await other.applyProposal(proposal, { kind: 'create', tasks: [corrected, gym!] })
    await sync(other, focus)
    await sync(mac, focus)
    for (const tasks of [mac, other]) {
      await expect.poll(() => titles(tasks)).toEqual(allOfPhrase)
      const deliveries = async () =>
        (await itemsOf(tasks, today, 'all')).map(({ delivery }) => delivery.state)
      await expect.poll(deliveries).toEqual(['confirmed', 'confirmed', 'confirmed'])
    }
  })
})

test('what the model has wrong is told by its place', async () => {
  const tasks = open(accountA)
  const archived = await tasks.createProject({ name: 'Старое' })
  await tasks.archiveProject(archived.id)
  const label = randomUUID()
  const wrong = [
    task(' ', { day: '2026-02-31', time: '10:00' }),
    task('Без дня', { time: '10:00', repeat: { kind: 'daily' } }),
    task('Чужой проект', { project: randomUUID(), labels: [label] }),
    task('Старый проект', { project: archived.id, subtasks: [''] }),
    task('Без дней', { day: today, repeat: { kind: 'days', days: [] } }),
  ]
  expect(await tasks.checkChange(proposal, { kind: 'create', tasks: wrong })).toEqual([
    'tasks[0].title: Введите название задачи.',
    'tasks[0].day: Такого дня нет.',
    'tasks[1].day: Повтору нужен первый день.',
    'tasks[1].time: Время без дня не бывает.',
    'tasks[2].project: Проект не найден. Выберите другой.',
    `tasks[2].labels: Метки ${label} нет.`,
    'tasks[3].project: Проект в архиве. Выберите другой.',
    'tasks[3].subtasks: Введите название задачи.',
    'tasks[4].repeat: Выберите хотя бы один день недели.',
  ])
  expect(await isEmpty(tasks)).toBe(true)
})

test('a task can go to the projects and labels that take it', async () => {
  const tasks = open(accountA)
  const archived = await tasks.createProject({ name: 'Старое' })
  await tasks.archiveProject(archived.id)
  const project = await tasks.createProject({ name: 'Личное' })
  const label = await tasks.createLabel({ name: 'важное' })
  const { projects, labels } = await tasks.readAssignable()
  expect(projects.map(({ id, name }) => [id, name])).toEqual([[project.id, 'Личное']])
  expect(labels).toEqual([label])
})

describe('the card', () => {
  test('begins a repeat on the first day the rule gives', () => {
    const { tasks } = readChange({
      ...{ kind: 'create', tasks: [task('Зал', { day: today, repeat: mondays })] },
    })
    expect(tasks[0]!.day).toBe(monday)
  })

  test.each<[Partial<ProposedTask>, string]>([
    [{ day: tomorrow, time: '10:00' }, 'Завтра, 10:00'],
    [{ day: '2026-12-30' }, '30 дек.'],
    [{}, 'Без даты'],
    [{ day: today, repeat: { kind: 'weekly' } }, 'Эта неделя'],
  ])('tells the day of %j as «%s»', (more, label) => {
    expect(proposedDayLabel(task('Дело', more), today)).toBe(label)
  })

  test('offers the near days, and to a repeat only its own', () => {
    expect(proposedDays(null, today)).toEqual([
      { label: 'Сегодня', day: today },
      { label: 'Завтра', day: tomorrow },
      { label: 'Пятница', day: '2026-12-25' },
      { label: 'Понедельник', day: monday },
      { label: 'Среда', day: '2026-12-30' },
      { label: 'Без даты', day: null },
    ])
    expect(proposedDays(mondays, today).map(({ label }) => label)).toEqual([
      ...['28 дек.', '4 янв. 2027', '11 янв. 2027', '18 янв. 2027'],
    ])
    expect(proposedDays({ kind: 'weekly' }, today)).toEqual([
      { label: 'Эта неделя', day: today },
      { label: 'Неделя 28 дек. – 3 янв. 2027', day: monday },
    ])
  })

  test.each<[Repeat, string]>([
    [{ kind: 'days', days: [4, 2, 7] }, 'по вторникам, четвергам и воскресеньям'],
    [mondays, 'по понедельникам'],
    [{ kind: 'weekdays' }, 'по будням'],
    [{ kind: 'daily' }, 'каждый день'],
    [{ kind: 'weekly' }, 'раз в неделю'],
  ])('tells the repeat %j as «%s»', (repeat, words) => {
    expect(repeatWords(repeat)).toBe(words)
  })
})
