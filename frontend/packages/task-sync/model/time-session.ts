import type { SeriesSource } from './derived-id.ts'
import {
  adjusted,
  afterBreak,
  afterWork,
  earlyBreak,
  firstAdjustment,
  firstInterval,
  isLastBreak,
  stageMs,
  type NextStage,
  type Pomodoro,
  type PomodoroPlan,
  type PomodoroStage,
} from './pomodoro.ts'
import { activeSecondsOf, type FinishedSession } from './time-results.ts'

// The session of a time tool (spec #142, «Правила сессии»): what each command makes of it and what it
// leaves when it ends. Pure: no database, no platform, no clock; every moment comes from outside, in ms
// since 1970 in UTC. `@steady/task-sync/time-session` exports it for every client.

export {
  cycleResetLabel,
  defaultPlan,
  firstAdjustment,
  isAdjustment,
  mostAdjustment,
  planLabel,
  type PomodoroPlan,
  type PomodoroStage,
} from './pomodoro.ts'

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
  tool: SessionTool
  /** Null for a session without a task. */
  owner: SessionOwner | null
  /** The title of its task when it began; null for a session without a task, unless it is called so. */
  title: string | null
  startedAt: number
  /** The IANA name of the zone it began in. */
  timeZone: string
  parts: readonly Part[]
  /** The part that goes on now; null on a pause, and while a stage of a pomodoro waits. */
  running: Omit<Part, 'endedAt'> | null
  /** Only of a pomodoro. */
  pomodoro?: Pomodoro
}

/** The tools a session starts with. */
export type SessionTool = 'pomodoro' | 'stopwatch'

/** What the user does with a session; `sessionActions` tells what there is to do now. */
export type SessionAction =
  | 'pause'
  | 'resume'
  | 'stop'
  /** An early break: the rest of the work interval waits for `backToWork`. */
  | 'takeBreak'
  /** Ends a break for the work after it, also before it begins. */
  | 'backToWork'
  | 'startBreak'
  | 'startNextInterval'
  /** `backToWork` for the break no work comes after: it ends the session. */
  | 'skipBreak'

type Beginning = Pick<TimeSession, 'id' | 'owner' | 'title' | 'timeZone'>

export type SessionCommand =
  /** Changes what is left of the work interval by whole minutes, see `isAdjustment`. */
  | { name: 'adjust'; minutes: number }
  | ({ name: 'start'; tool: 'stopwatch' } & Beginning)
  | ({ name: 'start'; tool: 'pomodoro'; plan: PomodoroPlan } & Beginning)
  | {
      name:
        | SessionAction
        | 'completeOwner'
        /** Only ends the stages that are over by now. */
        | 'settle'
    }

/** Why a second session does not start, for the user. */
export const sessionBusyProblem = 'Уже идёт сессия. Сначала остановите её.'
/**
 * Why a task with a session, or with the one of a subtask, is not taken away; `deleteTask` takes it with
 * `stopSession`, once the user has confirmed it.
 */
export const sessionOwnerProblem = 'По задаче идёт сессия. Сначала остановите её.'
/** Why the week of a session is not skipped (#170). */
export const sessionSkipProblem = 'Сначала нажмите «Стоп».'

/** The last moment a session knows: nothing after it goes back before it, whatever the clock says. */
export const lastMoment = (session: TimeSession): number =>
  session.running?.startedAt ?? session.parts.at(-1)?.endedAt ?? session.startedAt

/** The session with its running part ended at `now`: paused. */
function paused(session: TimeSession, now: number): TimeSession {
  const { running, parts, pomodoro } = session
  if (!running) return session
  const done = now > running.startedAt ? [{ ...running, endedAt: now }] : []
  return {
    ...session,
    parts: [...parts, ...done],
    running: null,
    ...(pomodoro
      ? { pomodoro: { ...pomodoro, leftMs: pomodoro.leftMs - (now - running.startedAt) } }
      : {}),
  }
}

/** The session with its stage begun or gone on with at `now`. */
const runs = (session: TimeSession, now: number, pomodoro = session.pomodoro): TimeSession => ({
  ...session,
  running: { kind: (pomodoro?.stage ?? 'work') === 'work' ? 'work' : 'break', startedAt: now },
  ...(pomodoro ? { pomodoro: { ...pomodoro, waiting: false } } : {}),
})

/** The moment the running stage of a pomodoro ends by itself; null if none does. */
export const nextBoundary = ({ running, pomodoro }: TimeSession): number | null =>
  running && pomodoro ? running.startedAt + pomodoro.leftMs : null

