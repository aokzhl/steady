import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type {
  AskedRepeat,
  ProposalAnswer,
  ProposedRepeat,
  Repeat,
  TaskSpace,
} from '@steady/task-sync'
import { taskReference } from '@steady/task-sync/asked-tasks'
import {
  proposalId,
  proposalStatus,
  repeatChangedProblem,
  repeatRows,
  repeatStaleProblem,
  repeatUsedProblem,
  undoElsewhereProblem,
} from '@steady/task-sync/proposal'
import {
  ownOfParentProblem,
  projectArchivedProblem,
  taskDeletedProblem,
} from '@steady/task-sync/task-refusal'
import { newDraft } from './model/task-draft.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, calendarOf, daysOf, itemsOf, periodOf } from './tooling/watches.ts'

// 21 December 2026 is a Monday, and the clock of the tests is on Wednesday.
const [monday, tuesday, today, thursday, friday] = [21, 22, 23, 24, 25].map(
  (date) => `2026-12-${date}`,
) as [string, string, string, string, string]
const [nextMonday, nextTuesday, nextWednesday, nextThursday] = [28, 29, 30, 31].map(
  (date) => `2026-12-${date}`,
) as [string, string, string, string]
const now = () => new Date(2026, 11, 23, 9)
const daily: Repeat = { kind: 'daily' }
const weekdays: Repeat = { kind: 'weekdays' }
const weekly: Repeat = { kind: 'weekly' }
const on = (...days: number[]): Repeat => ({ kind: 'days', days })

const { open, closeAll, databaseOf } = testSpaces()
const proposal = proposalId('7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d', 'call_1')

const asking = (task: string, more: Partial<AskedRepeat>): AskedRepeat => ({
  ...{ kind: 'repeat', task, repeat: null, ends: false, from: null, time: undefined },
  ...more,
})
const stateOf = (answer: ProposalAnswer) => {
  if (!('state' in answer)) throw new Error(JSON.stringify(answer))
  return answer.state
}
/** Shows a card, as a client does with a new call or one it opens again. */
async function show(tasks: TaskSpace, asked: AskedRepeat, id = proposal) {
  const state = await tasks.readProposal(id, null)
  if (state.version === 0 && state.result === null)
    expect(await tasks.checkChange(id, asked)).toEqual([])
  return (await tasks.showChange(id, asked, state)) as ProposedRepeat
}
const press = (tasks: TaskSpace, id = proposal) => tasks.applyProposal(id, { kind: 'repeat' })
async function applyTo(tasks: TaskSpace, asked: AskedRepeat, id = proposal) {
  const card = await show(tasks, asked, id)
  const { result } = stateOf(await press(tasks, id))
  return { card, result }
}
const undo = (tasks: TaskSpace, id = proposal) => tasks.undoProposal(id, null)
const wrong = (tasks: TaskSpace, asked: AskedRepeat) =>
  tasks.checkChange(proposalId(randomUUID(), 'call'), asked)
const rows = (card: ProposedRepeat) =>
  repeatRows(card, today).map(({ label, before, after }) => [label, before, after])
const between = async (tasks: TaskSpace, from = monday, through = '2027-01-01') =>
  daysOf(await periodOf(tasks, from, through))
const at = async (tasks: TaskSpace, day: string) => (await periodOf(tasks, day, day))[0]!
const ruleOf = async (tasks: TaskSpace) =>
  (await databaseOf(tasks).get<{ recurrence: string | null }>('SELECT recurrence FROM tasks'))
    .recurrence

