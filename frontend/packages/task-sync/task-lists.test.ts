import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type TaskList,
  type TaskListCounts,
  type TaskListItem,
  type TaskSpace,
} from '@steady/task-sync'

const account = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const today = '2026-12-21'
let dir: string
let clock: Date
const opened: TaskSpace[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-task-lists-'))
  clock = new Date('2026-12-21T08:00:00.000Z')
})

afterEach(async () => {
  await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
  await rm(dir, { recursive: true, force: true })
})

function database(schema: typeof taskSchema | typeof guestTaskSchema, file: string) {
  return new PowerSyncDatabase({
    schema,
    database: { dbFilename: file, dbLocation: dir, implementation: { type: 'node:sqlite' } },
  })
}

const spaces = {
  guest: () =>
    openGuestTasks({
      database: database(guestTaskSchema, 'guest.sqlite'),
      newId: randomUUID,
      now: () => clock,
    }),
  // An account without a device session: its changes wait in the queue for a sign-in.
  account: () =>
    openAccountTasks({
      database: database(taskSchema, 'account.sqlite'),
      owner: account,
      endpoint: 'https://steady.test/sync',
      issueSyncToken: async () => null,
      authorized: async () => null,
      applyTaskChanges: async () => null,
      sleep: (ms, signal) =>
        new Promise((resolve) => {
          // oxlint-disable-next-line no-restricted-globals -- the pause of the package, shortened
          const timer = setTimeout(resolve, Math.min(ms, 50))
          signal.addEventListener('abort', () => {
            clearTimeout(timer)
            resolve()
          })
        }),
      newId: randomUUID,
      now: () => clock,
    }),
}

/** The items of `list` once they satisfy `predicate`. */
function listedWhen(
  tasks: TaskSpace,
  list: TaskList,
  day: string,
  predicate: (items: TaskListItem[]) => boolean = () => true,
) {
  return new Promise<TaskListItem[]>((resolve, reject) => {
    const stop = tasks.watchList(
      list,
      day,
      (items) => {
        if (!predicate(items)) return
        stop()
        resolve(items)
      },
      reject,
    )
  })
}

function countedWhen(
  tasks: TaskSpace,
  day: string,
  predicate: (counts: TaskListCounts) => boolean = () => true,
) {
  return new Promise<TaskListCounts>((resolve, reject) => {
    const stop = tasks.watchCounts(
      day,
      (counts) => {
        if (!predicate(counts)) return
        stop()
        resolve(counts)
      },
      reject,
    )
  })
}

const rows = (items: TaskListItem[]) =>
  items.map(({ title, completed, scheduledOn, plannedTime, group }) => ({
    title,
    completed,
    scheduledOn,
    plannedTime,
    group,
  }))

const inbox = { kind: 'project', project: null } as const
const overdue = { kind: 'overdue' } as const

/** Creates a task a minute after the previous one, so the order of creation is known. */
async function create(
  tasks: TaskSpace,
  title: string,
  day: string | null,
  options: { time?: number; completed?: boolean } = {},
) {
  clock = new Date(clock.getTime() + 60_000)
  const task = await tasks.createTask({ title, day })
  if (options.time !== undefined) await tasks.setPlannedTime(task.id, options.time)
  if (options.completed) await tasks.setCompleted(task.id, true)
  return task
}

