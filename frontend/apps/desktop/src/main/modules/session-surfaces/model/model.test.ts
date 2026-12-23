import { expect, test } from 'vitest'

import { closing } from './closing'
import { boundsUnder } from './place'

test('the window hides, and closes only as the app quits', () => {
  const nothing = { quitting: false, unsaved: false, leaving: false }
  expect(closing(nothing)).toBe('hide')
  expect(closing({ ...nothing, unsaved: true })).toBe('hide')
  expect(closing({ ...nothing, quitting: true })).toBe('close')
  expect(closing({ ...nothing, quitting: true, unsaved: true })).toBe('ask')
  expect(closing({ quitting: true, unsaved: true, leaving: true })).toBe('close')
})

test('the panel is under the icon and whole on its screen', () => {
  const screen = { x: 0, y: 0, width: 1512, height: 982 }
  const icon = { x: 1000, y: 0, width: 60, height: 32 }
  const under = boundsUnder(icon, 246, screen)
  expect(under).toEqual({ x: 850, y: 32, width: 360, height: 276 })
  // At the edge it moves aside: the panel stands 24 pixels inside of its window.
  const last = boundsUnder({ ...icon, x: 1480 }, 246, screen)
  expect(last.x + 24 + 312).toBe(1512 - 8)
  expect(boundsUnder({ ...icon, x: -20 }, 246, screen).x + 24).toBe(8)
  const second = { x: -1920, y: -98, width: 1920, height: 1080 }
  expect(boundsUnder({ x: -1000, y: -98, width: 30, height: 24 }, 100, second)).toMatchObject({
    ...{ x: -1165, y: -74 },
  })
})