/** A walk on the weekdays from Monday, with a day of each kind in the past and in the future. */
async function walk(tasks: TaskSpace) {
  const { taskId } = await addSeries(tasks, 'Прогулка', {
    ...{ day: '2026-12-14', repeat: weekdays, plannedTime: 540 },
  })
  // Done on time and ahead, moved, and missed.
  for (const day of ['2026-12-15', nextWednesday])
    await tasks.setCompleted((await at(tasks, day)).id, true)
  for (const [from, to] of [
    [monday, '2026-12-20'],
    [friday, '2026-12-26'],
  ])
    await tasks.moveTask({ occurrence: (await at(tasks, from!)).id, from: from!, to: to! })
  return taskId
}
const past = ['2026-12-14', '2026-12-15 ✓', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-20']

describe('another repeat', () => {
  test('is so from today on, and what was before or done stays', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const before = await between(tasks, '2026-12-14')
    const { card, result } = await applyTo(tasks, asking(task, { repeat: on(4, 2) }))
    expect(rows(card)).toEqual([
      ['Повтор', 'По будням', 'По вторникам и четвергам'],
      ['С какого дня', null, 'Сегодня, 23 дек.'],
    ])
    expect(result).toEqual({
      status: 'applied',
      repeated: {
        ...{ id: task, title: 'Прогулка', repeat: on(4, 2), from_day: today, time: '09:00' },
      },
    })
    expect(await between(tasks, '2026-12-14')).toEqual([
      ...[...past, tuesday, thursday, '2026-12-26', nextTuesday, nextWednesday + ' ✓'],
      nextThursday,
    ])
    // A second press changes nothing, also after a restart.
    const rule = await ruleOf(tasks)
    await closeAll()
    const again = open(accountA, { now })
    expect(stateOf(await press(again)).result).toEqual(result)
    expect(await ruleOf(again)).toBe(rule)
    expect(proposalStatus(stateOf(await undo(again)))).toBe('pending')
    expect(await between(again, '2026-12-14')).toEqual(before)
    expect(rows(await show(again, asking(task, { repeat: on(4, 2) })))).toHaveLength(2)
  })

  test('is so from the day the user has named, whether the old rule has it or not', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await addSeries(tasks, 'Зал', { day: monday, repeat: on(1) })
    // Saturday: the day of the rule after it is Monday.
    const { card } = await applyTo(tasks, asking(taskId, { repeat: daily, from: '2026-12-26' }))
    expect(rows(card)).toEqual([
      ['Повтор', 'По понедельникам', 'Каждый день'],
      ['С какого дня', null, 'Суббота, 26 дек.'],
    ])
    expect(await between(tasks, monday, nextMonday)).toEqual([
      ...[monday, '2026-12-26', '2026-12-27', nextMonday],
    ])
    stateOf(await undo(tasks))
    expect(await between(tasks)).toEqual([monday, nextMonday])
  })

  test('begins with a week of its own where the task was of a week', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await addSeries(tasks, 'Уборка', { day: monday, repeat: weekly })
    const { card } = await applyTo(tasks, asking(taskId, { repeat: on(2, 4) }))
    expect(rows(card)).toEqual([
      ['Повтор', 'Раз в неделю', 'По вторникам и четвергам'],
      ['С какого дня', null, 'Понедельник, 28 дек.'],
    ])
    // This week is still to do, and has no missed Tuesday.
    const { week, planned } = await calendarOf(tasks, monday, '2027-01-03', today)
    expect(week).toHaveLength(1)
    expect(daysOf(planned)).toEqual([nextTuesday, nextThursday])
    stateOf(await undo(tasks))
    expect(daysOf((await calendarOf(tasks, monday, '2027-01-03', today)).planned)).toEqual([])
  })

  test('of a week takes the place of the days after today', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    await applyTo(tasks, asking(task, { repeat: weekly, from: nextMonday }))
    expect(await between(tasks, '2026-12-14', '2027-01-03')).toEqual([
      ...[...past, tuesday, today, thursday, '2026-12-26', nextWednesday + ' ✓'],
    ])
    const { week } = await calendarOf(tasks, nextMonday, '2027-01-03', nextMonday)
    expect(week.map(({ series }) => series!.on)).toEqual([nextMonday])
  })

  test('a skipped week and the day chosen in another one stay', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await addSeries(tasks, 'Уборка', { day: '2026-12-14', repeat: weekly })
    const weekOf = async (day: string) => {
      const all = await calendarOf(tasks, day, day, day)
      return [...all.week, ...all.planned][0]!
    }
    await tasks.setSkipped((await weekOf(monday)).id, true)
    const later = await weekOf('2027-01-04')
    await tasks.moveTask({ occurrence: later.id, from: null, to: '2027-01-06' })
    await applyTo(tasks, asking(taskId, { repeat: daily, from: nextMonday }))
    const [skipped] = await itemsOf(tasks, today, 'today')
    expect(skipped).toMatchObject({ skipped: true, series: { period: 'week', on: monday } })
    const days = await periodOf(tasks, '2027-01-06', '2027-01-06')
    expect(days.map(({ series }) => series!.period).sort()).toEqual(['day', 'week'])
  })

  test('has another time alone, or with the days', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const { card } = await applyTo(tasks, asking(task, { time: '10:30', from: thursday }))
    expect(rows(card)).toEqual([
      ['Повтор', null, 'По будням'],
      ['Время', '09:00', '10:30'],
      ['С какого дня', null, 'Четверг, 24 дек.'],
    ])
    const times = async () =>
      (await periodOf(tasks, today, thursday)).map(({ plannedTime }) => plannedTime)
    expect(await times()).toEqual([540, 630])
    stateOf(await undo(tasks))
    expect(await times()).toEqual([540, 540])
    const both = proposalId(randomUUID(), 'call_2')
    const { card: other } = await applyTo(tasks, asking(task, { repeat: daily, time: null }), both)
    expect(rows(other)[1]).toEqual(['Время', '09:00', 'Без времени'])
    expect(await times()).toEqual([null, null])
  })

  test('from the first day of a series, which was a task of its own, is taken back whole', async () => {
    const tasks = open(accountA, { now })
    const { id, taskId } = await tasks.createTask({ title: 'Чтение', day: today })
    await tasks.setSchedule(id, { day: today, plannedTime: 480, repeat: daily })
    const before = await periodOf(tasks, today, friday)
    await applyTo(tasks, asking(taskId, { repeat: weekly }))
    expect(daysOf(await periodOf(tasks, today, friday))).toEqual([])
    stateOf(await undo(tasks))
    expect(await periodOf(tasks, today, friday)).toEqual(before)
  })
})

