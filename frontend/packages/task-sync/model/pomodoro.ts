// The stages of a pomodoro (spec #142, «Правила сессии»): how long each one is and what comes after it.
// Pure: no database, no platform, no clock. `time-session.ts` makes a session of them, and
// `@steady/task-sync/time-session` exports what a client needs.

/** The settings a pomodoro goes by, the lengths in minutes. A session keeps the ones it began with. */
export type PomodoroPlan = {
  work: number
  shortBreak: number
  longBreak: number
  /** How many work intervals a session has. */
  intervals: number
  /** After how many full pomodoros the break is the long one. */
  longBreakAfter: number
  autoBreak: boolean
  /** Only a session of a task goes on with the next interval by itself. */
  autoNext: boolean
}

export const defaultPlan: PomodoroPlan = {
  work: 25,
  shortBreak: 5,
  longBreak: 15,
  intervals: 4,
  longBreakAfter: 4,
  autoBreak: false,
  autoNext: false,
}

export type PomodoroStage = 'work' | 'shortBreak' | 'longBreak'

/** Where a pomodoro is. */
export type Pomodoro = {
  plan: PomodoroPlan
  stage: PomodoroStage
  /** The stage has not begun: it waits for the user. */
  waiting: boolean
  /** The number of the work interval, from 1; a break has the one of the interval before it. */
  interval: number
  /** What was left of the stage, in ms, when its running part began or its last one ended. */
  leftMs: number
  /** During an early break, what is left of the work interval it interrupted. */
  resumeMs: number | null
  /** The full pomodoros of this session: only the natural end of an interval gives one. */
  full: number
}

const minute = 60_000

/** How long a stage is by the plan, in ms. */
export const stageMs = ({ plan, stage }: Pick<Pomodoro, 'plan' | 'stage'>): number =>
  plan[stage] * minute

export const firstInterval = (plan: PomodoroPlan): Pomodoro => ({
  plan,
  stage: 'work',
  waiting: false,
  interval: 1,
  leftMs: plan.work * minute,
  resumeMs: null,
  full: 0,
})

/**
 * What comes after a stage: `over` if nothing does. `cycle` counts the full pomodoros towards the long
 * break, over all sessions.
 */
export type NextStage = { pomodoro: Pomodoro; over: boolean; cycle: number }

const onto = (
  pomodoro: Pomodoro,
  stage: PomodoroStage,
  changes: Partial<Pomodoro> = {},
): Pomodoro => ({
  ...pomodoro,
  stage,
  leftMs: stageMs({ plan: pomodoro.plan, stage }),
  resumeMs: null,
  ...changes,
})

/** After the natural end of a work interval. */
export function afterWork(pomodoro: Pomodoro, before: number): NextStage {
  const { plan, interval } = pomodoro
  const cycle = before + 1
  const ended = { ...pomodoro, leftMs: 0, full: pomodoro.full + 1 }
  const long = cycle >= plan.longBreakAfter
  if (interval >= plan.intervals && (plan.intervals === 1 || !long))
    return { pomodoro: ended, over: true, cycle }
  return { pomodoro: onto(ended, long ? 'longBreak' : 'shortBreak'), over: false, cycle }
}

/** How many minutes one change of the time left takes away or adds at most. */
export const mostAdjustment = 20
/** The change offered first. */
export const firstAdjustment = 5

export const isAdjustment = (minutes: number): boolean =>
  Number.isInteger(minutes) && Math.abs(minutes) <= mostAdjustment

/**
 * The work interval with `minutes` more or less of it, `passed` ms since `leftMs` was told. With nothing
 * left the user has ended it by hand (Q13 (#136)): it is no full pomodoro, and the break waits for them
 * whatever Auto Break says.
 */
export function adjusted(
  pomodoro: Pomodoro,
  minutes: number,
  passed: number,
): { pomodoro: Pomodoro; ended: boolean } {
  const leftMs = pomodoro.leftMs + minutes * minute
  return leftMs - passed > 0
    ? { pomodoro: { ...pomodoro, leftMs }, ended: false }
    : { pomodoro: onto(pomodoro, 'shortBreak', { waiting: true }), ended: true }
}

/** After a break, whether it is over, cut short or skipped: a new cycle begins after the long one. */
export function afterBreak(pomodoro: Pomodoro, before: number): NextStage {
  const { stage, resumeMs, interval } = pomodoro
  const cycle = stage === 'longBreak' ? 0 : before
  if (resumeMs !== null)
    return { pomodoro: onto(pomodoro, 'work', { leftMs: resumeMs }), over: false, cycle }
  if (isLastBreak(pomodoro)) return { pomodoro: { ...pomodoro, leftMs: 0 }, over: true, cycle }
  return { pomodoro: onto(pomodoro, 'work', { interval: interval + 1 }), over: false, cycle }
}

/** Whether the session is over after this break. */
export const isLastBreak = ({
  plan,
  stage,
  interval,
  resumeMs,
}: Pick<Pomodoro, 'plan' | 'stage' | 'interval' | 'resumeMs'>): boolean =>
  stage !== 'work' && resumeMs === null && interval >= plan.intervals

/** The short break in the middle of a work interval: the rest of it waits. */
export const earlyBreak = (pomodoro: Pomodoro): Pomodoro =>
  onto(pomodoro, 'shortBreak', { resumeMs: pomodoro.leftMs })

/** The plan in one line: «4 × 25 мин · отдых 5 / 15 мин». */
export function planLabel({ intervals, work, shortBreak, longBreak }: PomodoroPlan): string {
  return intervals === 1
    ? `1 интервал · ${work} мин`
    : `${intervals} × ${work} мин · отдых ${shortBreak} / ${longBreak} мин`
}

/** «Сбросить цикл: 2 из 4». Sessions of one interval have no break, so the count may be over it. */
export const cycleResetLabel = (cycle: number, { longBreakAfter }: PomodoroPlan): string =>
  `Сбросить цикл: ${Math.min(cycle, longBreakAfter)} из ${longBreakAfter}`