type Settled = { session: TimeSession; cycle: number; overAt: number | null }

/** What goes on around a session of a pomodoro. */
export type Around = {
  /** The full pomodoros towards the long break, over all sessions of the space; none by default. */
  cycle?: number | undefined
  /**
   * Whether the occurrence it is of is still to be done, true by default: once it is marked on another
   * device or its task is deleted, Auto Next begins no interval of it.
   */
  ownerOpen?: boolean | undefined
}

/** Ends the running stage at its end `boundary`, however late it is told. */
function endStage(
  session: TimeSession,
  boundary: number,
  { cycle: before = 0, ownerOpen = true }: Around,
): Settled {
  const pomodoro = session.pomodoro!
  const ended = paused(session, boundary)
  const isWork = pomodoro.stage === 'work'
  const next: NextStage = (isWork ? afterWork : afterBreak)(pomodoro, before)
  const { cycle } = next
  if (next.over) return { session: { ...ended, pomodoro: next.pomodoro }, cycle, overAt: boundary }
  // «Без задачи» the next interval waits for the user, and so it does once the task is done.
  const goesOn = isWork
    ? pomodoro.plan.autoBreak
    : pomodoro.plan.autoNext && session.owner !== null && ownerOpen
  return {
    session: goesOn
      ? runs(ended, boundary, next.pomodoro)
      : { ...ended, pomodoro: { ...next.pomodoro, waiting: true } },
    cycle,
    overAt: null,
  }
}

/** Ends every stage that is over by `now`, each at its own end. */
function settle(session: TimeSession, now: number, { cycle = 0, ownerOpen }: Around): Settled {
  let settled: Settled = { session, cycle, overAt: null }
  while (settled.overAt === null) {
    const boundary = nextBoundary(settled.session)
    if (boundary === null || boundary > now) break
    settled = endStage(settled.session, boundary, { cycle: settled.cycle, ownerOpen })
  }
  return settled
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
    fullPomodoros: session.pomodoro?.full ?? 0,
    endReason,
    plan: session.pomodoro?.plan ?? null,
    segments,
  }
}

/** What a command leaves. */
export type Applied = {
  /** Null once the session has ended. */
  session: TimeSession | null
  /** What a session that ended leaves; null without any work in it. */
  result: FinishedSession | null
  /** The full pomodoros towards the long break, over all sessions of the space. */
  cycle: number
  /** The session as it was when it ended by itself; null otherwise. */
  finished: TimeSession | null
}

/**
 * What a command at `now` makes of the session of a space, null without one, and the result it leaves
 * if it ends it with some work. The stages of a pomodoro that are over by then end first, each at its own
 * end: so the end of an interval and a stop in the same second count its time once. A second start is
 * refused; a command that has nothing to do, as the second of two quick ones, changes nothing.
 */
export function applyCommand(
  session: TimeSession | null,
  command: SessionCommand,
  now: number,
  around: Around = {},
): Applied {
  const { cycle = 0 } = around
  if (command.name === 'start') {
    if (session) throw new Error(sessionBusyProblem)
    const { id, tool, owner, title, timeZone } = command
    const started = { id, tool, owner, title, startedAt: now, timeZone, parts: [], running: null }
    const first = command.tool === 'pomodoro' ? firstInterval(command.plan) : undefined
    return { session: runs(started, now, first), result: null, cycle, finished: null }
  }
  if (!session) return { session, result: null, cycle, finished: null }
  const at = Math.max(now, lastMoment(session))
  const settled = settle(session, at, around)
  const end = (of: Settled, moment: number, reason: FinishedSession['endReason']): Applied => ({
    session: null,
    result: finished(of.session, moment, reason),
    cycle: of.cycle,
    finished: reason === 'finished' ? of.session : null,
  })
  if (settled.overAt !== null) return end(settled, settled.overAt, 'finished')
  if (command.name === 'stop' || command.name === 'completeOwner')
    return end(
      // A long break that is left is not to be offered again by the next session.
      { ...settled, cycle: settled.session.pomodoro?.stage === 'longBreak' ? 0 : settled.cycle },
      at,
      command.name === 'stop' ? 'stopped' : 'owner_completed',
    )
  const next =
    command.name === 'adjust'
      ? { ...settled, session: withAdjusted(settled.session, command.minutes, at) }
      : changed(settled.session, command.name, at, settled.cycle)
  if (next.overAt !== null) return end(next, next.overAt, 'finished')
  return { session: next.session, result: null, cycle: next.cycle, finished: null }
}

