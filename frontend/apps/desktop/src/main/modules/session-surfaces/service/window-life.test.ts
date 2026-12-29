import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { createWindowLife } from './window-life'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** An app that quits as Electron does: `before-quit` first, and only then its windows close, whichever comes first. */
function application({ fullScreen = false } = {}) {
  const state = {
    unsaved: false,
    shown: true,
    fullScreen,
    panel: true,
    ended: false,
    frozen: false,
  }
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
  /** The questions of the system: how to answer each, and whether it was taken away. */
  const questions: { choose: (leave: boolean) => void; signal: AbortSignal }[] = []
  const askUser = vi.fn(
    (signal: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        questions.push({ choose: resolve, signal })
        // As a message box does that is closed by its signal.
        signal.addEventListener('abort', () => resolve(false))
      }),
  )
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
    pageAnswers: () => (state.frozen ? new Promise(() => {}) : Promise.resolve()),
    askUser,
    isUnsaved: () => state.unsaved,
    quit,
    background: false,
  })
  const red = () => prevented(life.close)
  return { state, life, askPage, questions, quit, red, leftFullScreen: () => left() }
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

test('a page that hangs over ⌘Q leaves the question to the system, and the user may leave or stay', async () => {
  const { state, askPage, questions, quit, red } = application()
  red()
  Object.assign(state, { unsaved: true, frozen: true })
  quit()
  await vi.advanceTimersByTimeAsync(2_500)
  expect(questions).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1_000)
  // The question belongs to the window, so that has to be there.
  expect(questions).toHaveLength(1)
  expect(state).toMatchObject({ shown: true, ended: false })
  // ⌘Q over the question asks nothing twice.
  quit()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(questions).toHaveLength(1)
  questions[0]!.choose(false)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(state.ended).toBe(false)
  expect(questions).toHaveLength(1)
  quit()
  expect(askPage).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(3_500)
  questions[1]!.choose(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(state.ended).toBe(true)
})

test('a page that answers may save for as long as it needs, and hangs later as well', async () => {
  const { state, questions, quit } = application()
  state.unsaved = true
  quit()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(questions).toHaveLength(0)
  state.frozen = true
  await vi.advanceTimersByTimeAsync(5_000)
  expect(questions).toHaveLength(1)
})

test('a page that comes back takes the question over', async () => {
  const saved = application()
  Object.assign(saved.state, { unsaved: true, frozen: true })
  saved.quit()
  await vi.advanceTimersByTimeAsync(3_500)
  // It has saved everything after all.
  saved.life.answer(true)
  expect(saved.questions[0]!.signal.aborted).toBe(true)
  expect(saved.state.ended).toBe(true)

  const asks = application()
  Object.assign(asks.state, { unsaved: true, frozen: true })
  asks.quit()
  await vi.advanceTimersByTimeAsync(3_500)
  asks.life.questionShown()
  expect(asks.questions[0]!.signal.aborted).toBe(true)
  // The user has read its question for a while; that nothing answers now is no reason for another one.
  await vi.advanceTimersByTimeAsync(60_000)
  expect(asks.questions).toHaveLength(1)
  expect(asks.state.ended).toBe(false)
  asks.life.answer(true)
  expect(asks.state.ended).toBe(true)
})

test('a page that comes back after the user has stayed does not quit by itself', async () => {
  const { state, life, questions, quit } = application()
  Object.assign(state, { unsaved: true, frozen: true })
  quit()
  await vi.advanceTimersByTimeAsync(3_500)
  questions[0]!.choose(false)
  await vi.advanceTimersByTimeAsync(0)
  life.answer(true)
  expect(state.ended).toBe(false)
  // Its own question, if it could not save, is asked all the same.
  life.questionShown()
  life.answer(true)
  expect(state.ended).toBe(true)
})

test('⌘Q over a question of the system that is out of sight shows it again', async () => {
  const { state, questions, quit } = application()
  Object.assign(state, { unsaved: true, frozen: true })
  quit()
  await vi.advanceTimersByTimeAsync(3_500)
  state.shown = false
  quit()
  expect(state).toMatchObject({ shown: true, ended: false })
  expect(questions).toHaveLength(1)
})

test('a page that hangs once everything is saved keeps nobody from quitting', async () => {
  for (const savedAfter of [500, 1_500]) {
    const { state, questions, quit } = application()
    state.unsaved = true
    quit()
    await vi.advanceTimersByTimeAsync(savedAfter)
    // It tells of the save, and hangs before it answers.
    Object.assign(state, { unsaved: false, frozen: true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(questions).toHaveLength(0)
    expect(state.ended).toBe(true)
  }
  const { state, questions, quit } = application()
  Object.assign(state, { unsaved: true, frozen: true })
  quit()
  await vi.advanceTimersByTimeAsync(1_000)
  state.unsaved = false
  await vi.advanceTimersByTimeAsync(5_000)
  expect(questions).toHaveLength(0)
  expect(state.ended).toBe(true)
})

test('who has stayed without the page may quit once it answers again', async () => {
  const { state, life, questions, quit } = application()
  Object.assign(state, { unsaved: true, frozen: true })
  quit()
  await vi.advanceTimersByTimeAsync(3_500)
  questions[0]!.choose(false)
  await vi.advanceTimersByTimeAsync(0)
  state.frozen = false
  quit()
  life.answer(true)
  expect(state.ended).toBe(true)
})
