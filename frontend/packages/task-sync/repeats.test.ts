import { createHash } from 'node:crypto'
import { afterEach, describe, expect, test } from 'vitest'

import type { ListContext, ProjectListItem, TaskSpace } from '@steady/task-sync'
import { restoreProblem } from '@steady/task-sync/subtask'
import { newDraft } from '@steady/task-sync/task-draft'
import { repeatedParentProblem, seriesChildrenProblem } from '@steady/task-sync/task-refusal'
import { localDay } from '@steady/task-sync/task-list'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import {
  addSeries,
  countsOf,
  daysOf,
  detailsOf,
  itemsOf,
  outline,
  periodOf,
  ticking,
  when,
} from './tooling/watches.ts'

const { open, closeAll, databaseOf } = testSpaces()
// A Wednesday.
const today = '2026-12-23'
const daily = { kind: 'daily' } as const
const lists = ['today', 'tomorrow', 'next7', 'all', 'inbox', 'completed'] as const

const daysIn = async (tasks: TaskSpace, list: ListContext, day = today) =>
  daysOf(await itemsOf(tasks, day, list))
const everyList = async (tasks: TaskSpace, day = today) =>
  Object.fromEntries(
    await Promise.all(lists.map(async (list) => [list, await daysIn(tasks, list, day)])),
  )
