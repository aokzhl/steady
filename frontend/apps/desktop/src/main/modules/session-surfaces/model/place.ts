type Size = { width: number; height: number }
export type Area = { x: number; y: number } & Size

/** The panel in its window: the shadow needs room around it, which lets the clicks through. */
export const panelSize = { width: 312, margin: 24, top: 6 } as const

/** The bounds of the window for a panel `height` pixels high under `icon`, whole in `screen`. */
export function boundsUnder(icon: Area, height: number, screen: Area): Area {
  const width = panelSize.width + 2 * panelSize.margin
  const middle = icon.x + icon.width / 2 - width / 2
  // The panel itself stays 8 pixels off the edge; its room for the shadow may go over it.
  const [first, last] = [
    screen.x + 8 - panelSize.margin,
    screen.x + screen.width - 8 - width + panelSize.margin,
  ]
  return {
    x: Math.round(Math.min(Math.max(middle, first), last)),
    y: Math.round(icon.y + icon.height),
    width,
    height: Math.round(height + panelSize.top + panelSize.margin),
  }
}

/** How wide the black ears beside the notch are. */
const ear = 125

/** Whether the pointer at `point` is in `area`. */
export const isIn = (point: { x: number; y: number }, area: Area) =>
  point.x >= area.x &&
  point.x < area.x + area.width &&
  point.y >= area.y &&
  point.y < area.y + area.height

/**
 * What is seen at the notch: nothing but it without a session, the ears with one, and the panel under them once it
 * is open. `height` is the one of the open panel with its ears.
 */
export function seenAt(notch: Area, { ears, height }: { ears: boolean; height: number | null }) {
  const beside = ears || height !== null ? ear : 0
  return {
    x: notch.x - beside,
    y: notch.y,
    width: notch.width + 2 * beside,
    height: Math.round(height ?? notch.height),
  }
}

/** The bounds of the window for what is seen: an open panel has a shadow around it. */
export function windowAt(seen: Area, isOpen: boolean): Area {
  if (!isOpen) return seen
  const { margin } = panelSize
  return {
    x: seen.x - margin,
    y: seen.y,
    width: seen.width + 2 * margin,
    height: seen.height + margin,
  }
}