/** Whether what is left can be changed: of a work interval that has begun, also on a pause. */
export const canAdjust = ({ pomodoro }: Pick<ActiveSession, 'pomodoro'>): boolean =>
  pomodoro !== null && pomodoro.stage === 'work' && !pomodoro.waiting && pomodoro.leftMs > 0

/** The session with another end of its work interval; any other stage stays as it is. */
function withAdjusted(session: TimeSession, minutes: number, at: number): TimeSession {
  const { pomodoro, running } = session
  if (!pomodoro || pomodoro.stage !== 'work' || pomodoro.waiting) return session
  const next = adjusted(pomodoro, minutes, running ? at - running.startedAt : 0)
  return next.ended
    ? { ...paused(session, at), pomodoro: next.pomodoro }
    : { ...session, pomodoro: next.pomodoro }
}

/** What an action at `at` makes of a session none of whose stages is over. */
function changed(
  session: TimeSession,
  action: Exclude<SessionAction, 'stop'> | 'settle',
  at: number,
  cycle: number,
): Settled {
  const as = (next: TimeSession): Settled => ({ session: next, cycle, overAt: null })
  const { pomodoro } = session
  if (action === 'pause') return as(paused(session, at))
  if (action === 'resume')
    return as(session.running || pomodoro?.waiting ? session : runs(session, at))
  if (!pomodoro || action === 'settle') return as(session)
  const isWork = pomodoro.stage === 'work'
  switch (action) {
    case 'takeBreak': {
      // The interval ended as the user asked for a break: it is the one that waits.
      if (!isWork) return as(pomodoro.waiting ? runs(session, at) : session)
      if (pomodoro.waiting || pomodoro.plan.intervals === 1) return as(session)
      const worked = paused(session, at)
      return as(runs(worked, at, earlyBreak(worked.pomodoro!)))
    }
    case 'startBreak':
      return as(!isWork && pomodoro.waiting ? runs(session, at) : session)
    case 'startNextInterval':
      return as(isWork && pomodoro.waiting ? runs(session, at) : session)
    case 'backToWork':
    case 'skipBreak': {
      if (isWork) return as(pomodoro.waiting ? runs(session, at) : session)
      if (action === 'backToWork' && isLastBreak(pomodoro)) return as(session)
      const rested = paused(session, at)
      const next = afterBreak(rested.pomodoro!, cycle)
      const { over } = next
      return {
        session: over ? { ...rested, pomodoro: next.pomodoro } : runs(rested, at, next.pomodoro),
        cycle: next.cycle,
        overAt: over ? at : null,
      }
    }
  }
}

/**
 * What a restart makes of a session the file has, known up to `checkpoint`. On the Mac it is on a pause
 * from there on: nobody worked with it while Steady was not running. On the phone, which ends apps by
 * itself, it goes on (M2 (#136)): the stages that are over by `now` end at their own ends, and a pause of
 * the user stays.
 */
export const afterRestart = (
  session: TimeSession,
  { checkpoint, now, ...around }: { checkpoint: number; now: number } & Around,
  to: OverRestart,
): Applied =>
  to === 'pause'
    ? applyCommand(session, { name: 'pause' }, checkpoint, around)
    : applyCommand(session, { name: 'settle' }, Math.max(now, checkpoint), around)

/** What becomes of a running session while the app does not run. */
export type OverRestart = 'pause' | 'goOn'

/** The end of a stage that comes by itself. */
export type StageEnd = {
  /** The moment, by the clock of the device. */
  at: number
  /** The stage that ends. */
  stage: PomodoroStage
  /** The one after it, null if the session ends, and whether it begins by itself. */
  next: PomodoroStage | null
  goesOn: boolean
}

/**
 * The next ends of stages, as they come if the user does nothing: for the notifications of a phone. The
 * last one is of the stage after which nothing goes on by itself.
 */
export function stageEnds(
  session: TimeSession,
  { cycle = 0, ownerOpen }: Around,
  most: number,
): StageEnd[] {
  const ends: StageEnd[] = []
  let now: Settled = { session, cycle, overAt: null }
  while (ends.length < most && now.overAt === null) {
    const at = nextBoundary(now.session)
    if (at === null) break
    const { stage } = now.session.pomodoro!
    now = endStage(now.session, at, { cycle: now.cycle, ownerOpen })
    ends.push({
      at,
      stage,
      next: now.overAt === null ? now.session.pomodoro!.stage : null,
      goesOn: now.session.running !== null,
    })
  }
  return ends
}

