/** The caption above a list heading for the local day `today`: «вторник, 22 декабря». */
export function dateCaption(today: string) {
  const [year, month, day] = today.split('-').map(Number)
  return new Date(year!, month! - 1, day!).toLocaleDateString('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
}
