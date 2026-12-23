/** The heights of a cell of the month in px, as `.month-day` of the styles has them. */
const [heading, line] = [32, 22]

/** How many lines of previews fit a cell of `height` px; one always does. */
export const linesIn = (height: number) => Math.max(1, Math.floor((height - heading) / line))

/** How many of `count` previews show in `lines`: «Ещё N» for the others takes the last one. */
export const previewsShown = (count: number, lines: number) =>
  count <= lines ? count : Math.max(0, lines - 1)
