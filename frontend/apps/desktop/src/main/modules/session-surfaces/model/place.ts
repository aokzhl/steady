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
