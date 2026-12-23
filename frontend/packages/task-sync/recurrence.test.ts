import { afterEach, expect, test } from 'vitest'

import { occurrenceId } from './model/derived-id.ts'
import {
  changedRule,
  changeStart,
  firstSource,
  givenDays,
  givesDay,
  givesSource,
  lastSource,
  newRule,
  nextGiven,
  readRule,
  repeatChoices,
  repeatLabel,
  ruleOn,
  storedRule,
  weekDay,
  type Recurrence,
  soundRule,
} from './model/recurrence.ts'
import { repeatName } from './model/series.ts'

const nextGivenDay = (rule: Recurrence, from: string, except?: ReadonlySet<string>) =>
  nextGiven(rule, 'day', from, except)
const dayOf = (on: string) => ({ period: 'day', on }) as const

const zone = process.env.TZ
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

const daily = (from: string) => newRule(from, { kind: 'daily' }, null)
const weekdays = (from: string) => newRule(from, { kind: 'weekdays' }, null)
const on = (from: string, ...days: number[]) => newRule(from, { kind: 'days', days }, null)

test('each kind gives its days of the week', () => {
  // 21 December 2026 is a Monday.
  expect(givenDays(daily('2026-12-01'), '2026-12-24', '2026-12-28')).toEqual([
    '2026-12-24',
    '2026-12-25',
    '2026-12-26',
    '2026-12-27',
    '2026-12-28',
  ])
  expect(givenDays(weekdays('2026-12-01'), '2026-12-24', '2026-12-29')).toEqual([
    '2026-12-24',
    '2026-12-25',
    '2026-12-28',
    '2026-12-29',
  ])
  expect(givenDays(on('2026-12-01', 1, 4), '2026-12-21', '2027-01-04')).toEqual([
    '2026-12-21',
    '2026-12-24',
    '2026-12-28',
    '2026-12-31',
    '2027-01-04',
  ])
  expect(givenDays(on('2026-12-01', 7), '2026-12-20', '2026-12-27')).toEqual([
    '2026-12-20',
    '2026-12-27',
  ])
})

test('the week goes from Monday to Sunday', () => {
  expect(['2026-12-20', '2026-12-21', '2026-12-27', '2026-12-28'].map(weekDay)).toEqual([
    7, 1, 7, 1,
  ])
  expect(givesDay(weekdays('2026-12-01'), '2026-12-27')).toBe(false)
  expect(givesDay(weekdays('2026-12-01'), '2026-12-28')).toBe(true)
})

test('a series gives nothing before its first day, in the past or in the future', () => {
  expect(givenDays(daily('2026-12-25'), '2026-12-20', '2026-12-26')).toEqual([
    '2026-12-25',
    '2026-12-26',
  ])
  expect(givenDays(daily('2027-03-01'), '2026-12-20', '2026-12-31')).toEqual([])
  expect(nextGivenDay(daily('2027-03-01'), '2026-12-23')).toBe('2027-03-01')
  expect(nextGivenDay(daily('2020-01-01'), '2026-12-23')).toBe('2026-12-23')
  // It begins on Saturday, and the first weekday is Monday.
  expect(nextGivenDay(weekdays('2026-12-26'), '2026-12-23')).toBe('2026-12-28')
})

test('a leap year has its day', () => {
  expect(givenDays(daily('2028-01-01'), '2028-02-28', '2028-03-01')).toEqual([
    '2028-02-28',
    '2028-02-29',
    '2028-03-01',
  ])
  expect(givenDays(daily('2026-01-01'), '2027-02-28', '2027-03-01')).toEqual([
    '2027-02-28',
    '2027-03-01',
  ])
})

test.each(['Europe/Berlin', 'America/Sao_Paulo', 'Pacific/Apia', 'Asia/Almaty'])(
  'every day of years comes once in %s',
  (timeZone) => {
    process.env.TZ = timeZone
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timeZone)
    const days = givenDays(daily('2026-01-01'), '2026-01-01', '2029-12-31')
    expect(days).toHaveLength(365 + 365 + 366 + 365)
    expect(new Set(days).size).toBe(days.length)
    expect([...days].sort()).toEqual(days)
    // The nights of the change of the clocks.
    for (const night of ['2026-03-29', '2026-10-25', '2028-03-26'])
      expect(givenDays(daily('2026-01-01'), night, night)).toEqual([night])
    expect(givenDays(weekdays('2026-01-01'), '2026-01-01', '2029-12-31')).toHaveLength(1043)
  },
)

