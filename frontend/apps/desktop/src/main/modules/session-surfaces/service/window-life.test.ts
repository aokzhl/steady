import { expect, test, vi } from 'vitest'

import { createWindowLife } from './window-life'

/** An app that quits as Electron does: `before-quit` first, and only then its windows close, whichever comes first. */
function application({ fullScreen = false } = {}) {
  const state = { unsaved: false, shown: true, fullScreen, panel: true, ended: false }
  let left = () => {}
  const window = {
    hide: () => void (state.shown = false),
    show: () => void (state.shown = true),
    showInactive: () => void (state.shown = true),
    isMinimized: () => false,
    restore: () => {},
    isFullScreen: () => state.fullScreen,
    setFullScreen: (next: boolean) => void (state.fullScreen = next),
    once: (_event: 'leave-full-screen', run: () => void) => (left = run),
  }
  const askPage = vi.fn()
  const prevented = (run: (event: { preventDefault: () => void }) => void) => {
    let is = false
    run({ preventDefault: () => (is = true) })
    return is
  }
  function quit() {
    if (prevented(life.beforeQuit)) return
    state.panel = false
    state.ended = !prevented(life.close)
  }
  const life = createWindowLife({
    window: () => window,
    start: () => {},
    askPage,
    isUnsaved: () => state.unsaved,
    quit,
    background: false,
  })
  const red = () => prevented(life.close)
  return { state, life, askPage, quit, red, leftFullScreen: () => left() }
}

test('the red button hides the window, also with input that is not saved, and asks nothing', () => {
  const { state, life, askPage, red } = application()
  state.unsaved = true
  expect(red()).toBe(true)
  expect(state.shown).toBe(false)
  expect(askPage).not.toHaveBeenCalled()
  life.show()
  expect(state.shown).toBe(true)
})

test('whoever stays after ⌘Q has the panel and the window, and the red button hides again', () => {
  const { state, life, askPage, quit, red } = application()
  red()
  state.unsaved = true
  quit()
  expect(askPage).toHaveBeenCalledOnce()
  // Nothing closed, and the window is not shown before there is something to ask.
  expect(state).toMatchObject({ panel: true, shown: false, ended: false })
  life.answer(false)
  expect(life.isQuitting()).toBe(false)
  expect(red()).toBe(true)
  quit()
  life.answer(true)
  expect(state.ended).toBe(true)
})

test('without input to lose the app quits at once', () => {
  const { state, askPage, quit } = application()
  quit()
  expect(askPage).not.toHaveBeenCalled()
  expect(state.ended).toBe(true)
})

test('a window shown again on its way out of the full screen stays', () => {
  const back = application({ fullScreen: true })
  back.red()
  expect(back.state).toMatchObject({ shown: true, fullScreen: false })
  back.life.show()
  back.leftFullScreen()
  expect(back.state.shown).toBe(true)
  const gone = application({ fullScreen: true })
  gone.red()
  gone.leftFullScreen()
  expect(gone.state.shown).toBe(false)
})
