const format = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

/** The caption above the Today heading: «понедельник, 21 декабря». */
export function todayLabel(date: Date) {
  return format.format(date)
}