test('the next day skips the ones that are done, however many', () => {
  const rule = on('2026-12-01', 1)
  expect(nextGivenDay(rule, '2026-12-22')).toBe('2026-12-28')
  const done = new Set(givenDays(rule, '2026-12-22', '2028-12-31'))
  expect(done.size).toBeGreaterThan(100)
  expect(nextGivenDay(rule, '2026-12-22', done)).toBe('2029-01-01')
})

const changed: Recurrence = [
  { from: '2026-12-01', repeat: { kind: 'weekdays' }, time: 540 },
  { from: '2026-12-23', repeat: { kind: 'days', days: [1, 3] }, time: null },
]

test('each segment has its days and its time until the next one', () => {
  // The change is in the middle of a week.
  expect(givenDays(changed, '2026-12-21', '2027-01-04')).toEqual([
    '2026-12-21',
    '2026-12-22',
    '2026-12-23',
    '2026-12-28',
    '2026-12-30',
    '2027-01-04',
  ])
  expect(ruleOn(changed, dayOf('2026-12-22'))).toMatchObject({
    repeat: { kind: 'weekdays' },
    time: 540,
  })
  expect(ruleOn(changed, dayOf('2026-12-23'))).toMatchObject({ time: null })
  expect(ruleOn(changed, dayOf('2026-11-30')).repeat).toBeNull()
})

test('a rule has one text and reads as it was written', () => {
  const text =
    '[{"from":"2026-12-01","kind":"weekdays","time":540},{"from":"2026-12-23","kind":"days","days":[1,3]}]'
  expect(storedRule(changed)).toBe(text)
  expect(readRule(text)).toEqual(changed)
  expect(storedRule(on('2026-12-01', 4, 1, 4))).toBe(storedRule(on('2026-12-01', 1, 4)))
  expect(readRule(null)).toBeNull()
})

test('a repeat of a later version gives no days, and what is known around it does', () => {
  const rule = readRule(
    '[{"from":"2026-12-01","kind":"daily"},{"from":"2026-12-24","kind":"monthly","dates":[24]}]',
  )!
  expect(givenDays(rule, '2026-12-22', '2026-12-31')).toEqual(['2026-12-22', '2026-12-23'])
  expect(nextGivenDay(rule, '2026-12-24')).toBeNull()
  const place = (on: string) => ({ series: { ...dayOf(on), rule } })
  expect(repeatName(place('2026-12-23'))).toBe('Каждый день')
  expect(repeatName(place('2026-12-24'))).toBeNull()
  for (const text of ['', '{', '7', '[7]', '[null]', '[{"from":"2026-02-30","kind":"daily"}]'])
    expect(nextGivenDay(readRule(text) ?? [], '2026-12-24')).toBeNull()
})

test('the choices read as in the design', () => {
  expect(repeatChoices.map(repeatLabel)).toEqual([
    'Не повторять',
    'Каждый день',
    'По будням',
    'По дням недели',
    'Раз в неделю',
  ])
})

// The values of `uuid.uuid5` in Python, which Focus compares the ids with.
test('the id of an occurrence comes from the task and the day of the rule', () => {
  const task = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
  expect(occurrenceId(task, dayOf('2026-12-24'))).toBe('2124df11-bdac-58cd-b8e7-041b08768e06')
  expect(occurrenceId(task.toUpperCase(), dayOf('2026-12-24'))).toBe(
    '2124df11-bdac-58cd-b8e7-041b08768e06',
  )
  expect(occurrenceId(task, dayOf('2026-12-25'))).not.toBe('2124df11-bdac-58cd-b8e7-041b08768e06')
})

const week = (on: string) => ({ period: 'week', on }) as const
const weekly = { kind: 'weekly' } as const

test('a week is given as soon as the rule asks for it on one of its days', () => {
  const rule: Recurrence = [
    { from: '2026-12-01', repeat: { kind: 'daily' }, time: 540 },
    // A Wednesday, then a Saturday.
    { from: '2026-12-16', repeat: weekly, time: 600 },
    { from: '2027-01-02', repeat: { kind: 'daily' }, time: null },
  ]
  const weeks = ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']
  expect(weeks.filter((on) => givesSource(rule, week(on)))).toEqual(weeks.slice(1, 4))
  expect(givenDays(rule, '2026-12-14', '2026-12-20')).toEqual(['2026-12-14', '2026-12-15'])
  expect(givenDays(rule, '2026-12-28', '2027-01-03')).toEqual(['2027-01-02', '2027-01-03'])
  expect(ruleOn(rule, week('2026-12-14'))).toMatchObject({ repeat: weekly, time: 600 })
  expect(nextGiven(rule, 'week', '2026-12-24')).toBe('2026-12-21')
  const done = new Set(['2026-12-21', '2026-12-28'])
  expect(nextGiven(rule, 'week', '2026-12-24', done)).toBeNull()
  expect(nextGiven(newRule('2027-02-10', weekly, null), 'week', '2026-12-24')).toBe('2027-02-08')
  // The change of a week begins on the first day the rule asks for it on.
  expect(changeStart(rule, week('2026-12-14'))).toBe('2026-12-16')
  expect(changeStart(rule, week('2026-12-21'))).toBe('2026-12-21')
})