describe('the end of a series', () => {
  test('from a day on leaves the last one before it to do', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const before = await between(tasks, '2026-12-14')
    const { card, result } = await applyTo(tasks, asking(task, { ends: true, from: friday }))
    expect(rows(card)).toEqual([
      ['Повтор', 'По будням', 'Не повторяется'],
      ['С какого дня', null, 'Пятница, 25 дек.'],
      ['Последний раз', null, 'Четверг, 24 дек.'],
    ])
    expect(result).toMatchObject({ repeated: { repeat: null, from_day: friday, time: null } })
    expect(await between(tasks, '2026-12-14')).toEqual([
      ...[...past, tuesday, today, thursday, '2026-12-26', nextWednesday + ' ✓'],
    ])
    expect((await at(tasks, thursday)).ended).toMatchObject({ on: thursday })
    stateOf(await undo(tasks))
    expect(await between(tasks, '2026-12-14')).toEqual(before)
    expect(await tasks.unsentChanges()).toBeGreaterThan(0)
  })

  test('makes no debt of a day that was missed, and none of a done one', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const before = await between(tasks, '2026-12-14')
    // The last one before today is the missed Tuesday.
    const { card } = await applyTo(tasks, asking(task, { ends: true, from: today }))
    expect(rows(card)).toEqual([
      ['Повтор', 'По будням', 'Не повторяется'],
      ['С какого дня', null, 'Сегодня, 23 дек.'],
    ])
    expect(await between(tasks, '2026-12-14')).toEqual([
      ...[...past, tuesday, '2026-12-26', nextWednesday + ' ✓'],
    ])
    expect(daysOf(await itemsOf(tasks, today, 'today'))).toEqual([])
    expect(await wrong(tasks, asking(task, { ends: true, from: today }))).toEqual([
      'Повтор уже закончен.',
    ])
    stateOf(await undo(tasks))
    expect(await between(tasks, '2026-12-14')).toEqual(before)
    // Thursday is done ahead: it stays done and of the series.
    await tasks.setCompleted((await at(tasks, thursday)).id, true)
    const other = proposalId(randomUUID(), 'call_2')
    expect(
      (await applyTo(tasks, asking(task, { ends: true, from: friday }), other)).card.last,
    ).toBe(null)
    expect(await between(tasks, tuesday, friday)).toEqual([tuesday, today, thursday + ' ✓'])
    expect((await itemsOf(tasks, today, 'today')).map(({ series }) => series !== null)).toEqual([
      true,
    ])
  })

  test('without a day comes with the current one, as with «Не повторять»', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await addSeries(tasks, 'Зал', { day: monday, repeat: on(1) })
    const { card } = await applyTo(tasks, asking(taskId, { ends: true }))
    expect(rows(card).slice(1)).toEqual([
      ['С какого дня', null, 'Вторник, 29 дек.'],
      ['Последний раз', null, 'Понедельник, 28 дек.'],
    ])
    expect(await itemsOf(tasks, today, 'all')).toMatchObject([
      { scheduledOn: nextMonday, series: null },
    ])
  })

  test('of weeks comes after a whole one, and a skipped one is not to do again', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await addSeries(tasks, 'Уборка', { day: '2026-12-14', repeat: weekly })
    const { card } = await applyTo(tasks, asking(taskId, { ends: true, from: thursday }))
    expect(rows(card).slice(1)).toEqual([
      ['С какого дня', null, 'Понедельник, 28 дек.'],
      ['Последний раз', null, 'Эта неделя'],
    ])
    stateOf(await undo(tasks))
    const [week] = await itemsOf(tasks, today, 'today')
    await tasks.setSkipped(week!.id, true)
    const other = proposalId(randomUUID(), 'call_2')
    await applyTo(tasks, asking(taskId, { ends: true, from: nextMonday }), other)
    expect(await itemsOf(tasks, today, 'today')).toMatchObject([{ skipped: true }])
    expect(await itemsOf(tasks, nextMonday, 'today')).toEqual([])
  })

  test('before it has begun is refused', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await addSeries(tasks, 'Зал', { day: nextMonday, repeat: on(1) })
    const [problem] = await wrong(tasks, asking(taskId, { ends: true, from: today }))
    expect(problem).toContain('До этого дня у повтора нет ни одного дня.')
  })
})

