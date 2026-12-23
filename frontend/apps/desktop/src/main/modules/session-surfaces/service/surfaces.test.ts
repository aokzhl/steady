import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ActiveSession, PanelPlace } from '../../../../panel-ipc'
import type { Area } from '../model/place'
import type { KnownDisplay } from '../model/plan'
import { createSurfaces, type OpenSession, type SurfacesPorts } from './surfaces'

const builtIn: KnownDisplay = {
  id: 1,
  internal: true,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
}
const outer: KnownDisplay = {
  id: 3,
  internal: false,
  bounds: { x: 1512, y: 0, width: 1920, height: 1080 },
}
const notched = { id: 1, width: 1512, top: 32, left: 663, right: 664 }
const plain = { id: 3, width: 1920, top: 0, left: 0, right: 0 }
const session = {
  id: 's',
  tool: 'stopwatch',
  running: true,
  activeMs: 65_000,
  pomodoro: null,
} as ActiveSession

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A Mac with these screens; the surfaces have settled once it is returned. */
async function mac(displays: KnownDisplay[], probe: SurfacesPorts['probe'] | null = null) {
  const world = {
    /** How often the pointer was asked for. */
    looks: 0,
    displays,
    pointer: { x: 700, y: 500 },
    bounds: null as Area | null,
    visible: false,
    keys: false,
    place: null as PanelPlace | null,
    icons: 0,
    time: '',
  }
  let changed = () => {}
  let pressIcon = (_icon: Area) => {}
  let follower: Parameters<OpenSession['follow']>[0] = () => {}
  const hide = vi.fn(() => void Object.assign(world, { visible: false, keys: false }))
  const surfaces = createSurfaces({
    session: {
      follow(listener) {
        follower = listener
        listener({ session: null })
      },
    },
    panel: {
      setBounds: (bounds) => (world.bounds = bounds),
      show(takesKeys) {
        world.visible = true
        world.keys ||= takesKeys
      },
      hide,
      hasKeys: () => world.keys,
      tell: (place) => (world.place = place),
      tellSession: () => {},
    },
    addIcon(press) {
      world.icons += 1
      pressIcon = press
      return {
        setTime: (time) => (world.time = time),
        remove: () => void (world.icons -= 1),
      }
    },
    displays: () => world.displays,
    onDisplays: (listener) => (changed = listener),
    screenOf: () => outer.bounds,
    probe:
      probe ??
      (async () =>
        JSON.stringify(world.displays.map(({ id }) => (id === 1 ? notched : { ...plain, id })))),
    pointer() {
      world.looks += 1
      return world.pointer
    },
    now: () => Date.now(),
  })
  await vi.advanceTimersByTimeAsync(0)
  return {
    world,
    surfaces,
    hide,
    tell: (next: ActiveSession | null) => follower({ session: next }),
    pressIcon: () => pressIcon({ x: 2000, y: 0, width: 60, height: 24 }),
    async point(x: number, y: number) {
      world.pointer = { x, y }
      await vi.advanceTimersByTimeAsync(1000)
    },
    async screens(next: KnownDisplay[]) {
      world.displays = next
      // One change of the screens tells itself several times.
      for (let count = 0; count < 3; count += 1) changed()
      await vi.advanceTimersByTimeAsync(2000)
    },
  }
}
const notch = { x: 663, y: 0, width: 185, height: 32 }
const ears = { x: 538, y: 0, width: 435, height: 32 }

test('the pointer opens the panel at the notch and closes it, and the keys stay where they are', async () => {
  const { world, tell, point } = await mac([builtIn])
  // A lone screen with a notch needs no icon, and without a session nothing stands beside it.
  expect(world).toMatchObject({ icons: 0, bounds: notch, visible: true, keys: false })
  tell(session)
  expect(world.bounds).toEqual(ears)
  expect(world.place).toEqual({ at: 'notch', open: false, notch: { width: 185, height: 32 } })
  await point(600, 10)
  expect(world.place).toMatchObject({ at: 'notch', open: true })
  // The room for the shadow is around it.
  expect(world.bounds).toEqual({ x: 514, y: 0, width: 483, height: 278 + 24 })
  await point(600, 200)
  expect(world.place).toMatchObject({ open: true })
  await point(600, 600)
  expect(world).toMatchObject({ bounds: ears, keys: false })
  expect(world.place).toMatchObject({ open: false })
})