test('a rule ends with its last occurrence, and reads as it was written', () => {
  const days = daily('2026-12-01')
  const ended = changedRule(days, dayOf('2026-12-23'), { repeat: null, time: 540 })
  const text =
    '[{"from":"2026-12-01","kind":"daily"},{"from":"2026-12-23","kind":"none","time":540,"last":"day"}]'
  expect(storedRule(ended)).toBe(text)
  expect(readRule(text)).toEqual(ended)
  expect(lastSource(ended)).toEqual(dayOf('2026-12-23'))
  expect(givenDays(ended, '2026-12-22', '2026-12-31')).toEqual(['2026-12-22'])
  expect(nextGivenDay(ended, '2026-12-23')).toBeNull()
  const weeks = newRule('2026-12-16', weekly, null)
  const last = changedRule(weeks, week('2026-12-21'), { repeat: null, time: null })
  expect(lastSource(last)).toEqual(week('2026-12-21'))
  expect(givesSource(last, week('2026-12-14'))).toBe(true)
  expect(givesSource(last, week('2026-12-21'))).toBe(false)
  expect(firstSource(last)).toEqual(week('2026-12-14'))
})

test('only the last segment ends a rule, and an end the series went on after keeps its occurrence', () => {
  const ended = (last: string, next: string) =>
    JSON.stringify([
      { from: '2026-12-21', kind: 'days', days: [1, 3, 5] },
      { from: '2026-12-25', kind: 'none', time: 540, last },
      { from: next, kind: 'daily' },
    ])
  const read = (text: string) => JSON.parse(soundRule(text)) as Record<string, unknown>[]
  expect(read(ended('day', '2026-12-26')).slice(1)).toEqual([
    { from: '2026-12-25', kind: 'daily', time: 540 },
    { from: '2026-12-26', kind: 'daily' },
  ])
  // Nothing between the end and the day it went on.
  expect(read(ended('day', '2026-12-29')).slice(1)).toEqual([
    { from: '2026-12-25', kind: 'daily', time: 540 },
    { from: '2026-12-26', kind: 'none' },
    { from: '2026-12-29', kind: 'daily' },
  ])
  expect(read(ended('week', '2027-01-06')).slice(1)).toEqual([
    { from: '2026-12-25', kind: 'weekly', time: 540 },
    { from: '2026-12-28', kind: 'none' },
    { from: '2027-01-06', kind: 'daily' },
  ])
  // Any other text stays as it is, also one a later version wrote.
  for (const text of [
    '[{"from":"2026-12-21","kind":"daily"},{"from":"2026-12-25","kind":"none","last":"day"}]',
    '[{"from":"2026-12-21","kind":"monthly","day":3}]',
    'не правило',
  ])
    expect(soundRule(text)).toBe(text)
})

test('what a later version wrote stays in a changed rule', () => {
  const later = '{"from":"2026-12-10","kind":"monthly","dates":[10]}'
  const rule = readRule(`[{"from":"2026-12-01","kind":"daily"},${later}]`)!
  const changed = changedRule(rule, dayOf('2026-12-23'), { repeat: weekly, time: null })
  expect(storedRule(changed)).toBe(
    `[{"from":"2026-12-01","kind":"daily"},${later},{"from":"2026-12-23","kind":"weekly"}]`,
  )
})

test('another time alone does not begin a series again that ends later', () => {
  const ended = changedRule(daily('2026-12-01'), dayOf('2026-12-23'), { repeat: null, time: null })
  const changed = changedRule(ended, dayOf('2026-12-22'), { repeat: { kind: 'daily' }, time: 540 })
  expect(changed.map(({ from }) => from)).toEqual(['2026-12-01', '2026-12-22', '2026-12-23'])
  expect(lastSource(changed)).toEqual(dayOf('2026-12-23'))
  // Another repeat does.
  const again = changedRule(ended, dayOf('2026-12-22'), { repeat: weekly, time: null })
  expect(lastSource(again)).toBeNull()
})