describe('what comes later in the rule', () => {
  test('goes with another repeat, which the card tells', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const id = proposalId(randomUUID(), 'call_2')
    await applyTo(tasks, asking(task, { repeat: on(2, 4), from: '2027-01-11' }), id)
    const { card } = await applyTo(tasks, asking(task, { time: '10:00' }))
    expect(rows(card)).toEqual([
      ['Повтор', null, 'По будням'],
      ['Время', '09:00', '10:00'],
      ['С какого дня', null, 'Сегодня, 23 дек.'],
      ['Отменится', null, 'По вторникам и четвергам с 11 янв. 2027'],
    ])
    stateOf(await undo(tasks))
    expect(await between(tasks, '2027-01-11', '2027-01-15')).toEqual(['2027-01-12', '2027-01-14'])
  })

  test('of a series that ends later, it is one until then', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const first = proposalId(randomUUID(), 'call_2')
    await applyTo(tasks, asking(task, { ends: true, from: '2027-01-04' }), first)
    // The one it ends with stands for the task, and it repeats all the same.
    const asked = asking(task, { repeat: on(2, 4) })
    expect(rows(await show(tasks, asked))).toEqual([
      ['Повтор', 'По будням', 'По вторникам и четвергам'],
      ['С какого дня', null, 'Сегодня, 23 дек.'],
      ['Отменится', null, 'Конец повтора'],
    ])
    const second = proposalId(randomUUID(), 'call_3')
    const { card } = await applyTo(tasks, asking(task, { ends: true, from: thursday }), second)
    expect(rows(card)).toEqual([
      ['Повтор', 'По будням', 'Не повторяется'],
      ['С какого дня', null, 'Четверг, 24 дек.'],
      ['Последний раз', null, 'Сегодня, 23 дек.'],
    ])
    expect(await between(tasks, today)).toEqual([today, '2026-12-26', nextWednesday + ' ✓'])
    stateOf(await undo(tasks, second))
    stateOf(await undo(tasks, first))
    // Without a day it ends with the nearest one, not with the later end.
    const third = proposalId(randomUUID(), 'call_4')
    await applyTo(tasks, asking(task, { ends: true, from: '2027-01-04' }), third)
    const last = asking(task, { ends: true })
    expect((await show(tasks, last, proposalId(randomUUID(), 'call_5'))).last).toMatchObject({
      on: today,
    })
  })

  test('is still given beside a moved day the rule has no more', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await addSeries(tasks, 'Зал', { day: monday, repeat: on(3, 5) })
    const occurrence = (await at(tasks, today)).id
    await tasks.moveTask({ occurrence, from: today, to: thursday })
    const id = proposalId(randomUUID(), 'call_2')
    await applyTo(tasks, asking(taskId, { repeat: on(2) }), id)
    const { card } = await applyTo(tasks, asking(taskId, { ends: true }))
    expect(rows(card).slice(1)).toEqual([
      ['С какого дня', null, 'Пятница, 25 дек.'],
      ['Последний раз', null, 'Четверг, 24 дек.'],
    ])
    expect(await between(tasks)).toEqual([thursday])
  })

  test('a day done ahead or moved keeps its time after the end', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    await tasks.setCompleted((await at(tasks, today)).id, true)
    await applyTo(tasks, asking(task, { ends: true, from: thursday }))
    const items = await periodOf(tasks, today, '2027-01-01')
    expect(daysOf(items)).toEqual([today + ' ✓', '2026-12-26', nextWednesday + ' ✓'])
    expect(items.map(({ plannedTime }) => plannedTime)).toEqual([540, 540, 540])
  })
})