describe.each(['guest', 'account'] as const)('the lists of a %s', (mode) => {
  const open = () => {
    const tasks = spaces[mode]()
    opened.push(tasks)
    return tasks
  }

  test('Today lists overdue tasks first, then the day by time, untimed, creation', async () => {
    const tasks = open()
    await create(tasks, 'Без времени раньше', today)
    await create(tasks, 'Вечером', today, { time: 18 * 60 })
    await create(tasks, 'Просрочено вчера', '2026-12-20')
    await create(tasks, 'Выполнено сегодня', today, { completed: true })
    await create(tasks, 'Утром', today, { time: 9 * 60 })
    await create(tasks, 'Выполнено вчера', '2026-12-20', { completed: true })
    await create(tasks, 'Просрочено давно', '2026-11-16', { time: 8 * 60 })
    await create(tasks, 'Завтра', '2026-12-22')
    await create(tasks, 'Без даты', null)

    const items = await listedWhen(tasks, 'today', today, (items) => items.length === 6)
    expect(rows(items)).toEqual([
      {
        title: 'Просрочено давно',
        completed: false,
        scheduledOn: '2026-11-16',
        plannedTime: 480,
        group: overdue,
      },
      {
        title: 'Просрочено вчера',
        completed: false,
        scheduledOn: '2026-12-20',
        plannedTime: null,
        group: overdue,
      },
      { title: 'Утром', completed: false, scheduledOn: today, plannedTime: 540, group: inbox },
      { title: 'Вечером', completed: false, scheduledOn: today, plannedTime: 1080, group: inbox },
      {
        title: 'Без времени раньше',
        completed: false,
        scheduledOn: today,
        plannedTime: null,
        group: inbox,
      },
      // The completed tasks of the day stay with their check mark (Q3 (#136)).
      {
        title: 'Выполнено сегодня',
        completed: true,
        scheduledOn: today,
        plannedTime: null,
        group: inbox,
      },
    ])
  })

  test('Tomorrow and the next 7 days list their days with their completed tasks', async () => {
    const tasks = open()
    await create(tasks, 'Просрочено', '2026-12-20')
    await create(tasks, 'Сегодня', today)
    await create(tasks, 'Завтра выполнено', '2026-12-22', { completed: true })
    await create(tasks, 'Завтра в 10', '2026-12-22', { time: 600 })
    await create(tasks, 'Шестой день', '2026-12-27')
    await create(tasks, 'Седьмой день', '2026-12-28')
    await create(tasks, 'Без даты', null)

    expect(rows(await listedWhen(tasks, 'tomorrow', today, (items) => items.length === 2))).toEqual(
      [
        {
          title: 'Завтра в 10',
          completed: false,
          scheduledOn: '2026-12-22',
          plannedTime: 600,
          group: inbox,
        },
        {
          title: 'Завтра выполнено',
          completed: true,
          scheduledOn: '2026-12-22',
          plannedTime: null,
          group: inbox,
        },
      ],
    )
    expect(
      (await listedWhen(tasks, 'next7', today, (items) => items.length === 4)).map(
        ({ title, group }) => [title, group],
      ),
    ).toEqual([
      ['Сегодня', inbox],
      ['Завтра в 10', inbox],
      ['Завтра выполнено', inbox],
      ['Шестой день', inbox],
    ])
  })

  test('the inbox lists every open task without a project, the undated ones last', async () => {
    const tasks = open()
    await create(tasks, 'Без даты раньше', null)
    await create(tasks, 'Завтра', '2026-12-22')
    await create(tasks, 'Просрочено', '2026-11-16')
    await create(tasks, 'Выполнено', today, { completed: true })
    await create(tasks, 'Через месяц', '2027-01-21', { time: 9 * 60 })
    await create(tasks, 'Без даты позже', null)

    const items = await listedWhen(tasks, 'inbox', today, (items) => items.length === 5)
    expect(items.map(({ title, scheduledOn, group }) => [title, scheduledOn, group])).toEqual([
      ['Просрочено', '2026-11-16', inbox],
      ['Завтра', '2026-12-22', inbox],
      ['Через месяц', '2027-01-21', inbox],
      ['Без даты раньше', null, inbox],
      ['Без даты позже', null, inbox],
    ])
  })

  test('«Все задачи» lists every open task by day, time and creation, the undated ones last', async () => {
    const tasks = open()
    await create(tasks, 'Без даты раньше', null)
    await create(tasks, 'Сегодня без времени раньше', today)
    await create(tasks, 'Сегодня без времени позже', today)
    await create(tasks, 'Сегодня вечером', today, { time: 18 * 60 })
    await create(tasks, 'Сегодня утром', today, { time: 9 * 60 })
    await create(tasks, 'Через месяц', '2027-01-21')
    await create(tasks, 'Просрочено', '2026-11-16')
    await create(tasks, 'Выполнено', today, { completed: true })
    await create(tasks, 'Выполнено без даты', null, { completed: true })
    await create(tasks, 'Без даты позже', null)

    const expected = [
      ['Просрочено', '2026-11-16', null, inbox],
      ['Сегодня утром', today, 540, inbox],
      ['Сегодня вечером', today, 1080, inbox],
      ['Сегодня без времени раньше', today, null, inbox],
      ['Сегодня без времени позже', today, null, inbox],
      ['Через месяц', '2027-01-21', null, inbox],
      ['Без даты раньше', null, null, inbox],
      ['Без даты позже', null, null, inbox],
    ]
    // Every task is without a project until projects, so «Входящие» lists the same ones.
    for (const list of ['all', 'inbox'] as const) {
      const items = await listedWhen(tasks, list, today, (items) => items.length === 8)
      expect(
        items.map(({ title, scheduledOn, plannedTime, group }) => [
          title,
          scheduledOn,
          plannedTime,
          group,
        ]),
      ).toEqual(expected)
    }
  })

  test('«Выполненные» lists every completed task, the last marked first', async () => {
    const tasks = open()
    const mark = async (id: string, moment: string) => {
      clock = new Date(moment)
      await tasks.setCompleted(id, true)
    }
    const dated = await create(tasks, 'Сегодня', today, { time: 9 * 60 })
    const late = await create(tasks, 'Просрочено', '2026-11-16')
    const undated = await create(tasks, 'Без даты', null)
    await create(tasks, 'Открыто', today)
    await mark(late.id, '2026-12-21T12:00:00.000Z')
    await mark(undated.id, '2026-12-21T10:00:00.000Z')
    await mark(dated.id, '2026-12-20T23:00:00.000Z')

    const done = await listedWhen(tasks, 'completed', today, (items) => items.length === 3)
    expect(
      done.map(({ title, completed, completedAt, scheduledOn, group }) => [
        title,
        completed,
        completedAt,
        scheduledOn,
        group,
      ]),
    ).toEqual([
      ['Просрочено', true, '2026-12-21T12:00:00.000Z', '2026-11-16', inbox],
      ['Без даты', true, '2026-12-21T10:00:00.000Z', null, inbox],
      ['Сегодня', true, '2026-12-20T23:00:00.000Z', today, inbox],
    ])
  })

  test('an unmarked task leaves «Выполненные» for the lists it was in', async () => {
    const tasks = open()
    const undated = await create(tasks, 'Без даты', null)
    const due = await create(tasks, 'Сегодня', today)
    const titles = async (list: TaskList, length: number) =>
      (await listedWhen(tasks, list, today, (items) => items.length === length)).map(
        ({ title }) => title,
      )
    await tasks.setCompleted(undated.id, true)
    await tasks.setCompleted(due.id, true)
    expect(await titles('all', 0)).toEqual([])
    expect((await titles('completed', 2)).sort()).toEqual(['Без даты', 'Сегодня'])

    await tasks.setCompleted(undated.id, false)
    await tasks.setCompleted(due.id, false)
    expect(await titles('completed', 0)).toEqual([])
    expect(await titles('all', 2)).toEqual(['Сегодня', 'Без даты'])
    expect(await titles('inbox', 2)).toEqual(['Сегодня', 'Без даты'])
    // A task without a date is in no list by days and is never overdue.
    expect(await titles('today', 1)).toEqual(['Сегодня'])
    expect(await titles('tomorrow', 0)).toEqual([])
    expect(await titles('next7', 1)).toEqual(['Сегодня'])
  })

  test('the sidebar counts the open tasks of each list, live', async () => {
    const tasks = open()
    await create(tasks, 'Просрочено', '2026-12-20')
    const done = await create(tasks, 'Сегодня', today)
    await create(tasks, 'Сегодня выполнено', today, { completed: true })
    await create(tasks, 'Завтра', '2026-12-22')
    await create(tasks, 'Через неделю', '2026-12-28')
    await create(tasks, 'Без даты', null)

    expect(await countedWhen(tasks, today, (counts) => counts.today === 2)).toEqual({
      all: 5,
      today: 2,
      tomorrow: 1,
      next7: 2,
      inbox: 5,
    })
    await tasks.setCompleted(done.id, true)
    expect(await countedWhen(tasks, today, (counts) => counts.today === 1)).toEqual({
      all: 4,
      today: 1,
      tomorrow: 1,
      next7: 1,
      inbox: 4,
    })
  })

  test('a marked overdue task leaves Today, and a new day moves the lists on', async () => {
    const tasks = open()
    const late = await create(tasks, 'Просрочено', '2026-12-20')
    const due = await create(tasks, 'Сегодня', today)
    await create(tasks, 'Завтра', '2026-12-22')
    await listedWhen(tasks, 'today', today, (items) => items.length === 2)
    await tasks.setCompleted(late.id, true)
    expect(rows(await listedWhen(tasks, 'today', today, (items) => items.length === 1))).toEqual([
      { title: 'Сегодня', completed: false, scheduledOn: today, plannedTime: null, group: inbox },
    ])

    // After midnight yesterday's open task is overdue and tomorrow's is today's.
    expect(
      (await listedWhen(tasks, 'today', '2026-12-22', (items) => items.length === 2)).map(
        ({ id, title, group }) => [id === due.id, title, group],
      ),
    ).toEqual([
      [true, 'Сегодня', overdue],
      [false, 'Завтра', inbox],
    ])
    expect(await countedWhen(tasks, '2026-12-22')).toEqual({
      all: 2,
      today: 2,
      tomorrow: 0,
      next7: 1,
      inbox: 2,
    })
  })
})

test('the items of an account carry their delivery state, a guest task stays local', async () => {
  const guest = spaces.guest()
  opened.push(guest)
  await create(guest, 'Гость', today)
  const [local] = await listedWhen(guest, 'today', today, (items) => items.length === 1)
  expect(local!.delivery).toEqual({ state: 'local' })
  await guest.close()

  const tasks = spaces.account()
  opened.push(tasks)
  await create(tasks, 'Аккаунт', '2026-12-20')
  const [waiting] = await listedWhen(tasks, 'today', today, (items) => items.length === 1)
  expect(['pending', 'signInRequired']).toContain(waiting!.delivery.state)
})
