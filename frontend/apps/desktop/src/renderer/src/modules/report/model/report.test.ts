import { expect, test, vi } from 'vitest'

vi.mock('@/shared/api', () => ({}))

import { keptReportDay, nextReport, shownReport } from './report'

const today = '2026-12-24'

test('the period of today goes on with the day, and any other one stays', () => {
  expect(shownReport({ period: 'week', day: null }, today)).toEqual({ day: today, current: true })
  expect(shownReport({ period: 'week', day: '2026-12-27' }, today).current).toBe(true)
  expect(shownReport({ period: 'day', day: '2026-12-23' }, today)).toEqual({
    day: '2026-12-23',
    current: false,
  })
  expect(keptReportDay('month', '2026-12-01', today)).toBeNull()
  expect(keptReportDay('week', '2026-12-01', today)).toBe('2026-12-01')
})

test('the arrows go to the periods beside and come back to the one of today', () => {
  const place = { tool: null } as const
  const before = nextReport({ ...place, period: 'week', day: today }, -1, today)
  expect(before).toBe('2026-12-14')
  expect(nextReport({ ...place, period: 'week', day: before! }, 1, today)).toBeNull()
  expect(nextReport({ ...place, period: 'month', day: today }, 1, today)).toBe('2027-01-01')
  expect(nextReport({ ...place, period: 'day', day: '2026-12-25' }, -1, today)).toBeNull()
})
