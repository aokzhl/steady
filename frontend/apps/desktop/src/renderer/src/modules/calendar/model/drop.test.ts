import { describe, expect, test } from 'vitest'
import { newRule } from '@steady/task-sync/recurrence'
import { weekDayProblem } from '@steady/task-sync/task-refusal'
import type { TaskListItem } from '@/shared/api'
import { dropOn, isMovable } from './drop'

// A Wednesday.
const today = '2026-12-23'
const [monday, friday, later] = ['2026-12-21', '2026-12-25', '2026-12-28']
const task = (scheduledOn: string | null, more: object = {}) =>
  ({
    scheduledOn,
    series: null,
    project: null,
    deletedAt: null,
    completed: false,
    skipped: false,
    children: [],
    ...more,
  }) as unknown as TaskListItem
const ofDay = (on: string, scheduledOn = on) =>
  task(scheduledOn, { series: { period: 'day', on, rule: newRule(on, { kind: 'daily' }, null) } })
const ofWeek = (scheduledOn: string | null, on = monday) =>
  task(scheduledOn, { series: { period: 'week', on, rule: newRule(on, { kind: 'weekly' }, null) } })

describe('a dragged task', () => {
  test('goes to any day but its own, and a one-off one also to none', () => {
    expect(dropOn(task(today), friday, today)).toEqual({ day: friday })
    expect(dropOn(task(null), later, today)).toEqual({ day: later })
    expect(dropOn(task(today), today, today)).toBeNull()
    expect(dropOn(task(today), 'undated', today)).toEqual({ day: null })
    expect(dropOn(task(null), 'undated', today)).toBeNull()
    expect(dropOn(task(today), 'week', today)).toBeNull()
  })

  test('of a day of a series always keeps a day', () => {
    expect(dropOn(ofDay(today), friday, today)).toEqual({ day: friday })
    expect(dropOn(ofDay(today, friday), today, today)).toEqual({ day: today })
    for (const group of ['undated', 'week']) expect(dropOn(ofDay(today), group, today)).toBeNull()
  })

  test('of a week goes only to a day of it, or to none', () => {
    expect(dropOn(ofWeek(null), friday, today)).toEqual({ day: friday })
    expect(dropOn(ofWeek(null), later, today)).toEqual({ refused: weekDayProblem })
    expect(dropOn(ofWeek(friday), '2026-12-20', today)).toEqual({ refused: weekDayProblem })
    for (const group of ['undated', 'week']) {
      expect(dropOn(ofWeek(friday), group, today)).toEqual({ day: null })
      expect(dropOn(ofWeek(null), group, today)).toBeNull()
    }
    // The group has the weeks of today only.
    expect(dropOn(ofWeek('2026-12-30', later), 'week', today)).toBeNull()
    expect(dropOn(ofWeek('2026-12-30', later), 'undated', today)).toEqual({ day: null })
  })

  test('that is done keeps a day: the groups without one have the open tasks', () => {
    const done = { completed: true }
    expect(dropOn(task(today, done), 'undated', today)).toBeNull()
    expect(dropOn(task(today, done), friday, today)).toEqual({ day: friday })
    const open = { ...done, children: [{ completed: false, skipped: false }] }
    expect(dropOn(task(today, open), 'undated', today)).toEqual({ day: null })
  })

  test('is not one that takes no changes', () => {
    expect(isMovable(task(today))).toBe(true)
    expect(isMovable(task(today, { project: { archived: true } }))).toBe(false)
    expect(isMovable(task(today, { deletedAt: '2026-12-23T09:00:00Z' }))).toBe(false)
  })
})