/** The session of a space for a client. */
export type ActiveSession = Pick<TimeSession, 'id' | 'tool'> & {
  /** The occurrence it is of; null for one without a task. */
  owner: OccurrenceOf | null
  /** The task its owner is a subtask of; null for any other session. */
  parent: (OccurrenceOf & { title: string }) | null
  /** The project its task is in, by its id: it does not go to the archive meanwhile. Null for none. */
  project: string | null
  /** The title its task has now, or the last one this device knew; null for a session without any. */
  title: string | null
  running: boolean
  /**
   * The time of work, in ms, when the space told it. While it runs, a client adds the time since then by
   * a clock the user cannot move, `performance.now()`. See `sessionTime`.
   */
  activeMs: number
  /** Where a pomodoro is; null for the stopwatch. */
  pomodoro: ActivePomodoro | null
  /**
   * The last write failed: the session stands on a pause in memory, with all its time, until
   * `saveSession` or any other command writes it.
   */
  unsaved: boolean
}

export type ActivePomodoro = Pick<Pomodoro, 'stage' | 'waiting' | 'interval' | 'plan'> & {
  /** What is left of the stage, in ms, at the moment of `activeMs`; it goes down while it runs. */
  leftMs: number
  /** Whether the session is over after this break. */
  last: boolean
  /** The last change of what is left, in minutes, which the next one begins with; see `canAdjust`. */
  adjustment: number
}

/** The session at the moment `at` for a client, with the title its task has now. */
export function shownSession(
  session: TimeSession,
  {
    title,
    parentTitle = null,
    project = null,
    at,
    unsaved,
    adjustment = firstAdjustment,
  }: {
    title: string | null
    /** The title the task of a subtask has now. */
    parentTitle?: string | null
    project?: string | null
    at: number
    unsaved: boolean
    adjustment?: number
  },
): ActiveSession {
  const { id, tool, owner, running, pomodoro } = session
  const passed = running ? Math.max(0, at - running.startedAt) : 0
  return {
    id,
    tool,
    owner: owner && { task: owner.task, occurrence: owner.occurrence },
    parent: owner?.parent && parentTitle !== null ? { ...owner.parent, title: parentTitle } : null,
    project,
    title,
    running: running !== null,
    activeMs: activeMs(session, at),
    pomodoro: pomodoro
      ? {
          stage: pomodoro.stage,
          waiting: pomodoro.waiting,
          interval: pomodoro.interval,
          plan: pomodoro.plan,
          leftMs: Math.max(0, pomodoro.leftMs - passed),
          last: isLastBreak(pomodoro),
          adjustment,
        }
      : null,
    unsaved,
  }
}

/**
 * The time a session shows `passed` ms after the space told it: of the stopwatch the work, of a pomodoro
 * what is left of its stage; and in how many ms it shows another one, null while it stands.
 */
export function sessionTime(
  { activeMs: worked, running, pomodoro }: Pick<ActiveSession, 'activeMs' | 'running' | 'pomodoro'>,
  passed: number,
): { text: string; changesIn: number | null } {
  const since = running ? Math.max(0, passed) : 0
  if (!pomodoro) {
    const ms = Math.floor(worked + since)
    return { text: clockText(ms), changesIn: running ? 1000 - (ms % 1000) : null }
  }
  const left = Math.max(0, Math.ceil(pomodoro.leftMs - since))
  return {
    text: clockText(Math.ceil(left / 1000) * 1000),
    changesIn: running && left > 0 ? left % 1000 || 1000 : null,
  }
}

/**
 * What `sessionTime` shows for a session once what is left is changed by `minutes`: «Новый остаток».
 */
export const adjustedTime = (
  session: Pick<ActiveSession, 'activeMs' | 'running' | 'pomodoro'>,
  minutes: number,
  passed: number,
) =>
  sessionTime(
    {
      ...session,
      pomodoro: session.pomodoro && {
        ...session.pomodoro,
        leftMs: session.pomodoro.leftMs + minutes * 60_000,
      },
    },
    passed,
  )

/** What there is to do with a session: the main action first, «Стоп» last. */
export function sessionActions({
  running,
  pomodoro,
}: Pick<ActiveSession, 'running' | 'pomodoro'>): readonly SessionAction[] {
  if (!pomodoro) return [running ? 'pause' : 'resume', 'stop']
  const { stage, waiting, plan, last, leftMs } = pomodoro
  // It has ended, and only its last write is missing.
  if (!running && leftMs === 0) return ['stop']
  if (waiting && stage === 'work')
    return [leftMs === stageMs({ plan, stage }) ? 'startNextInterval' : 'backToWork', 'stop']
  const main = running ? 'pause' : waiting ? 'startBreak' : 'resume'
  if (plan.intervals === 1) return [main, 'stop']
  return [main, stage === 'work' ? 'takeBreak' : last ? 'skipBreak' : 'backToWork', 'stop']
}

