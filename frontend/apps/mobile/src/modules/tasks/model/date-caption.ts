/** The caption above a list heading for the local day `today`: «вторник, 22 декабря». */
export function dateCaption(today: string) {
  const [year, month, day] = today.split('-').map(Number)
  // In UTC, so the time zone of the phone cannot shift the day.
  return new Date(Date.UTC(year!, month! - 1, day!)).toLocaleDateString('ru-RU', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
}