test('a passing pointer does not open it, and Escape under the pointer keeps it closed', async () => {
  const { world, surfaces, point } = await mac([builtIn])
  world.pointer = { x: 700, y: 10 }
  surfaces.point(true)
  await vi.advanceTimersByTimeAsync(50)
  world.pointer = { x: 700, y: 600 }
  surfaces.point(false)
  await vi.advanceTimersByTimeAsync(100)
  expect(world.place).toMatchObject({ open: false })
  await point(700, 10)
  expect(world.place).toMatchObject({ open: true })
  surfaces.dismiss()
  // The window that goes tells that the pointer has left it, and the pointer has not.
  surfaces.point(false)
  await point(701, 10)
  expect(world.place).toMatchObject({ open: false })
  await point(700, 600)
  await point(700, 10)
  expect(world.place).toMatchObject({ open: true })
})

test('a pressed panel has the keys and gives them back, and typing in it needs no pointer', async () => {
  const { world, surfaces, hide, point } = await mac([builtIn])
  await point(700, 10)
  surfaces.press(false)
  expect(world.keys).toBe(true)
  surfaces.press(true)
  await point(700, 600)
  expect(world.place).toMatchObject({ open: true })
  hide.mockClear()
  surfaces.dismiss()
  // Only a window that goes gives the keys back.
  expect(hide).toHaveBeenCalledOnce()
  expect(world).toMatchObject({ visible: true, keys: false, bounds: notch })
  await point(700, 10)
  surfaces.press(false)
  await point(700, 600)
  expect(world.place).toMatchObject({ open: false })
})

test('the screens come and go with one panel and one icon, and the session goes on', async () => {
  const { world, surfaces, tell, screens, point } = await mac([builtIn, outer])
  tell(session)
  expect(world).toMatchObject({ icons: 1, bounds: ears, time: '01:05' })
  await point(700, 10)
  surfaces.press(false)
  expect(world.place).toMatchObject({ at: 'notch', open: true })
  // The lid closes over the open panel.
  await screens([outer])
  expect(world).toMatchObject({ icons: 1, visible: false })
  expect(world.place).toEqual({ at: 'icon', open: false })
  await vi.advanceTimersByTimeAsync(1000)
  expect(world.time).not.toBe('01:05')
  world.pointer = { x: 0, y: 500 }
  await screens([builtIn, outer])
  expect(world).toMatchObject({ icons: 1, visible: true, bounds: ears })
  expect(world.place).toMatchObject({ at: 'notch', open: false })
  await screens([builtIn])
  expect(world.icons).toBe(0)
  await screens([builtIn, outer])
  expect(world.icons).toBe(1)
})

test('the panel under the icon is where it was pressed, and the one at the notch comes back after it', async () => {
  const { world, surfaces, pressIcon } = await mac([builtIn, outer])
  pressIcon()
  expect(world.place).toEqual({ at: 'icon', open: true })
  expect(world).toMatchObject({ keys: true, bounds: { x: 1850, y: 24, width: 360 } })
  surfaces.resize({ at: 'icon', open: true, height: 300 })
  expect(world.bounds?.height).toBe(330)
  // The page tells the size of what it showed before.
  surfaces.resize({ at: 'notch', open: true, height: 500 })
  expect(world.bounds?.height).toBe(330)
  // The press takes the keys from it first, and closes it.
  surfaces.lostKeys()
  pressIcon()
  expect(world.place).toMatchObject({ at: 'notch', open: false })
  expect(world.bounds).toEqual(notch)
  await vi.advanceTimersByTimeAsync(400)
  pressIcon()
  expect(world.place).toEqual({ at: 'icon', open: true })
  pressIcon()
  expect(world.place).toMatchObject({ at: 'notch', open: false })
})