describe('a one-off task', () => {
  const sundays = on(7)

  test('becomes a series on the first day of the rule, and is one again', async () => {
    const tasks = open(accountA, { now })
    await tasks.saveDraft({
      ...newDraft('inbox', today),
      ...{ title: 'Список покупок', day: today, plannedTime: 600 },
      children: [{ id: '0', title: 'Молоко', note: null, labels: [] }],
    })
    const { taskId } = await tasks.createTaskFromDraft()
    const before = await itemsOf(tasks, today, 'all')
    const { card } = await applyTo(tasks, asking(taskId, { repeat: sundays }))
    expect(card.turn).toBe('starts')
    expect(rows(card)).toEqual([
      ['Повтор', 'Не повторяется', 'По воскресеньям'],
      ['С какого дня', null, 'Воскресенье, 27 дек.'],
    ])
    expect(await between(tasks)).toEqual(['2026-12-27'])
    expect(await itemsOf(tasks, today, 'all')).toMatchObject([
      { scheduledOn: '2026-12-27', plannedTime: 600, children: [{ title: 'Молоко' }] },
    ])
    stateOf(await undo(tasks))
    expect(await itemsOf(tasks, today, 'all')).toEqual(before)
    expect(await ruleOf(tasks)).toBeNull()
  })

  test('that is overdue begins from today, and one of a week loses its day', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await tasks.createTask({ title: 'Полить цветы', day: monday })
    const { card } = await applyTo(tasks, asking(taskId, { repeat: weekly, time: '08:00' }))
    expect(rows(card)).toEqual([
      ['Повтор', 'Не повторяется', 'Раз в неделю'],
      ['Время', 'Без времени', '08:00'],
      ['С какого дня', null, 'Сегодня, 23 дек.'],
    ])
    expect(await itemsOf(tasks, today, 'today')).toMatchObject([
      { scheduledOn: null, plannedTime: 480, series: { period: 'week', on: monday } },
    ])
    stateOf(await undo(tasks))
    expect(await itemsOf(tasks, today, 'all')).toMatchObject([
      { scheduledOn: monday, plannedTime: null, series: null },
    ])
  })

  test('stays a series once a day of it is marked', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await tasks.createTask({ title: 'Чтение', day: today })
    await applyTo(tasks, asking(taskId, { repeat: daily }))
    await tasks.setCompleted((await at(tasks, thursday)).id, true)
    expect(await undo(tasks)).toEqual({ problem: repeatUsedProblem })
    expect(await between(tasks, today, friday)).toEqual([today, thursday + ' ✓', friday])
  })

  test('stays a series once its first week is skipped: the task would show nowhere', async () => {
    const tasks = open(accountA, { now })
    const { taskId } = await tasks.createTask({ title: 'Полить цветы', day: today })
    await applyTo(tasks, asking(taskId, { repeat: weekly }))
    const [week] = await itemsOf(tasks, today, 'today')
    await tasks.setSkipped(week!.id, true)
    expect(await undo(tasks)).toEqual({ problem: repeatUsedProblem })
  })

  test('that a series ended with goes on, and the days before stay', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    await applyTo(tasks, asking(task, { ends: true, from: thursday }))
    const id = proposalId(randomUUID(), 'call_2')
    const { card } = await applyTo(tasks, asking(task, { repeat: sundays }), id)
    expect(rows(card)[0]).toEqual(['Повтор', 'Не повторяется', 'По воскресеньям'])
    expect(await between(tasks, '2026-12-14', '2026-12-29')).toEqual([
      ...[...past, tuesday, '2026-12-26', '2026-12-27'],
    ])
    stateOf(await undo(tasks, id))
    expect(await between(tasks, today, '2026-12-29')).toEqual([today, '2026-12-26'])
  })

  test('that is done is not begun anew', async () => {
    const tasks = open(accountA, { now })
    const { id, taskId } = await tasks.createTask({ title: 'Чтение', day: today })
    await tasks.setCompleted(id, true)
    expect(await wrong(tasks, asking(taskId, { repeat: daily }))).toEqual([
      'Задача уже выполнена. Можно предложить новую, с повтором.',
    ])
  })
})

