import { afterEach, expect, test, vi } from 'vitest'

import {
  completionLabel,
  dayLabel,
  pastDayLabel,
  isOverdue,
  formatPlannedTime,
  minutesOfDay,
  parsePlannedTime,
  phoneCompletionLabel,
  scheduleChipLabel,
  taskRowMeta,
  timeToolsLabel,
} from './model/task-row.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

test('a planned time reads 24-hour whatever the locale', () => {
  expect(formatPlannedTime(9 * 60)).toBe('09:00')
  expect(formatPlannedTime(13 * 60 + 5)).toBe('13:05')
  expect(formatPlannedTime(0)).toBe('00:00')
  expect(formatPlannedTime(23 * 60 + 59)).toBe('23:59')
})

test('a time of day converts between a Date, an input value and minutes', () => {
  expect(minutesOfDay(new Date(2026, 11, 21, 9, 30))).toBe(570)
  expect(parsePlannedTime('09:30')).toBe(570)
  expect(parsePlannedTime('9:05')).toBe(545)
  expect(parsePlannedTime('24:00')).toBeNull()
  expect(parsePlannedTime('9 AM')).toBeNull()
})

test('the metadata line shows the day, its time and the delivery note', () => {
  expect(taskRowMeta({ minutes: 9 * 60 })).toMatchObject({
    schedule: 'Сегодня, 09:00',
    note: null,
  })
  expect(taskRowMeta({ delivery: { state: 'confirmed' } })).toMatchObject({
    schedule: 'Сегодня',
    note: null,
  })
  expect(taskRowMeta({ delivery: { state: 'pending' } }).note).toBe('Ожидает отправки')
})

test('the schedule chip joins the day and time with a dot', () => {
  expect(scheduleChipLabel(9 * 60)).toBe('Сегодня · 09:00')
  expect(scheduleChipLabel(null)).toBe('Сегодня')
})

test('row actions have their own accessible names', () => {
  expect(completionLabel('План')).toBe('Выполнено: План')
  expect(timeToolsLabel('План')).toBe('Инструменты времени: План')
})

test('a day reads relative to today: «Сегодня», «Завтра», else its day and short month', () => {
  const today = '2026-12-21'
  expect(dayLabel('2026-12-21', today)).toBe('Сегодня')
  expect(dayLabel('2026-12-22', today)).toBe('Завтра')
  expect(dayLabel('2026-12-20', today)).toBe('20 дек.')
  expect(dayLabel('2026-12-23', today)).toBe('23 дек.')
  // Another year is told, before and after this one.
  expect(dayLabel('2027-01-01', today)).toBe('1 янв. 2027')
  expect(dayLabel('2025-12-31', today)).toBe('31 дек. 2025')
  expect(dayLabel('2026-11-16', today)).toBe('16 нояб.')
  expect(dayLabel('2026-05-09', today)).toBe('9 мая')
  expect(dayLabel('2026-09-30', today)).toBe('30 сент.')
  // Tomorrow across the end of a month and a year.
  expect(dayLabel('2027-01-01', '2026-12-31')).toBe('Завтра')
  expect(dayLabel(null, today)).toBe('Без даты')
})

test('an open one-off occurrence of a past day is overdue', () => {
  const today = '2026-12-21'
  expect(isOverdue({ scheduledOn: '2026-12-20', completed: false }, today)).toBe(true)
  expect(isOverdue({ scheduledOn: '2026-12-20', completed: true }, today)).toBe(false)
  expect(isOverdue({ scheduledOn: '2026-12-21', completed: false }, today)).toBe(false)
  expect(isOverdue({ scheduledOn: null, completed: false }, today)).toBe(false)
})

test('the metadata line of a dated row shows its relative day and whether it is overdue', () => {
  const today = '2026-12-21'
  expect(taskRowMeta({ day: '2026-12-22', today, minutes: 13 * 60, completed: false })).toEqual({
    schedule: 'Завтра, 13:00',
    overdue: false,
    note: null,
  })
  expect(taskRowMeta({ day: '2026-11-16', today, completed: false })).toEqual({
    schedule: '16 нояб.',
    overdue: true,
    note: null,
  })
  expect(taskRowMeta({ day: '2026-11-16', today, completed: true }).overdue).toBe(false)
  // A task without a date shows no day.
  expect(taskRowMeta({ day: null, today, completed: false }).schedule).toBeNull()
  // The line of a list of today only still reads «Сегодня».
  expect(taskRowMeta({ minutes: 9 * 60 })).toEqual({
    schedule: 'Сегодня, 09:00',
    overdue: false,
    note: null,
  })
})

