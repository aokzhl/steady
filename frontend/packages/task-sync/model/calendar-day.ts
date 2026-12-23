// Calendar days as `YYYY-MM-DD` strings, without a time zone: the planned day of an
// occurrence is a date, and «today» is the day of the device's local time zone (MVP).

const pad = (value: number) => String(value).padStart(2, '0')

/** The calendar day of `moment` in the device's local time zone. */
export function localDay(moment: Date): string {
  return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`
}

function readMoment(moment: string): Date | null {
  // Focus writes microseconds, which not every engine parses.
  const at = new Date(moment.replace(/(\.\d{3})\d+/, '$1'))
  return Number.isNaN(at.getTime()) ? null : at
}
const dayIn = (at: Date): string | null =>
  /\d{4}-\d{2}-\d{2}/.exec(at.toLocaleDateString('sv-SE'))?.[0] ?? null

/**
 * The day (`YYYY-MM-DD`) and the 24-hour time (`HH:MM`) of an ISO 8601 moment in the device's
 * local time zone; null for a malformed one. It asks the locale functions, as the Swedish locale
 * writes both that way: Hermes keeps the time zone it started with for the fields of a Date.
 */
export function deviceDayAndTime(moment: string): { day: string; time: string } | null {
  const at = readMoment(moment)
  if (!at) return null
  const day = dayIn(at)
  const [, hours, minutes] =
    /(\d{1,2})\D(\d{2})/.exec(
      at.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    ) ?? []
  if (!day || !hours || !minutes) return null
  return { day, time: hours.padStart(2, '0') + ':' + minutes }
}

/** The day of an ISO 8601 moment in the device's local time zone, as `deviceDayAndTime` tells it. */
export function deviceDay(moment: string): string | null {
  const at = readMoment(moment)
  return at && dayIn(at)
}

/** The name of the time zone of the device, `Asia/Almaty`; null where it is not known. */
export const deviceTimeZone = (): string | null =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || null

/** The calendar day `count` days after `day` (before it for a negative count). */
export function addDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number)
  const moved = new Date(Date.UTC(year!, month! - 1, date! + count))
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`
}

/** Whether `text` is a day that exists, as `YYYY-MM-DD`: the 31st of February does not. */
export function isCalendarDay(text: string): boolean {
  return /^\d{4}-\d\d-\d\d$/.test(text) && addDays(text, 0) === text
}

/** The month and day number of `day`: 1–12 and 1–31. */
export function monthAndDate(day: string): [month: number, date: number] {
  const [, month, date] = day.split('-').map(Number)
  return [month!, date!]
}