test('without an answer about the screens there is the icon alone', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const failed = await mac([builtIn], async () => {
    throw new Error('ETIMEDOUT')
  })
  expect(failed.world).toMatchObject({ icons: 1, visible: false, place: { at: 'icon' } })
  await failed.point(700, 10)
  expect(failed.world.place).toEqual({ at: 'icon', open: false })
})

test('a late answer of the system is asked for again', async () => {
  let asked = 0
  const answer = async () => JSON.stringify([{ ...notched, width: ++asked < 3 ? 1800 : 1512 }])
  const { world } = await mac([builtIn], answer)
  expect(world.icons).toBe(1)
  await vi.advanceTimersByTimeAsync(3000)
  expect(asked).toBe(3)
  expect(world).toMatchObject({ icons: 0, bounds: notch, visible: true })
})

test('a pressed panel does not stay over the app the user went to', async () => {
  const { world, surfaces, point } = await mac([builtIn])
  await point(700, 10)
  surfaces.press(false)
  surfaces.press(true)
  world.keys = false
  // ⌘Tab with the pointer still over it.
  surfaces.lostKeys()
  expect(world.place).toMatchObject({ open: true })
  await point(700, 600)
  expect(world.place).toMatchObject({ open: false })
})

test('while the system does not answer there is the icon, and the answer takes its place', async () => {
  let answer = (_output: string) => {}
  const slow = await mac([builtIn], () => new Promise((resolve) => (answer = resolve)))
  expect(slow.world.icons).toBe(0)
  await vi.advanceTimersByTimeAsync(1500)
  expect(slow.world).toMatchObject({ icons: 1, visible: false })
  answer(JSON.stringify([notched]))
  await vi.advanceTimersByTimeAsync(0)
  expect(slow.world).toMatchObject({ icons: 0, visible: true, bounds: notch })
})

test('the panel under the icon goes with its screen', async () => {
  const third = { ...outer, id: 4, bounds: { x: 3432, y: 0, width: 1920, height: 1080 } }
  const { world, pressIcon, screens } = await mac([outer, third])
  pressIcon()
  await screens([outer])
  // The icon was pressed on the one that stayed.
  expect(world.place).toEqual({ at: 'icon', open: true })
  await screens([third])
  expect(world).toMatchObject({ visible: false, icons: 1, place: { at: 'icon', open: false } })
})

test('nobody asks for the pointer of a Mac that sleeps or is locked, and seldom without a session', async () => {
  const { world, surfaces, tell } = await mac([builtIn])
  const looksIn = async (ms: number) => {
    const before = world.looks
    await vi.advanceTimersByTimeAsync(ms)
    return world.looks - before
  }
  expect(await looksIn(10_000)).toBeLessThanOrEqual(20)
  tell(session)
  expect(await looksIn(10_000)).toBeGreaterThan(40)
  surfaces.rest('asleep', true)
  surfaces.rest('locked', true)
  expect(await looksIn(10_000)).toBe(0)
  // Awake, but locked still.
  surfaces.rest('asleep', false)
  expect(await looksIn(10_000)).toBe(0)
  surfaces.rest('locked', false)
  expect(await looksIn(10_000)).toBeGreaterThan(40)
})

test('nothing comes after the end, not even a late answer', async () => {
  let answer = (_output: string) => {}
  let asked: AbortSignal | null = null
  const { world, surfaces, screens } = await mac([builtIn], (signal) => {
    asked = signal
    return new Promise((resolve) => (answer = resolve))
  })
  surfaces.stop()
  expect(asked!.aborted).toBe(true)
  answer(JSON.stringify([notched]))
  await screens([builtIn, outer])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(world).toMatchObject({ icons: 0, visible: false, looks: 0 })
  expect(vi.getTimerCount()).toBe(0)
})
