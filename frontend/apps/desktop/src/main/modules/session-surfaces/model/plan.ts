import { z } from 'zod'

import type { Area } from './place'

/** A screen as Electron has it. */
export type KnownDisplay = { id: number; internal: boolean; bounds: Area }

const probed = z.array(
  z.object({
    /** The same as `Display.id`. */
    id: z.number(),
    width: z.number(),
    /** How high the notch is; 0 without one. */
    top: z.number(),
    /** How much of the top edge is free on either side of it. */
    left: z.number(),
    right: z.number(),
  }),
)
export type ProbedScreen = z.infer<typeof probed>[number]

/** What `probeScreens` told; throws for anything else. */
export const readProbe = (output: string): ProbedScreen[] => probed.parse(JSON.parse(output))

export type SurfacePlan = {
  /** The panel at the notch of the built-in screen, which there is one of at most. */
  notch: { display: number; area: Area } | null
  /** Whether the menu bar has the icon: for the screens without a notch. */
  menuBar: boolean
}

/**
 * Where the session shows outside the window (Q16 (#136)). The free widths beside a notch say where it is on its
 * screen, wherever that screen is among the others; Electron has the place of the screen itself. A probe of another
 * moment, whose screen has another width, tells nothing of this one.
 */
export function planSurfaces(
  displays: readonly KnownDisplay[],
  screens: readonly ProbedScreen[],
): SurfacePlan {
  for (const { id, internal, bounds } of displays) {
    const screen = screens.find((each) => each.id === id)
    if (!internal || !screen || screen.top <= 0 || screen.width !== bounds.width) continue
    const width = screen.width - screen.left - screen.right
    if (screen.left <= 0 || screen.right <= 0 || width <= 0) continue
    const area = { x: bounds.x + screen.left, y: bounds.y, width, height: screen.top }
    return { notch: { display: id, area }, menuBar: displays.length > 1 }
  }
  return { notch: null, menuBar: true }
}
