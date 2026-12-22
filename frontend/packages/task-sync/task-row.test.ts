import { expect, test } from 'vitest'

import {
  completionLabel,
  dayLabel,
  isOverdue,
  formatPlannedTime,
  minutesOfDay,
  parsePlannedTime,
  phoneCompletionLabel,
  scheduleChipLabel,
  taskRowMeta,
  timeToolsLabel,
} from './model/task-row.ts'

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
  expect(dayLabel('2027-01-01', today)).toBe('1 янв.')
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

test('the schedule chip names the day of the task', () => {
  const today = '2026-12-21'
  expect(scheduleChipLabel(9 * 60, { day: '2026-12-22', today })).toBe('Завтра · 09:00')
  expect(scheduleChipLabel(null, { day: '2026-12-25', today })).toBe('25 дек.')
  expect(scheduleChipLabel(null, { day: null, today })).toBe('Без даты')
})

test('a phone row label carries its state for Maestro', () => {
  expect(phoneCompletionLabel({ title: 'A', completed: false })).toBe('A')
  expect(
    phoneCompletionLabel({ title: 'A', completed: true, delivery: { state: 'pending' } }),
  ).toBe('A, выполнено, Ожидает отправки')
})
