import { isCalendarDay } from './calendar-day.ts'
import type { SeriesSource } from './derived-id.ts'
import { isPlan, planNumberProblem, type PlanNumber, type PomodoroPlan } from './pomodoro.ts'
import { mondayOf } from './recurrence.ts'
import { normalProfileName, profileNameProblem } from './profile.ts'
import {
  sessionActionLabels,
  sessionActions,
  type ActiveSession,
  type SessionOwner,
  type SessionTool,
} from './time-session.ts'

// The Proposals of the Assistant that change no tasks: the time tools and the settings (#340). Pure: no
// database, no platform. `@steady/task-sync/proposal` exports it for every client.

export const timerActions = ['start', 'pause', 'resume', 'stop'] as const
export type TimerAction = (typeof timerActions)[number]

/** What the model asks of the time tools. Only a start names the tool, a pomodoro by default, and the task. */
export type AskedTimer = {
  kind: 'timer'
  action: TimerAction
  tool: SessionTool | null
  /** The name of an occurrence for the model, see `readOccurrenceName`. */
  task: string | null
}

/** The same as the card shows it. The session is only of this device, so the card is bound to it by its id. */
export type ProposedTimer = {
  kind: 'timer'
  action: TimerAction
  tool: SessionTool
  /** The session it is for; null for a start, and for one of another device. */
  session: string | null
  task: string | null
  /** The title of the task, with the one of its parent, as `sessionTitle`; null without a task. */
  title: string | null
  /** The id of the project of the task. */
  project: string | null
  /** The occurrence to start with; null without a task and for any other action. */
  owner: SessionOwner | null
  /** What a pomodoro starts with; null for any other action. */
  plan: PomodoroPlan | null
}

/**
 * An occurrence as the model names it: the id of the task, with the day or the Monday of the week in a series,
 * «…@2026-12-28» and «…@week-2026-12-28». Null for a text that is none.
 */
export function readOccurrenceName(
  name: string,
): { task: string; source: SeriesSource | null } | null {
  const found = /^([0-9a-f-]{36})(?:@(week-)?(\d{4}-\d\d-\d\d))?$/.exec(name)
  if (!found) return null
  const [, task, week, on] = found
  if (on === undefined) return { task: task!, source: null }
  if (!isCalendarDay(on)) return null
  return {
    task: task!,
    source: week ? { period: 'week', on: mondayOf(on) } : { period: 'day', on },
  }
}

/** What the themes are called. */
export const themeNames = { light: 'Светлая', dark: 'Тёмная', system: 'Как в системе' } as const
export type Theme = keyof typeof themeNames
export const themes = Object.keys(themeNames) as Theme[]

/** The theme of the device, which is not in the file of an account. */
export type ThemePort = {
  read(): Theme
  /** Keeps it and shows it; rejects without a change. */
  choose(theme: Theme): Promise<void>
}

/** The parts of a plan under the names the model knows them by. */
const planParts = {
  work: 'work',
  short_break: 'shortBreak',
  long_break: 'longBreak',
  intervals: 'intervals',
  long_break_after: 'longBreakAfter',
  auto_break: 'autoBreak',
  auto_next: 'autoNext',
} as const satisfies Record<string, keyof PomodoroPlan>

/** A plan as the model has it, the lengths in minutes. */
export type PlanValues = {
  -readonly [Name in keyof typeof planParts]: PomodoroPlan[(typeof planParts)[Name]]
}

/** The settings a Proposal changes, as the model has them; the ones it leaves alone are not there. */
export type SettingsValues = Partial<PlanValues> & {
  /** Null is no name. */
  profile_name?: string | null
  theme?: Theme
}

/** What the model asks to set. */
export type AskedSettings = { kind: 'settings'; values: SettingsValues }

/** The same as the card shows it. */
export type ProposedSettings = AskedSettings & {
  /** The same settings as they are now, or were when it was applied; null on another device. */
  before: SettingsValues | null
}

const planNames = Object.keys(planParts) as (keyof typeof planParts)[]
const settingNames = ['profile_name', 'theme', ...planNames] as const
/** The ones `values` has, in the order of the card. */
const namesIn = (values: SettingsValues) =>
  settingNames.filter((name) => values[name] !== undefined)

export const planValues = (plan: PomodoroPlan): PlanValues =>
  Object.fromEntries(planNames.map((name) => [name, plan[planParts[name]]])) as PlanValues

/** `plan` with the parts of it that `values` has. */
export const withPlanValues = (plan: PomodoroPlan, values: Partial<PlanValues>): PomodoroPlan => ({
  ...plan,
  ...Object.fromEntries(
    planNames.flatMap((name) =>
      values[name] === undefined ? [] : [[planParts[name], values[name]]],
    ),
  ),
})

/** A whole plan of what another device has told; null for one that is not valid. */
export function readPlanValues(values: PlanValues): PomodoroPlan | null {
  const plan = Object.fromEntries(planNames.map((name) => [planParts[name], values[name]]))
  return isPlan(plan) ? plan : null
}

