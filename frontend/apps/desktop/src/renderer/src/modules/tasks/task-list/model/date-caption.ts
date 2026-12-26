const format = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

/** The caption above a list heading for the local day `today`: «понедельник, 21 декабря». */
export function dateCaption(today: string) {
  const [year, month, day] = today.split('-').map(Number)
  return format.format(new Date(year!, month! - 1, day!))
}
