// Calendar days as `YYYY-MM-DD` strings, without a time zone: the planned day of an
// occurrence is a date, and «today» is the day of the device's local time zone (MVP).

const pad = (value: number) => String(value).padStart(2, '0')

/** The calendar day of `moment` in the device's local time zone. */
export function localDay(moment: Date): string {
  return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`
}

/** The calendar day `count` days after `day` (before it for a negative count). */
export function addDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number)
  const moved = new Date(Date.UTC(year!, month! - 1, date! + count))
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`
}

/** The month and day number of `day`: 1–12 and 1–31. */
export function monthAndDate(day: string): [month: number, date: number] {
  const [, month, date] = day.split('-').map(Number)
  return [month!, date!]
}
