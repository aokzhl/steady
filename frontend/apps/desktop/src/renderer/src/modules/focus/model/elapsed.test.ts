import { clockText } from '@steady/task-sync/time-session'
import { expect, test } from 'vitest'
import type { ActiveSession } from '@/shared/api'
import { elapsedMs, shownAt, untilNextSecond } from './elapsed'

const session = (running: boolean, activeMs: number): ActiveSession => ({
  id: 'session',
  tool: 'stopwatch',
  owner: null,
  title: null,
  running,
  activeMs,
})

test('the time goes on from the moment it was told, whatever ticks were missed', () => {
  const shown = shownAt(session(true, 4200), 1000)
  expect(clockText(elapsedMs(shown, 1000))).toBe('00:04')
  expect(clockText(elapsedMs(shown, 1800))).toBe('00:05')
  // The window was hidden for an hour.
  expect(clockText(elapsedMs(shown, 3_601_000))).toBe('60:04')
})

test('the time stands on a pause', () => {
  expect(elapsedMs(shownAt(session(false, 4200), 1000), 90_000)).toBe(4200)
})

test('the next tick is at the next second and never at once', () => {
  expect([0, 400, 999.6, 1000].map(untilNextSecond)).toEqual([1000, 600, 1, 1000])
})
