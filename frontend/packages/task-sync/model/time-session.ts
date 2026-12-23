import type { SeriesSource } from './derived-id.ts'
import { activeSecondsOf, type FinishedSession } from './time-results.ts'

// The session of a time tool (spec #142, «Правила сессии»): what each command makes of it and what it
// leaves when it ends. Pure: no database, no platform, no clock; every moment comes from outside, in ms
// since 1970 in UTC. `@steady/task-sync/time-session` exports it for every client.

/** An occurrence with its task, by their ids. */
type OccurrenceOf = { task: string; occurrence: string }

/**
 * What a session is of. Without a row the id of an occurrence tells nothing after a restart, so the session
 * keeps what it comes from: the one of the parent of a subtask, and the day or the week of a series.
 */
export type SessionOwner = OccurrenceOf & {
  parent: OccurrenceOf | null
  source: SeriesSource | null
}

/** A finished part of a session; a pause is what is between two of them. */
type Part = { kind: 'work' | 'break'; startedAt: number; endedAt: number }

/** The only session of a space, also while it is paused. */
export type TimeSession = {
  id: string
  tool: 'stopwatch'
  /** Null for a session without a task. */
  owner: SessionOwner | null
  /** The title of its task when it began; null for a session without a task, unless it is called so. */
  title: string | null
  startedAt: number
  /** The IANA name of the zone it began in. */
  timeZone: string
  parts: readonly Part[]
  /** The part that goes on now; null on a pause. */
  running: Omit<Part, 'endedAt'> | null
}

export type SessionCommand =
  | ({ name: 'start' } & Pick<TimeSession, 'id' | 'tool' | 'owner' | 'title' | 'timeZone'>)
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
  const iso = (moment: number) => new Date(moment).toISOString()
  const segments = paused(session, now).parts.map(({ kind, startedAt, endedAt }) => ({
    kind,
    startedAt: iso(startedAt),
    endedAt: iso(endedAt),
  }))
  if (activeSecondsOf(segments) === 0) return null
  const { owner } = session
  return {
    session: session.id,
    tool: session.tool,
    owner: owner && { task: owner.task, occurrence: owner.occurrence },
    title: session.title,
    startedAt: iso(session.startedAt),
    endedAt: iso(now),
    timeZone: session.timeZone,
    fullPomodoros: 0,
    endReason,
    plan: null,
    segments,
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
  /** The occurrence it is of; null for one without a task. */
  owner: OccurrenceOf | null
  /** The title its task has now, or the last one this device knew; null for a session without any. */
  title: string | null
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

/** What a session is called: the title of its task, or «Без задачи». */
export const sessionTitle = ({ title }: Pick<ActiveSession, 'title'>): string =>
  title ?? 'Без задачи'

/** Why the tools of the other tasks are unavailable: «Уже идёт сессия: Собрать макет». */
export const busyLabel = (session: Pick<ActiveSession, 'title'>): string =>
  `Уже идёт сессия: ${sessionTitle(session)}`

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