/** What the button of an action says. */
export const sessionActionLabels: Record<SessionAction, string> = {
  pause: 'Пауза',
  resume: 'Продолжить',
  stop: 'Стоп',
  takeBreak: 'Отдых',
  backToWork: 'К работе',
  startBreak: 'Начать отдых',
  startNextInterval: 'Начать следующий интервал',
  skipBreak: 'Пропустить отдых',
}

/** What a session is at: «Секундомер», «Интервал 2 из 4», «Короткий отдых». */
export function sessionStatus({ pomodoro }: Pick<ActiveSession, 'pomodoro'>): string {
  if (!pomodoro) return 'Секундомер'
  const { stage, interval, plan } = pomodoro
  if (stage === 'work') return `Интервал ${interval} из ${plan.intervals}`
  return stage === 'longBreak' ? 'Длинный отдых' : 'Короткий отдых'
}

/** The time of work as «мм:сс», `07:05`; the minutes go on after an hour, `75:00`. */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(seconds / 60), seconds % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':')
}

/** What a session is called: the title of its task, «Макет › Черновик» of a subtask, or «Без задачи». */
export const sessionTitle = ({
  title,
  parent,
}: Pick<ActiveSession, 'title'> & Partial<Pick<ActiveSession, 'parent'>>): string =>
  (parent ? parent.title + ' › ' : '') + (title ?? 'Без задачи')

/** Why the tools of the other tasks are unavailable: «Уже идёт сессия: Собрать макет». */
export const busyLabel = (session: Parameters<typeof sessionTitle>[0]): string =>
  `Уже идёт сессия: ${sessionTitle(session)}`

/**
 * Whether the session is of a task, by its id, or of a subtask of it: its deletion asks to stop the
 * session first.
 */
export const isSessionOf = (
  session: Pick<ActiveSession, 'owner' | 'parent'> | null,
  task: string,
): boolean => session?.owner?.task === task || session?.parent?.task === task

/** The same for an occurrence, which is not skipped until «Стоп», see `sessionSkipProblem`. */
export const isSessionAt = (
  session: Pick<ActiveSession, 'owner' | 'parent'> | null,
  occurrence: string,
): boolean =>
  session?.owner?.occurrence === occurrence || session?.parent?.occurrence === occurrence

/** What the clocks of a device say at one moment, in ms. */
export type ClockReading = { wall: number; steady: number }

/** The time that `now` tells to have passed, without its steps back. */
function onwards(now: () => number): () => number {
  let [last, passed] = [now(), 0]
  return () => {
    const read = now()
    passed += Math.max(0, read - last)
    last = read
    return passed
  }
}

/**
 * The time a session goes by. A running part is measured by the clock `given`, a monotonic one, which goes on evenly whatever
 * the user does with the clock of the device; the clock itself, `now`, tells when each part begins.
 * Without it the session is measured by `now`: a clock put ahead counts as time, and one put back stands for
 * a moment and goes on from what was known.
 */
export function sessionClock(now: () => number, given?: () => number) {
  const measured = given !== undefined
  const monotonic = given ?? onwards(now)
  const read = (): ClockReading => ({ wall: now(), steady: monotonic() })
  let anchor = read()
  return {
    /** What the clocks say when a command is given; it is carried out later. */
    read,
    /** The moment of a reading while a part runs. */
    at: ({ steady }: ClockReading): number => Math.round(anchor.wall + steady - anchor.steady),
    /** The moment of a reading while none runs, not before `from`: a part that begins is measured from it. */
    begin(reading: ClockReading, from = -Infinity): number {
      anchor = { ...reading, wall: Math.max(Math.round(reading.wall), from) }
      return anchor.wall
    },
    /**
     * The moment of a reading for a part that runs since before a restart: it was known up to `checkpoint`,
     * when the clocks said `then`. The absence is what the monotonic clock tells of it, unless the device was started
     * anew since, and else what the clock of the device does: how it was moved during the session is no work.
     */
    goOn(reading: ClockReading, checkpoint: number, then: ClockReading): number {
      const steady = reading.steady - then.steady
      const absence = measured && steady >= 0 ? steady : reading.wall - then.wall
      anchor = { ...reading, wall: Math.round(checkpoint + Math.max(0, absence)) }
      return anchor.wall
    },
  }
}
