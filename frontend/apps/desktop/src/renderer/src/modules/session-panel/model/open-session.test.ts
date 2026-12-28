import type { ActiveSession } from '@steady/task-sync/time-session'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { SurfaceSession } from '@/shared/panel-api'
import { OpenSession } from './open-session'

const session = { id: 'session', running: true, activeMs: 0, pomodoro: null } as ActiveSession

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'], now: 0 }))
afterEach(() => void vi.useRealTimers())

function openPanel() {
  let tell: (read: SurfaceSession | null) => void = () => {}
  const stop = vi.fn()
  const done = () => vi.fn(async (..._args: unknown[]) => {})
  const api = {
    watchSession(listener: typeof tell) {
      tell = listener
      return stop
    },
    ...{ start: done(), change: done(), adjust: done(), save: done() },
  }
  const opened = new OpenSession(api)
  return { opened, api, stop, tell: (read: SurfaceSession | null) => tell(read) }
}

test('the panel tells a space without a session from no space at all', () => {
  const { opened, tell, stop } = openPanel()
  const unwatch = opened.watch()
  const now = () => [opened.isOpen, opened.focus.isKnown, opened.focus.session?.id ?? null]
  expect(now()).toEqual([null, false, null])
  tell({ session, passed: 0 })
  expect(now()).toEqual([true, true, 'session'])
  tell({ session: null, passed: 0 })
  expect(now()).toEqual([true, true, null])
  tell({ session, passed: 0 })
  // The account was left, and its session with it.
  tell(null)
  expect(now()).toEqual([false, true, null])
  unwatch()
  expect(stop).toHaveBeenCalledOnce()
})

test('the time of a session main told a while ago goes on from then', () => {
  const { opened, tell } = openPanel()
  opened.watch()
  vi.advanceTimersByTime(10_000)
  tell({ session, passed: 4000 })
  expect(opened.focus.session!.at).toBe(6000)
})

test('a tool that did not start says only that, and a command tells whether it was saved', async () => {
  const { opened, api, tell } = openPanel()
  opened.watch()
  expect(await opened.focus.start('stopwatch', null)).toBeNull()
  api.start.mockRejectedValueOnce(new Error('Уже идёт сессия. Сначала остановите её.'))
  expect(await opened.focus.start('stopwatch', null)).toBe(
    'Не удалось запустить секундомер. Повторите попытку.',
  )
  tell({ session, passed: 0 })
  expect(await opened.focus.session!.change('pause')).toBe(true)
  expect(api.change).toHaveBeenCalledWith('session', 'pause')
  api.save.mockRejectedValueOnce(new Error('disk'))
  expect(await opened.focus.session!.save()).toBe(false)
})
