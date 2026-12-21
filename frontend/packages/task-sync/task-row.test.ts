import { expect, test } from 'vitest'

import {
  completionLabel,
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
  expect(taskRowMeta({ minutes: 9 * 60 })).toEqual({ schedule: 'Сегодня, 09:00', note: null })
  expect(taskRowMeta({ delivery: { state: 'confirmed' } })).toEqual({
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

test('a phone row label carries its state for Maestro', () => {
  expect(phoneCompletionLabel({ title: 'A', completed: false })).toBe('A')
  expect(
    phoneCompletionLabel({ title: 'A', completed: true, delivery: { state: 'pending' } }),
  ).toBe('A, выполнено, Ожидает отправки')
})