test('what the model has wrong is told', async () => {
  const tasks = open(accountA, { now })
  const task = await walk(tasks)
  const reference = taskReference((await at(tasks, today))!)
  const child = await tasks.addChild(task, { title: 'Взять воду' })
  const { taskId: single } = await tasks.createTask({ title: 'Письмо', day: today })
  const { taskId: later } = await addSeries(tasks, 'Бег', { day: nextMonday, repeat: on(1) })
  const gone = randomUUID()
  const cases: [AskedRepeat, string][] = [
    [
      asking(gone, { repeat: daily }),
      `task: задачи ${gone} нет. Возьми id из результата find_tasks.`,
    ],
    [asking(child.taskId, { repeat: daily }), ownOfParentProblem],
    [asking(reference, {}), 'Не сказано, как повторять: нужен repeat, time или ends.'],
    [asking(reference, { repeat: weekdays }), 'Повтор уже такой.'],
    [asking(reference, { repeat: daily, ends: true }), 'Назови repeat или ends, а не оба.'],
    [
      asking(reference, { repeat: daily, from: monday }),
      'Прошлые дни не меняются: нужен сегодняшний день или позже.',
    ],
    [
      asking(later, { repeat: daily, from: thursday }),
      'Повтор начинается позже: до его первого дня правило не действует.',
    ],
    [asking(reference, { repeat: on() }), 'Выберите хотя бы один день недели.'],
    [asking(reference, { time: '25:00' }), 'Такого времени нет.'],
    [asking(single, { ends: true }), 'Задача и так не повторяется.'],
    [asking(single, { time: '10:00' }), 'Не сказано, как повторять: нужен repeat, time или ends.'],
  ]
  for (const [asked, problem] of cases) expect(await wrong(tasks, asked)).toEqual([problem])
})

