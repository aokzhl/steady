import { EventEmitter } from 'node:events'
import type { PowerMonitor } from 'electron'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { closeBeforeQuit, pauseWhenAway } from './user-away'

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('sleep, a locked screen, another user and a shutdown pause the session, and waking does not go on', () => {
  const power = new EventEmitter()
  const pause = vi.fn(async () => {})
  pauseWhenAway(power as unknown as PowerMonitor, pause)
  for (const event of ['suspend', 'lock-screen', 'user-did-resign-active', 'shutdown']) {
    power.emit(event)
    // Within the event: the Mac may sleep right after it.
    expect(pause).toHaveBeenCalledOnce()
    pause.mockClear()
  }
  for (const event of ['resume', 'unlock-screen', 'user-did-become-active']) power.emit(event)
  expect(pause).not.toHaveBeenCalled()
})

test('a pause that cannot be written does not stop the app', async () => {
  const power = new EventEmitter()
  pauseWhenAway(power as unknown as PowerMonitor, async () => {
    throw new Error('disk is full')
  })
  power.emit('suspend')
  await vi.waitFor(() => expect(console.error).toHaveBeenCalled())
})

describe('quitting', () => {
  /** As Electron: `quit` emits `will-quit` once the windows are closed, and ends unless prevented. */
  function application() {
    const events = new EventEmitter()
    const state = { ended: false }
    let emitting = false
    const app = {
      on: (event: 'will-quit', run: (event: Electron.Event) => void) => events.on(event, run),
      quit() {
        // Electron does not hear a request made while it handles one, also by a promise settled then.
        if (emitting) return
        emitting = true
        setImmediate(() => (emitting = false))
        let prevented = false
        events.emit('will-quit', { preventDefault: () => (prevented = true) })
        state.ended ||= !prevented
      },
    }
    return { app, state }
  }

  test('waits for the pause, however often it is asked', async () => {
    const { app, state } = application()
    let written = () => {}
    const close = vi.fn(() => new Promise<void>((resolve) => (written = resolve)))
    closeBeforeQuit(app, close)
    app.quit()
    app.quit()
    expect(state.ended).toBe(false)
    written()
    await vi.waitFor(() => expect(state.ended).toBe(true))
    expect(close).toHaveBeenCalledOnce()
  })

  test('ends at once when there is nothing to close', async () => {
    const { app, state } = application()
    closeBeforeQuit(app, async () => {})
    app.quit()
    await vi.waitFor(() => expect(state.ended).toBe(true))
  })

  test.each([
    ['fails', () => Promise.reject(new Error('disk is full'))],
    ['never ends', () => new Promise<void>(() => {})],
  ])('goes on when the closing %s', async (_name, close) => {
    vi.useFakeTimers()
    const { app, state } = application()
    closeBeforeQuit(app, close)
    app.quit()
    // The limit, and the moment the event is over.
    await vi.advanceTimersByTimeAsync(3001)
    expect(state.ended).toBe(true)
  })
})
