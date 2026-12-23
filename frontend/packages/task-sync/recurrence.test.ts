import { afterEach, expect, test } from 'vitest'

import { occurrenceId } from './model/derived-id.ts'
import {
  givenDays,
  givesDay,
  newRule,
  nextGivenDay,
  readRule,
  repeatChoices,
  repeatLabel,
  ruleOn,
  storedRule,
  weekDay,
  type Recurrence,
} from './model/recurrence.ts'
import { repeatName } from './model/series.ts'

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
  expect(ruleOn(changed, '2026-12-22')).toMatchObject({ repeat: { kind: 'weekdays' }, time: 540 })
  expect(ruleOn(changed, '2026-12-23')).toMatchObject({ time: null })
  expect(ruleOn(changed, '2026-11-30').repeat).toBeNull()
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
    '[{"from":"2026-12-01","kind":"daily"},{"from":"2026-12-24","kind":"weekly"}]',
  )!
  expect(givenDays(rule, '2026-12-22', '2026-12-31')).toEqual(['2026-12-22', '2026-12-23'])
  expect(nextGivenDay(rule, '2026-12-24')).toBeNull()
  const place = (on: string) => ({ series: { on, rule } })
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
  ])
})

// The values of `uuid.uuid5` in Python, which Focus compares the ids with.
test('the id of an occurrence comes from the task and the day of the rule', () => {
  const task = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
  expect(occurrenceId(task, 'day', '2026-12-24')).toBe('2124df11-bdac-58cd-b8e7-041b08768e06')
  expect(occurrenceId(task.toUpperCase(), 'day', '2026-12-24')).toBe(
    '2124df11-bdac-58cd-b8e7-041b08768e06',
  )
  expect(occurrenceId(task, 'day', '2026-12-25')).not.toBe('2124df11-bdac-58cd-b8e7-041b08768e06')
})
