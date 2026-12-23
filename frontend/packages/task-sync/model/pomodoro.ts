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

/** Whether one change can be of so many minutes: whole ones, and at least one of them. */
export const isAdjustment = (minutes: number): boolean =>
  Number.isInteger(minutes) && minutes !== 0 && Math.abs(minutes) <= mostAdjustment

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

/** The least and the most of each number of a plan; Focus takes no other. */
export const planLimits = {
  work: [1, 180],
  shortBreak: [1, 60],
  longBreak: [1, 120],
  intervals: [1, 99],
  longBreakAfter: [1, 12],
} as const satisfies Partial<Record<keyof PomodoroPlan, readonly [number, number]>>

export type PlanNumber = keyof typeof planLimits
const planNumbers = Object.keys(planLimits) as PlanNumber[]
const planFlags = ['autoBreak', 'autoNext'] as const

const isWithin = (name: PlanNumber, value: unknown): value is number => {
  const [least, most] = planLimits[name]
  return Number.isInteger(value) && Number(value) >= least && Number(value) <= most
}

export function isPlan(value: unknown): value is PomodoroPlan {
  if (typeof value !== 'object' || value === null) return false
  const plan = value as Record<string, unknown>
  return (
    planNumbers.every((name) => isWithin(name, plan[name])) &&
    planFlags.every((name) => typeof plan[name] === 'boolean')
  )
}

/** A plan as `tasks.pomodoro_plan` keeps it. One plan has one text, `contracts/examples/pomodoro-plans.json`. */
export const storedPlan = ({
  work,
  shortBreak,
  longBreak,
  intervals,
  longBreakAfter,
  autoBreak,
  autoNext,
}: PomodoroPlan): string =>
  JSON.stringify({ work, shortBreak, longBreak, intervals, longBreakAfter, autoBreak, autoNext })

/** The plan of a stored text; null for none, and for one this version cannot read. */
export function readPlan(text: unknown): PomodoroPlan | null {
  if (typeof text !== 'string') return null
  try {
    const plan: unknown = JSON.parse(text)
    return isPlan(plan) ? plan : null
  } catch {
    return null
  }
}

export const samePlan = (a: PomodoroPlan | null, b: PomodoroPlan | null): boolean =>
  a === b || (a !== null && b !== null && storedPlan(a) === storedPlan(b))

/**
 * The plan the next pomodoro of a task goes by: its own, else the one of its parent, else the general one.
 * A session that goes on keeps the one it began with.
 */
export const effectivePlan = (
  {
    pomodoroPlan,
    parentPlan,
  }: {
    pomodoroPlan: PomodoroPlan | null
    /** Only of a subtask. */
    parentPlan: PomodoroPlan | null
  },
  general: PomodoroPlan,
): PomodoroPlan => pomodoroPlan ?? parentPlan ?? general

/** «Параметры помодоро» as the user fills them in: the numbers as typed. */
export type PlanInput = Record<PlanNumber, string> & Pick<PomodoroPlan, 'autoBreak' | 'autoNext'>

export const planInput = (plan: PomodoroPlan): PlanInput => ({
  ...(Object.fromEntries(planNumbers.map((name) => [name, String(plan[name])])) as Record<
    PlanNumber,
    string
  >),
  autoBreak: plan.autoBreak,
  autoNext: plan.autoNext,
})

/** What each number of a plan is called in the form. */
export const planNumberLabels: Record<PlanNumber, string> = {
  intervals: 'Интервалов',
  work: 'Работа, мин',
  shortBreak: 'Короткий отдых, мин',
  longBreak: 'Длинный отдых, мин',
  longBreakAfter: 'Длинный отдых после N интервалов',
}

/** Whether the form shows the breaks and what begins by itself: a single interval has none of them. */
export const hasBreaks = ({ intervals }: Pick<PlanInput, 'intervals'>): boolean =>
  intervals.trim() !== '1'

/** What to correct in a number as typed; null for a right one. */
export function planNumberProblem(name: PlanNumber, typed: string): string | null {
  const [least, most] = planLimits[name]
  const isRight = /^\d+$/.test(typed.trim()) && isWithin(name, Number(typed))
  return isRight ? null : `Целое число от ${least} до ${most}`
}

/**
 * The plan of a filled form, null while something shown is wrong. What a single interval hides stays as
 * it was typed, or as in `opened` where that is wrong: it comes back with the second interval.
 */
export function readPlanInput(input: PlanInput, opened: PomodoroPlan): PomodoroPlan | null {
  const hidden = hasBreaks(input) ? [] : ['shortBreak', 'longBreak', 'longBreakAfter']
  const numbers = planNumbers.map((name) => {
    if (planNumberProblem(name, input[name]) === null) return [name, Number(input[name])] as const
    return [name, hidden.includes(name) ? opened[name] : null] as const
  })
  const plan = {
    ...Object.fromEntries(numbers),
    autoBreak: input.autoBreak,
    autoNext: input.autoNext,
  }
  return isPlan(plan) ? plan : null
}
