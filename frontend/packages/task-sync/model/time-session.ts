import type { FinishedSession } from './time-results.ts'

// The session of a time tool (spec #142, «Правила сессии»): what each command makes of it and what it
// leaves when it ends. Pure: no database, no platform, no clock; every moment comes from outside, in ms
// since 1970 in UTC. `@steady/task-sync/time-session` exports it for every client.

/** What a session is of: an occurrence, with the title of its task when the session began. */
export type SessionOwner = { task: string; occurrence: string; title: string }

/** A finished part of a session; a pause is what is between two of them. */
type Part = { kind: 'work' | 'break'; startedAt: number; endedAt: number }

/** The only session of a space, also while it is paused. */
export type TimeSession = {
  id: string
  tool: 'stopwatch'
  owner: SessionOwner | null
  startedAt: number
  /** The IANA name of the zone it began in. */
  timeZone: string
  parts: readonly Part[]
  /** The part that goes on now; null on a pause. */
  running: Omit<Part, 'endedAt'> | null
}

export type SessionCommand =
  | ({ name: 'start' } & Pick<TimeSession, 'id' | 'tool' | 'owner' | 'timeZone'>)
  | { name: 'pause' | 'resume' | 'stop' | 'completeOwner' }

/** Why a second session does not start, for the user. */
export const sessionBusyProblem = 'Уже идёт сессия. Сначала остановите её.'
/** Why a task with a session is not taken away for good. */
export const sessionOwnerProblem = 'По задаче идёт сессия. Сначала остановите её.'

/** The last moment a session knows: nothing after it goes back before it, whatever the clock says. */
export const lastMoment = (session: TimeSession): number =>
  session.running?.startedAt ?? session.parts.at(-1)?.endedAt ?? session.startedAt

/** The session with its running part ended at `now`: paused. */
function paused(session: TimeSession, now: number): TimeSession {
  const { running, parts } = session
  if (!running) return session
  const done = now > running.startedAt ? [{ ...running, endedAt: now }] : []
  return { ...session, parts: [...parts, ...done], running: null }
}

/** The time of work until `now`, in ms: without pauses and breaks. */
export function activeMs({ parts, running }: TimeSession, now: number): number {
  const spent = parts
    .filter(({ kind }) => kind === 'work')
    .reduce((sum, { startedAt, endedAt }) => sum + endedAt - startedAt, 0)
  return spent + (running?.kind === 'work' ? Math.max(0, now - running.startedAt) : 0)
}

/** What a session that ends at `now` leaves; null if there was no work in it (Q11 (#136)). */
function finished(
  session: TimeSession,
  now: number,
  endReason: FinishedSession['endReason'],
): FinishedSession | null {
  const ended = paused(session, now)
  const activeSeconds = Math.floor(activeMs(ended, now) / 1000)
  if (activeSeconds === 0) return null
  const iso = (moment: number) => new Date(moment).toISOString()
  return {
    session: session.id,
    tool: session.tool,
    owner: session.owner,
    startedAt: iso(session.startedAt),
    endedAt: iso(now),
    timeZone: session.timeZone,
    activeSeconds,
    fullPomodoros: 0,
    endReason,
    plan: null,
    segments: ended.parts.map(({ kind, startedAt, endedAt }) => ({
      kind,
      startedAt: iso(startedAt),
      endedAt: iso(endedAt),
    })),
  }
}

/**
 * What a command at `now` makes of the session of a space, null without one, and the result it leaves
 * if it ends it with some work. A second start is refused; a command that has nothing to do, as the
 * second of two quick ones, changes nothing.
 */
export function applyCommand(
  session: TimeSession | null,
  command: SessionCommand,
  now: number,
): { session: TimeSession | null; result: FinishedSession | null } {
  if (command.name === 'start') {
    if (session) throw new Error(sessionBusyProblem)
    const { name: _name, ...started } = command
    const running = { kind: 'work' as const, startedAt: now }
    return { session: { ...started, startedAt: now, parts: [], running }, result: null }
  }
  if (!session) return { session, result: null }
  const at = Math.max(now, lastMoment(session))
  switch (command.name) {
    case 'pause':
      return { session: paused(session, at), result: null }
    case 'resume':
      return {
        session: session.running
          ? session
          : { ...session, running: { kind: 'work', startedAt: at } },
        result: null,
      }
    case 'stop':
      return { session: null, result: finished(session, at, 'stopped') }
    case 'completeOwner':
      return { session: null, result: finished(session, at, 'owner_completed') }
  }
}

/** The session of a space for a client. */
export type ActiveSession = Pick<TimeSession, 'id' | 'tool'> & {
  /** The occurrence it is of, with the title its task has now; null for one without a task. */
  owner: SessionOwner | null
  running: boolean
  /**
   * The time of work, in ms, when the space told it. While it runs, a client adds the time since then by
   * a clock the user cannot move, `performance.now()`.
   */
  activeMs: number
}

/** The time of work as «мм:сс», `07:05`; the minutes go on after an hour, `75:00`. */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(seconds / 60), seconds % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':')
}

const forms = new Intl.PluralRules('ru')
const counted = (count: number, one: string, few: string, many: string) => {
  const form = { one, few }[forms.select(count) as 'one' | 'few'] ?? many
  return `${count} ${form}`
}

/** The time of work for a screen reader: «7 минут 5 секунд». */
export function spokenTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const [minutes, seconds] = [Math.floor(total / 60), total % 60]
  const parts = [
    ...(minutes > 0 ? [counted(minutes, 'минута', 'минуты', 'минут')] : []),
    ...(seconds > 0 || minutes === 0 ? [counted(seconds, 'секунда', 'секунды', 'секунд')] : []),
  ]
  return parts.join(' ')
}

/** Why the tools of the other tasks are unavailable: «Уже идёт сессия: Собрать макет». */
export const busyLabel = ({ owner }: Pick<ActiveSession, 'owner'>): string =>
  `Уже идёт сессия: ${owner?.title ?? 'Без задачи'}`

/** What the clocks of a device say at one moment, in ms. */
type Reading = { wall: number; steady: number }

/**
 * The time a session goes by. A running part is measured by `monotonic`, which goes on evenly whatever
 * the user does with the clock of the device; the clock itself, `now`, tells when each part begins.
 * Without `monotonic` it measures by `now` alone.
 */
export function sessionClock(now: () => number, monotonic: () => number = now) {
  const read = (): Reading => ({ wall: now(), steady: monotonic() })
  let anchor = read()
  return {
    /** What the clocks say when a command is given; it is carried out later. */
    read,
    /** The moment of a reading while a part runs. */
    at: ({ steady }: Reading): number => Math.round(anchor.wall + steady - anchor.steady),
    /** The moment of a reading while none runs, not before `from`: a part that begins is measured from it. */
    begin(reading: Reading, from = -Infinity): number {
      anchor = { ...reading, wall: Math.max(Math.round(reading.wall), from) }
      return anchor.wall
    },
  }
}