const occurrenceIn = async (tasks: TaskSpace, list: ListContext, day = today) => {
  const [item] = await itemsOf(tasks, day, list)
  return item!
}
/** As `uuid.uuid5`, apart from the package. */
function uuid5(namespace: string, name: string) {
  const hash = createHash('sha1').update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
  const id = hash.update(name).digest().subarray(0, 16)
  id[6] = (id[6]! & 0x0f) | 0x50
  id[8] = (id[8]! & 0x3f) | 0x80
  return id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
const rowsOf = (tasks: TaskSpace) =>
  databaseOf(tasks).getAll<Record<string, unknown>>(
    'SELECT * FROM task_occurrences ORDER BY source_on, scheduled_on',
  )

describe.each(['guest', accountA])('the series of %s', (owner) => {
  const start = (moment?: string) => open(owner, ticking(moment))

  test('shows its days in every list, also after the file is opened anew', async () => {
    const tasks = start()
    const created = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    expect(created).toMatchObject({ title: 'Прогулка', scheduledOn: today, completed: false })
    const expected = {
      today: [today],
      tomorrow: ['2026-12-24'],
      next7: [today],
      all: [today],
      inbox: [today],
      completed: [],
    }
    expect(await everyList(tasks)).toEqual(expected)
    // Nothing is stored for the days nobody touched.
    expect(await rowsOf(tasks)).toEqual([])
    await closeAll()
    const reopened = start()
    expect(await everyList(reopened)).toEqual(expected)
    expect((await occurrenceIn(reopened, 'today')).id).toBe(created.id)
    expect(await countsOf(reopened, today)).toEqual({
      all: 1,
      today: 1,
      tomorrow: 1,
      next7: 1,
      inbox: 1,
    })
    expect(await when<boolean>((...on) => reopened.watchEmpty(...on))).toBe(false)
  })

  test('a mark is of one day, whose row is written once', async () => {
    const tasks = start()
    const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await tasks.setCompleted(id, true)
    expect(await everyList(tasks)).toEqual({
      today: [today + ' ✓'],
      tomorrow: ['2026-12-24'],
      next7: [today + ' ✓', '2026-12-24'],
      all: ['2026-12-24'],
      inbox: ['2026-12-24'],
      completed: [today + ' ✓'],
    })
    await tasks.setCompleted(id, true)
    await tasks.setCompleted(id, false)
    await tasks.setCompleted(id, false)
    expect(await daysIn(tasks, 'today')).toEqual([today])
    expect(await daysIn(tasks, 'completed')).toEqual([])
    await closeAll()
    const reopened = start()
    const again = await occurrenceIn(reopened, 'today')
    expect(again.id).toBe(id)
    await reopened.setCompleted(again.id, true)
    expect(await rowsOf(reopened)).toMatchObject([
      {
        id,
        period: 'day',
        source_on: today,
        scheduled_on: today,
        completed: 1,
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    ])
  })

  test('a day of a series that is gone takes no mark and no move', async () => {
    const tasks = start()
    const { id, taskId } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await tasks.undoCreation(taskId)
    await expect(tasks.setCompleted(id, true)).rejects.toThrow('не найдена')
    await expect(tasks.setSchedule(id, { day: '2026-12-25', plannedTime: null })).rejects.toThrow(
      'не найдена',
    )
    expect(await rowsOf(tasks)).toEqual([])
  })

  test('taking away a mark nobody made writes nothing', async () => {
    const tasks = start()
    const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await tasks.setCompleted(id, false)
    expect(await rowsOf(tasks)).toEqual([])
  })

  test('missed days are no debt, whether the series was looked at or not', async () => {
    const tasks = start()
    const { id } = await addSeries(tasks, 'Прогулка', { day: '2026-12-01', repeat: daily })
    await tasks.createTask({ title: 'Разовая', day: '2026-12-01' })
    // One of them was marked and unmarked, so it has a row.
    await tasks.setCompleted(id, true)
    await tasks.setCompleted(id, false)
    // The Mac slept for three weeks.
    const later = '2027-01-13'
    const items = await itemsOf(tasks, later, 'today')
    expect(items.map(({ title, scheduledOn, group }) => [title, scheduledOn, group.kind])).toEqual([
      ['Разовая', '2026-12-01', 'overdue'],
      ['Прогулка', later, 'project'],
    ])
    expect(await countsOf(tasks, later)).toMatchObject({ today: 2, all: 2, next7: 1 })
    expect(await daysIn(tasks, 'completed', later)).toEqual([])
    // They are still there to be looked at.
    const past = await periodOf(tasks, '2026-12-21', '2026-12-25')
    expect(daysOf(past)).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ])
  })

  test('a day that was missed can be marked afterwards', async () => {
    const tasks = start()
    await addSeries(tasks, 'Прогулка', { day: '2026-12-01', repeat: daily })
    const [missed] = await periodOf(tasks, '2026-12-20', '2026-12-20')
    await tasks.setCompleted(missed!.id, true)
    expect(await daysIn(tasks, 'completed')).toEqual(['2026-12-20 ✓'])
    expect(await daysIn(tasks, 'today')).toEqual([today])
    expect(await detailsOf(tasks, missed!.id)).toMatchObject({
      completed: true,
      scheduledOn: '2026-12-20',
    })
  })

  test('begins on its first day, which its rule may not give', async () => {
    const tasks = start()
    // Saturday.
    const created = await addSeries(tasks, 'Отчёт', {
      day: '2026-12-26',
      repeat: { kind: 'weekdays' },
    })
    expect(created.scheduledOn).toBe('2026-12-28')
    expect(await everyList(tasks)).toMatchObject({
      today: [],
      tomorrow: [],
      next7: ['2026-12-28'],
      all: ['2026-12-28'],
    })
    await addSeries(tasks, 'Каникулы', { day: '2027-01-02', repeat: { kind: 'days', days: [1] } })
    expect(await daysIn(tasks, 'next7')).toEqual(['2026-12-28'])
    expect(await daysIn(tasks, 'all')).toEqual(['2026-12-28', '2027-01-04'])
  })

  test('has one planned time for all its days', async () => {
    const tasks = start()
    await addSeries(tasks, 'Прогулка', { day: today, repeat: daily, plannedTime: 540 })
    await tasks.createTask({ title: 'Без времени', day: today })
    const items = await itemsOf(tasks, today, 'today')
    expect(items.map(({ title, plannedTime }) => [title, plannedTime])).toEqual([
      ['Прогулка', 540],
      ['Без времени', null],
    ])
    await tasks.setCompleted(items[0]!.id, true)
    expect((await occurrenceIn(tasks, 'completed')).plannedTime).toBe(540)
    expect((await rowsOf(tasks)).map((row) => row.planned_time)).toEqual([null, null])
  })

  test('its title, note, project, labels and priority are of every day', async () => {
    const tasks = start()
    const project = await tasks.createProject({ name: 'Личное' })
    const label = await tasks.createLabel({ name: 'здоровье' })
    const { id, taskId } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await tasks.setCompleted(id, true)
    await tasks.renameTask(taskId, 'Прогулка в парке')
    await tasks.setNote(taskId, 'Взять воду')
    await tasks.setPriority(taskId, 'high')
    await tasks.setTaskProject(taskId, project.id)
    await tasks.setTaskLabel(taskId, label.id, true)
    const next = await occurrenceIn(tasks, 'tomorrow')
    for (const occurrence of [id, next.id])
      expect(await detailsOf(tasks, occurrence)).toMatchObject({
        title: 'Прогулка в парке',
        note: 'Взять воду',
        priority: 'high',
        project: { name: 'Личное' },
        labels: [{ name: 'здоровье' }],
      })
    expect(await daysIn(tasks, 'inbox')).toEqual([])
    expect(await daysIn(tasks, { project: project.id })).toEqual(['2026-12-24'])
    expect(await daysIn(tasks, { label: label.id })).toEqual(['2026-12-24'])
    const [listed] = await when<ProjectListItem[]>((...on) => tasks.watchProjects({}, ...on))
    expect(listed!.open).toBe(1)
  })

  test('is deleted and restored as one task with its marks', async () => {
    const tasks = start('2026-12-23T09:00:00.000Z')
    const { id, taskId } = await addSeries(tasks, 'Прогулка', { day: '2026-12-21', repeat: daily })
    const before = await everyList(tasks)
    await tasks.deleteTask(taskId)
    expect(await daysIn(tasks, 'deleted')).toEqual([today])
    for (const list of lists) expect(await daysIn(tasks, list)).toEqual([])
    expect(await periodOf(tasks, '2026-12-21', '2026-12-27')).toEqual([])
    expect(await when<boolean>((...on) => tasks.watchEmpty(...on))).toBe(true)
    await expect(tasks.setCompleted(id, true)).rejects.toThrow('удалена')
    await expect(tasks.renameTask(taskId, 'Бег')).rejects.toThrow('удалена')
    await tasks.restoreTask(taskId)
    expect(await everyList(tasks)).toEqual(before)
    await tasks.setCompleted(id, true)
    // Weeks in «Удалённые» make no debt either.
    await tasks.deleteTask(taskId)
    expect(await daysIn(tasks, 'completed')).toEqual([])
    await tasks.restoreTask(taskId)
    expect(await daysIn(tasks, 'today', '2027-01-20')).toEqual(['2027-01-20'])
    expect(await daysIn(tasks, 'completed', '2027-01-20')).toEqual([today + ' ✓'])
  })

  test('of an archived project is only read, and comes back without a debt', async () => {
    const tasks = start()
    const project = await tasks.createProject({ name: 'Студия' })
    const { id } = await addSeries(tasks, 'Планёрка', {
      day: '2026-12-01',
      repeat: daily,
      project: project.id,
    })
    await tasks.setCompleted(id, true)
    await tasks.archiveProject(project.id)
    for (const list of ['today', 'tomorrow', 'next7', 'all'] as const)
      expect(await daysIn(tasks, list)).toEqual([])
    expect(await daysIn(tasks, { project: project.id })).toEqual(['2026-12-24'])
    expect(await daysIn(tasks, 'completed')).toEqual([today + ' ✓'])
    await expect(tasks.setCompleted(id, false)).rejects.toThrow('архиве')
    await tasks.restoreProject(project.id)
    expect(await daysIn(tasks, 'today', '2027-02-01')).toEqual(['2027-02-01'])
  })

  test('undoing its creation leaves nothing', async () => {
    const tasks = start()
    const { id, taskId } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await tasks.setCompleted(id, true)
    await tasks.undoCreation(taskId)
    for (const list of lists) expect(await daysIn(tasks, list)).toEqual([])
    expect(await rowsOf(tasks)).toEqual([])
    expect(await detailsOf(tasks, id)).toBeNull()
  })

  test('is found as one task by its title and note', async () => {
    const tasks = start()
    const { id, taskId } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await tasks.setNote(taskId, 'Взять воду')
    await tasks.setCompleted(id, true)
    const search = async (query: string, list: ListContext, everywhere = false) => {
      const { results, total } = await tasks.searchTasks({
        query,
        list,
        filter: { period: 'all', labels: [], match: 'any' },
        today,
        everywhere,
      })
      expect(total).toBe(results.length)
      return results.map(({ item, opens }) => [item.scheduledOn, opens])
    }
    expect(await search('прог', 'today', true)).toEqual([['2026-12-24', 'all']])
    expect(await search('воду', 'today')).toEqual([[today, null]])
    expect(await search('прог', 'completed')).toEqual([[today, null]])
    expect(await search('прог', 'inbox')).toEqual([['2026-12-24', null]])
    await tasks.deleteTask(taskId)
    expect(await search('прог', 'deleted')).toEqual([['2026-12-24', null]])
    expect(await search('прог', 'today', true)).toEqual([])
  })

  test('its open day is the place to return to, though it has no row', async () => {
    const tasks = start()
    await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    const { id } = await occurrenceIn(tasks, 'tomorrow')
    await tasks.saveViewState({ occurrence: id })
    await closeAll()
    const reopened = start()
    expect((await reopened.readViewState()).occurrence).toBe(id)
    expect(await detailsOf(reopened, id)).toMatchObject({ scheduledOn: '2026-12-24' })
    await reopened.setCompleted(id, true)
    expect(await daysIn(reopened, 'completed')).toEqual(['2026-12-24 ✓'])
    await closeAll()
    // The next start knows nothing of the ids of this one, which this day of the series stands for.
    const { taskId } = await occurrenceIn(start(), 'all')
    await closeAll()
    const unseen = uuid5(taskId, 'day/2027-03-01')
    const place = { occurrence: unseen, occurrence_task: taskId, occurrence_day: '2027-03-01' }
    const next = start()
    for (const [column, value] of Object.entries(place))
      await databaseOf(next).execute(`UPDATE view_state SET ${column} = ?`, [value])
    expect((await next.readViewState()).occurrence).toBe(unseen)
    expect(await detailsOf(next, unseen)).toMatchObject({ scheduledOn: '2027-03-01' })
    // Another place forgets it.
    const { id: oneOff } = await next.createTask({ title: 'Разовая', day: today })
    await next.saveViewState({ occurrence: oneOff })
    const stored = await databaseOf(next).get('SELECT * FROM view_state')
    expect(stored).toMatchObject({ occurrence_task: null, occurrence_day: null })
    await closeAll()
    expect(await detailsOf(start(), oneOff)).toMatchObject({ title: 'Разовая', series: null })
  })

  test('takes a repeat only with a day and with days of the week', async () => {
    const tasks = start()
    const draft = { ...newDraft('inbox', today), title: 'Прогулка' }
    await expect(tasks.saveDraft({ ...draft, repeat: daily })).rejects.toThrow('с датой')
    for (const days of [[], [0], [8]])
      await expect(
        tasks.saveDraft({ ...draft, day: today, repeat: { kind: 'days', days } }),
      ).rejects.toThrow('хотя бы один день')
    await tasks.saveDraft({ ...draft, day: today, repeat: { kind: 'days', days: [3, 1] } })
    expect((await tasks.readDraft())!.repeat).toEqual({ kind: 'days', days: [3, 1] })
    expect((await tasks.createTaskFromDraft()).scheduledOn).toBe(today)
    expect(daysOf(await periodOf(tasks, today, '2026-12-30'))).toEqual([
      today,
      '2026-12-28',
      '2026-12-30',
    ])
  })

  test('a period is not longer than six weeks', async () => {
    const tasks = start()
    const watch = (through: string) =>
      tasks.watchPeriod({ from: '2026-11-30', through }, today, () => {})
    expect(() => watch('2027-01-11')).toThrow('шести недель')
    expect(() => watch('2026-11-29')).toThrow('шести недель')
    watch('2027-01-10')()
  })

  describe('from a one-off task', () => {
    const repeated = (day: string | null, repeat = daily as never) => ({
      day,
      plannedTime: 540,
      repeat,
    })

    test('begins on its day and keeps the occurrence of it', async () => {
      const tasks = start()
      const { id, taskId } = await tasks.createTask({ title: 'Прогулка', day: today })
      expect(await tasks.setSchedule(id, repeated(today))).toBeNull()
      expect(await everyList(tasks)).toMatchObject({
        today: [today],
        tomorrow: ['2026-12-24'],
        all: [today],
      })
      expect(await occurrenceIn(tasks, 'today')).toMatchObject({ id, taskId, plannedTime: 540 })
      await tasks.setCompleted(id, true)
      expect(await daysIn(tasks, 'today')).toEqual([today + ' ✓'])
      expect(await rowsOf(tasks)).toHaveLength(1)
    })

    test('keeps the mark and the moment of a done one', async () => {
      const tasks = start()
      const { id } = await tasks.createTask({ title: 'Прогулка', day: today })
      await tasks.setCompleted(id, true)
      const { completedAt } = await occurrenceIn(tasks, 'completed')
      await tasks.setSchedule(id, repeated(today))
      expect(await occurrenceIn(tasks, 'completed')).toMatchObject({ id, completedAt })
      expect(await daysIn(tasks, 'all')).toEqual(['2026-12-24'])
    })

    test('an overdue one begins on its day and leaves no debt', async () => {
      const tasks = start()
      const { id } = await tasks.createTask({ title: 'Прогулка', day: '2026-12-20' })
      expect((await occurrenceIn(tasks, 'today')).group.kind).toBe('overdue')
      const next = await tasks.setSchedule(id, repeated('2026-12-20'))
      const items = await itemsOf(tasks, today, 'today')
      expect(items.map((item) => [item.scheduledOn, item.group.kind])).toEqual([[today, 'project']])
      // The details go on with the day the lists show.
      expect(next).toMatchObject({ id: items[0]!.id, scheduledOn: today, plannedTime: 540 })
      expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: '2026-12-20' })
    })

    test('one without a date or planned for a day the rule does not give', async () => {
      const tasks = start()
      const { id } = await tasks.createTask({ title: 'Отчёт', day: null })
      await expect(tasks.setSchedule(id, repeated(null))).rejects.toThrow('датой')
      // Saturday: the first day of the series is Monday.
      const next = await tasks.setSchedule(
        id,
        repeated('2026-12-26', { kind: 'weekdays' } as never),
      )
      expect(next).toMatchObject({ scheduledOn: '2026-12-28' })
      expect(await daysIn(tasks, 'all')).toEqual(['2026-12-28'])
      expect(await daysIn(tasks, 'today', '2026-12-26')).toEqual([])
      // Marked in its details, it counts for its day.
      await tasks.setCompleted(id, true)
      expect(await daysIn(tasks, 'completed')).toEqual(['2026-12-26 ✓'])
    })

    test('takes no deleted subtask back, and keeps it in «Удалённые»', async () => {
      const tasks = start()
      const { id, taskId } = await tasks.createTask({ title: 'Прогулка', day: today })
      const child = await tasks.addChild(taskId, { title: 'Взять воду' })
      await tasks.deleteTask(child.taskId)
      await tasks.setSchedule(id, repeated(today))
      await expect(tasks.restoreTask(child.taskId)).rejects.toThrow('теперь повторяется')
      const [deleted] = await itemsOf(tasks, today, 'deleted')
      expect(deleted).toMatchObject({ title: 'Взять воду' })
      expect(restoreProblem(deleted!)).toContain(seriesChildrenProblem)
    })

    test('an archived or a deleted one takes no repeat', async () => {
      const tasks = start()
      const project = await tasks.createProject({ name: 'Студия' })
      const input = { title: 'Планёрка', day: today, project: project.id }
      const { id, taskId } = await tasks.createTask(input)
      await tasks.archiveProject(project.id)
      await expect(tasks.setSchedule(id, repeated(today))).rejects.toThrow('архиве')
      await tasks.restoreProject(project.id)
      await tasks.deleteTask(taskId)
      await expect(tasks.setSchedule(id, repeated(today))).rejects.toThrow('удалена')
      await tasks.restoreTask(taskId)
      expect((await occurrenceIn(tasks, 'today')).series).toBeNull()
    })

    test('a schedule that says nothing of a repeat leaves the task a one-off one', async () => {
      const tasks = start()
      const { id } = await tasks.createTask({ title: 'Врач', day: today })
      await tasks.setSchedule(id, { day: '2026-12-24', plannedTime: null })
      await tasks.setSchedule(id, { day: '2026-12-25', plannedTime: null, repeat: null })
      expect(await daysIn(tasks, 'all')).toEqual(['2026-12-25'])
      expect((await occurrenceIn(tasks, 'all')).series).toBeNull()
    })
  })

  test('subtasks and a repeat exclude each other for now, and nothing typed is lost', async () => {
    const tasks = start()
    const series = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await expect(tasks.addChild(series.taskId, { title: 'Вода' })).rejects.toThrow(
      seriesChildrenProblem,
    )
    const { id, taskId } = await tasks.createTask({ title: 'Макет', day: today })
    await tasks.addChild(taskId, { title: 'Черновик' })
    await expect(
      tasks.setSchedule(id, { day: '2026-12-24', plannedTime: 540, repeat: daily }),
    ).rejects.toThrow(repeatedParentProblem)
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: today, plannedTime: null })
    // A draft with both stays as it is, with what is still typed too.
    const draft = {
      ...newDraft('today', today),
      title: 'Поход',
      repeat: daily,
      newChild: 'Палатка',
    }
    await tasks.saveDraft(draft)
    await expect(tasks.createTaskFromDraft()).rejects.toThrow(repeatedParentProblem)
    expect(await tasks.readDraft()).toEqual(draft)
    expect(outline(await itemsOf(tasks, today, 'all'))).toEqual([
      'Прогулка',
      'Макет',
      'Макет › Черновик',
    ])
  })
})