test('a row of «Выполненные» shows the moment of the mark instead of the planned day', () => {
  const row = { day: '2026-11-16', today: '2026-12-22', minutes: 13 * 60, completed: true }
  const marked = (...at: [number, number, number, number, number]) =>
    taskRowMeta({ ...row, completedAt: new Date(...at).toISOString() }).schedule
  expect(marked(2026, 11, 22, 14, 5)).toBe('Выполнено сегодня, 14:05')
  expect(marked(2026, 11, 22, 0, 0)).toBe('Выполнено сегодня, 00:00')
  expect(marked(2026, 11, 21, 18, 20)).toBe('Выполнено вчера, 18:20')
  expect(marked(2026, 11, 18, 9, 12)).toBe('Выполнено 18 дек., 09:12')
  expect(marked(2025, 4, 9, 23, 59)).toBe('Выполнено 9 мая 2025, 23:59')
  // Focus writes microseconds.
  const synced = new Date(2026, 11, 22, 14, 5).toISOString().replace('Z', '000Z')
  expect(taskRowMeta({ ...row, completedAt: synced }).schedule).toBe('Выполнено сегодня, 14:05')
  // A task without a date shows its moment too, beside the delivery note.
  expect(
    taskRowMeta({ ...row, day: null, completedAt: synced, delivery: { state: 'pending' } }),
  ).toEqual({ schedule: 'Выполнено сегодня, 14:05', overdue: false, note: 'Ожидает отправки' })
  // The mark is being taken away while the row is still listed.
  expect(taskRowMeta({ ...row, completed: false, completedAt: synced })).toMatchObject({
    schedule: 'Выполнено сегодня, 14:05',
    overdue: false,
  })
})

test('a mark without a known moment leaves the planned day', () => {
  const row = { day: '2026-11-16', today: '2026-12-22', completed: true }
  expect(taskRowMeta({ ...row, completedAt: null }).schedule).toBe('16 нояб.')
  expect(taskRowMeta({ ...row, completedAt: 'вчера' }).schedule).toBe('16 нояб.')
  expect(taskRowMeta({ ...row, day: null, completedAt: null }).schedule).toBeNull()
})

test('the moment of the mark follows a new time zone, which Hermes hides from the Date fields', () => {
  // The phone went far to the east: only the locale functions tell so.
  const zoned = { timeZone: 'Pacific/Kiritimati' }
  const date = Date.prototype.toLocaleDateString
  const time = Date.prototype.toLocaleTimeString
  vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, l, o) {
    return date.call(this, l, { ...zoned, ...o })
  })
  vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (this: Date, l, o) {
    return time.call(this, l, { ...zoned, ...o })
  })
  const row = { day: null, today: '2026-12-23', completed: true }
  expect(taskRowMeta({ ...row, completedAt: '2026-12-22T11:30:00.000Z' }).schedule).toBe(
    'Выполнено сегодня, 01:30',
  )
})

test('the schedule chip names the day of the task', () => {
  const today = '2026-12-21'
  expect(scheduleChipLabel(9 * 60, { day: '2026-12-22', today })).toBe('Завтра · 09:00')
  expect(scheduleChipLabel(null, { day: '2026-12-25', today })).toBe('25 дек.')
  expect(scheduleChipLabel(9 * 60, { day: '2030-12-24', today })).toBe('24 дек. 2030 · 09:00')
  expect(scheduleChipLabel(null, { day: null, today })).toBe('Без даты')
})

test('a phone row label carries its state for Maestro', () => {
  expect(phoneCompletionLabel({ title: 'A', completed: false })).toBe('A')
  expect(
    phoneCompletionLabel({ title: 'A', completed: true, delivery: { state: 'pending' } }),
  ).toBe('A, выполнено, Ожидает отправки')
})

test('a moment that has passed is told by the day of the device', () => {
  const noonOf = (day: string) => new Date(day + 'T12:00:00').toISOString()
  expect(
    ['2026-12-29', '2026-12-28', '2026-12-17', '2025-12-28'].map((day) =>
      pastDayLabel(noonOf(day), '2026-12-29'),
    ),
  ).toEqual(['Сегодня', 'Вчера', '17 дек.', '28 дек. 2025'])
})