/** Whether `values` changes a part of the plan. */
export const changesPlan = (values: SettingsValues) =>
  namesIn(values).some((name) => name in planParts)

/** The same settings out of `all`. */
export const settingsOf = (all: Required<SettingsValues>, { values }: AskedSettings) =>
  Object.fromEntries(namesIn(values).map((name) => [name, all[name]])) as SettingsValues

export const sameSettings = (a: SettingsValues, b: SettingsValues) =>
  settingNames.every((name) => a[name] === b[name])

/** Valid settings as they will be kept. */
export const readSettings = ({ kind, values }: AskedSettings): AskedSettings => {
  const { profile_name: name } = values
  return {
    kind,
    values:
      typeof name === 'string' ? { ...values, profile_name: normalProfileName(name) } : values,
  }
}

/** What is wrong in the settings, for the model to correct; empty for valid ones. */
export function settingsProblems({ values }: AskedSettings): string[] {
  const names = namesIn(values)
  if (names.length === 0) return ['Назови хотя бы одну настройку.']
  return names.flatMap((name) => {
    const value = values[name]
    const problem =
      name === 'profile_name'
        ? profileNameProblem(values.profile_name ?? '')
        : typeof value === 'number'
          ? planNumberProblem(planParts[name as keyof typeof planParts] as PlanNumber, `${value}`)
          : null
    return problem === null ? [] : [`${name}: ${problem}`]
  })
}

/** Why there is nothing to propose, for the model. */
export const settingsAlreadyProblem = 'Настройки уже такие.'
/** Why the settings are not applied: the card shows others than there are now. */
export const settingsStaleProblem = 'Настройки уже изменились'
/** Why «Отменить» does not put them back over what the user has chosen since. */
export const settingsChangedProblem = 'Эти настройки уже изменили. Отменить нельзя.'
/** Why a start or a stop is not taken back. */
export const timerFinalProblem = 'Запуск и остановку отменить нельзя.'
/** For the model, when there is nothing to pause, go on with or stop. */
export const noSessionProblem = 'Сейчас ничего не запущено.'

type SessionNow = Pick<ActiveSession, 'id' | 'running' | 'pomodoro'>

/**
 * Why the action of a card does not go with the session as it is now, for the user; null when it does. The card
 * is out of date then. A start waits until there is no session, see `sessionBusyProblem`.
 */
export function timerProblem(
  { action, session }: Pick<ProposedTimer, 'action' | 'session'>,
  now: SessionNow | null,
): string | null {
  if (action === 'start') return null
  if (session === null || now?.id !== session) return 'Эта сессия уже закончилась'
  if (action === 'stop') return null
  if (now.pomodoro?.waiting)
    return `Сессия ждёт кнопку «${sessionActionLabels[sessionActions(now)[0]!]}»`
  if (action === 'pause') return now.running ? null : 'Сессия уже на паузе'
  return now.running ? 'Сессия уже идёт' : null
}

/** What takes an action back; null for a start and a stop, which nothing does. */
export function reverseOf(action: TimerAction): 'pause' | 'resume' | null {
  if (action === 'pause') return 'resume'
  return action === 'resume' ? 'pause' : null
}

/** Whether «Отменить» can take the action of an applied card back: only a pause and a resume, while they last. */
export function canUndoTimer({ action, session }: ProposedTimer, now: SessionNow | null): boolean {
  const back = reverseOf(action)
  return back !== null && timerProblem({ action: back, session }, now) === null
}

const minutes = (value: unknown) => `${value} мин`
const isOn = (value: unknown) => (value ? 'Включено' : 'Выключено')
/** What each setting is called in a card, and how it tells its value. */
const settingLabels: Record<(typeof settingNames)[number], [string, (value: unknown) => string]> = {
  profile_name: ['Имя профиля', (value) => (value === null ? 'Не указано' : `${value}`)],
  theme: ['Тема', (value) => themeNames[value as Theme]],
  work: ['Рабочий интервал', minutes],
  short_break: ['Короткий отдых', minutes],
  long_break: ['Длинный отдых', minutes],
  intervals: ['Интервалов', String],
  long_break_after: [
    'Длинный отдых после',
    (value) => `${value} ${value === 1 ? 'интервала' : 'интервалов'}`,
  ],
  auto_break: ['Автоначало отдыха', isOn],
  auto_next: ['Автоначало фокуса', isOn],
}

export type SettingsRow = { label: string; before: string | null; after: string }

/** «Было → стало» of the settings that change; `before` is null where it is not known or the same. */
export function settingsRows({ values, before }: ProposedSettings): SettingsRow[] {
  const rows = namesIn(values).map((name) => {
    const [label, tell] = settingLabels[name]
    const was = before?.[name]
    const isKnown = was !== undefined && was !== values[name]
    return { label, before: isKnown ? tell(was) : null, after: tell(values[name]) }
  })
  const changed = rows.filter((row) => row.before !== null)
  return changed.length > 0 ? changed : rows
}