const zone = process.env.TZ
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

test('midnight and another time zone move the lists on to another day of the series', async () => {
  process.env.TZ = 'Asia/Almaty'
  // 23:30 of Wednesday in Almaty, 19:30 of the same day in Berlin.
  const late = new Date('2026-12-23T18:30:00.000Z')
  expect(localDay(late)).toBe(today)
  const tasks = open('guest', { now: () => late })
  const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
  await tasks.setCompleted(id, true)
  const seen: string[][] = []
  const watching = (day: string) =>
    tasks.watchList('today', day, (items) => void seen.push(daysOf(items)))
  let stop = watching(today)
  await expect.poll(() => seen.at(-1)).toEqual([today + ' ✓'])
  stop()
  // The Mac is past midnight, then lands in New York, where it is still the evening before.
  const night = new Date('2026-12-23T19:30:00.000Z')
  stop = watching(localDay(night))
  await expect.poll(() => seen.at(-1)).toEqual(['2026-12-24'])
  stop()
  process.env.TZ = 'America/New_York'
  expect(localDay(night)).toBe(today)
  stop = watching(localDay(night))
  await expect.poll(() => seen.at(-1)).toEqual([today + ' ✓'])
  stop()
  // The mark is of its day wherever it was made, and the row keeps the zone of the first change.
  await tasks.setCompleted(id, false)
  await tasks.setCompleted(id, true)
  expect(await rowsOf(tasks)).toMatchObject([{ source_on: today, time_zone: 'Asia/Almaty' }])
  await closeAll()
})
