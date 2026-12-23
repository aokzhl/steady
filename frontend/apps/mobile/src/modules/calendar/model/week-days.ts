/** The days of a week from Monday. */
export const weekDayNames = [
  'понедельник',
  'вторник',
  'среда',
  'четверг',
  'пятница',
  'суббота',
  'воскресенье',
]

/** The place of `day` in its week, 0 for Monday. */
export const weekDayOf = (day: string) => (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7
