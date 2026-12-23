import { expect, test } from 'vitest'

import { planSurfaces, readProbe, type KnownDisplay } from './plan'

// What the probe of a MacBookPro18,3 with an outer LS27A800U told.
const output = JSON.stringify([
  { id: 1, width: 1512, top: 32, left: 663, right: 664 },
  { id: 3, width: 1920, top: 0, left: 0, right: 0 },
])
const screens = readProbe(output)
const builtIn: KnownDisplay = {
  ...{ id: 1, internal: true, bounds: { x: 0, y: 0, width: 1512, height: 982 } },
}
const outer: KnownDisplay = {
  ...{ id: 3, internal: false, bounds: { x: 1512, y: -98, width: 1920, height: 1080 } },
}
const notch = { x: 663, y: 0, width: 185, height: 32 }

test('the panel is at the notch, and the icon for the screens without one', () => {
  expect(planSurfaces([builtIn], screens)).toEqual({
    ...{ notch: { display: 1, area: notch }, menuBar: false },
  })
  expect(planSurfaces([builtIn, outer], screens)).toEqual({
    ...{ notch: { display: 1, area: notch }, menuBar: true },
  })
  // The lid is closed, or the Mac has no notch.
  expect(planSurfaces([outer], screens)).toEqual({ notch: null, menuBar: true })
  const plain = readProbe('[{"id":1,"width":1440,"top":0,"left":0,"right":0}]')
  const air = { ...builtIn, bounds: { ...builtIn.bounds, width: 1440 } }
  expect(planSurfaces([air], plain)).toEqual({ notch: null, menuBar: true })
})

test('the notch goes with its screen, which need not be the first one or at the corner', () => {
  const second = { ...builtIn, bounds: { x: 204, y: 1080, width: 1512, height: 982 } }
  const main = { ...outer, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  expect(planSurfaces([main, second], screens).notch?.area).toEqual({ ...notch, x: 867, y: 1080 })
})

test('without a probe, or with one of another moment, there is only the icon', () => {
  const nothing = { notch: null, menuBar: true }
  expect(planSurfaces([builtIn], [])).toEqual(nothing)
  // «Больше места» came after it.
  const wider = { ...builtIn, bounds: { ...builtIn.bounds, width: 1800 } }
  expect(planSurfaces([wider], screens)).toEqual(nothing)
  expect(() => readProbe('{"error":1}')).toThrow()
  expect(() => readProbe('')).toThrow()
})