describe('a card that waits', () => {
  const changes: Record<string, (tasks: TaskSpace, task: string) => Promise<unknown>> = {
    'another rule': async (tasks) =>
      tasks.setSchedule((await at(tasks, thursday)).id, {
        ...{ day: thursday, plannedTime: 540, repeat: daily },
      }),
    'another title': (tasks, task) => tasks.renameTask(task, 'Прогулка у моря'),
  }
  test.each(Object.entries(changes))('is out of date after %s', async (_name, change) => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const asked = asking(task, { repeat: on(2, 4) })
    await show(tasks, asked)
    await change(tasks, task)
    const rule = await ruleOf(tasks)
    expect(await press(tasks)).toEqual({ stale: repeatStaleProblem })
    expect(await ruleOf(tasks)).toBe(rule)
    await show(tasks, asked)
    expect(proposalStatus(stateOf(await press(tasks)))).toBe('applied')
  })

  test('is out of date after midnight: its first day was today', async () => {
    let at = now()
    const tasks = open(accountA, { now: () => at })
    const task = await walk(tasks)
    const asked = asking(task, { repeat: on(2, 4) })
    await show(tasks, asked)
    at = new Date(2026, 11, 24, 1)
    expect(await press(tasks)).toEqual({ stale: repeatStaleProblem })
    expect((await show(tasks, asked)).from).toBe(thursday)
  })

  test('of a task that is deleted or archived has nothing to apply', async () => {
    const tasks = open(accountA, { now })
    const task = await walk(tasks)
    const studio = await tasks.createProject({ name: 'Студия' })
    await tasks.setTaskProject(task, studio.id)
    const asked = asking(task, { ends: true, from: friday })
    await show(tasks, asked)
    await tasks.archiveProject(studio.id)
    expect(await press(tasks)).toEqual({ stale: repeatStaleProblem })
    const archived = await show(tasks, asked)
    expect(archived).toMatchObject({ title: 'Прогулка', problem: projectArchivedProblem })
    await tasks.restoreProject(studio.id)
    await tasks.deleteTask(task)
    expect((await show(tasks, asked)).problem).toBe('Задача уже удалена.')
    await tasks.undoCreation(task)
    expect((await show(tasks, asked)).problem).toBe('Задачи больше нет.')
    expect(await press(tasks)).toEqual({ stale: repeatStaleProblem })
  })
})

test('«Отменить» does not put the old rule over another one, nor over a deletion', async () => {
  const tasks = open(accountA, { now })
  const task = await walk(tasks)
  await applyTo(tasks, asking(task, { repeat: on(2, 4) }))
  await tasks.setSchedule((await at(tasks, thursday)).id, {
    ...{ day: thursday, plannedTime: 540, repeat: daily },
  })
  const rule = await ruleOf(tasks)
  expect(await undo(tasks)).toEqual({ problem: repeatChangedProblem })
  expect(await ruleOf(tasks)).toBe(rule)
  const { taskId } = await addSeries(tasks, 'Зал', { day: monday, repeat: on(1) })
  const id = proposalId(randomUUID(), 'call_2')
  await applyTo(tasks, asking(taskId, { repeat: daily }), id)
  await tasks.deleteTask(taskId)
  expect(await undo(tasks, id)).toEqual({ problem: repeatChangedProblem })
  await expect(tasks.renameTask(taskId, 'Зал')).rejects.toThrow(taskDeletedProblem)
})

test('the session of today goes on, and its time stays with the day', async () => {
  const tasks = open(accountA, { now })
  const task = await walk(tasks)
  await tasks.startSession({ tool: 'stopwatch', occurrence: (await at(tasks, today)).id })
  await applyTo(tasks, asking(task, { repeat: on(2, 4) }))
  expect(await between(tasks, today, thursday)).toEqual([today, thursday])
  stateOf(await undo(tasks))
  expect(await between(tasks, today, thursday)).toEqual([today, thursday])
})

describe('on two devices', () => {
  async function two() {
    const focus = fakeFocus()
    const [mac, other] = [device('mac', focus, { now }), device('other', focus, { now })]
    const { taskId } = await addSeries(mac, 'Прогулка', { day: monday, repeat: weekdays })
    const both = async () => {
      for (const each of [mac, other, mac, other]) await sync(each, focus)
    }
    await both()
    return { focus, mac, other, task: taskId, both }
  }

  test('a rule that has come makes the card out of date', async () => {
    const { mac, other, task, both } = await two()
    const asked = asking(task, { repeat: on(2, 4) })
    await show(other, asked)
    await applyTo(mac, asking(task, { repeat: daily }), proposalId(randomUUID(), 'call_2'))
    await both()
    expect(await press(other)).toEqual({ stale: repeatStaleProblem })
    expect(rows(await show(other, asked))[0]).toEqual([
      ...['Повтор', 'Каждый день', 'По вторникам и четвергам'],
    ])
  })

  test('a day done on the other one stays, and the rule reaches it and goes back', async () => {
    const { focus, mac, other, task, both } = await two()
    focus.online = false
    await other.setCompleted((await at(other, friday)).id, true)
    const asked = asking(task, { repeat: on(2, 4) })
    const { result } = await applyTo(mac, asked)
    focus.online = true
    await both()
    const expected = [monday, tuesday, thursday, friday + ' ✓', nextTuesday, nextThursday]
    for (const tasks of [mac, other]) expect(await between(tasks)).toEqual(expected)
    // The same card there has nothing left to do, and tells what was applied once the service has it.
    expect(await wrong(other, asked)).toEqual(['Повтор уже такой.'])
    const heard = await other.readProposal(proposal, result)
    expect(await other.showChange(proposal, asked, heard)).toMatchObject({
      ...{ before: null, repeat: on(2, 4), title: 'Прогулка' },
    })
    expect(await other.undoProposal(proposal, result)).toEqual({ problem: undoElsewhereProblem })
    stateOf(await undo(mac))
    await both()
    for (const tasks of [mac, other])
      expect(await between(tasks, monday, nextMonday)).toEqual([
        ...[monday, tuesday, today, thursday, friday + ' ✓', nextMonday],
      ])
  })

  test('a one-off task that began to repeat is one again on both', async () => {
    const { mac, other, both } = await two()
    const { taskId } = await mac.createTask({ title: 'Список покупок', day: today })
    await both()
    await applyTo(mac, asking(taskId, { repeat: on(7), time: '10:00' }))
    await both()
    const found = async (tasks: TaskSpace) =>
      (await itemsOf(tasks, today, 'all')).find((item) => item.taskId === taskId)
    expect(await found(other)).toMatchObject({ scheduledOn: '2026-12-27', plannedTime: 600 })
    stateOf(await undo(mac))
    await both()
    for (const tasks of [mac, other])
      expect(await found(tasks)).toMatchObject({
        ...{ scheduledOn: today, plannedTime: null, series: null },
        delivery: { state: 'confirmed' },
      })
  })

  test('an end on one and another rule on the other are left to the user', async () => {
    const { focus, mac, other, task, both } = await two()
    focus.online = false
    await applyTo(mac, asking(task, { ends: true, from: friday }))
    await applyTo(other, asking(task, { repeat: daily }))
    focus.online = true
    await both()
    const states = [mac, other].map(async (tasks) => (await at(tasks, thursday)).delivery.state)
    expect((await Promise.all(states)).sort()).toEqual(['confirmed', 'conflict'])
  })
})
