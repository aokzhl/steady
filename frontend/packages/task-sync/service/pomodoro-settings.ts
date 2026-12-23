import type { Transaction } from '@powersync/common'

import { defaultPlan, isPlan, type PomodoroPlan } from '../model/pomodoro.ts'

/** The settings of a space for its next pomodoros, on this device only. */
export type PomodoroSettings = {
  plan: PomodoroPlan
  /** The full pomodoros towards the long break, over all sessions; see `cycleResetLabel`. */
  cycle: number
}

/** The only row of `pomodoro_settings`; a column without a value has the one of `defaultPlan`. */
const settingsRow = 'settings'

type SettingsRow = Record<
  | 'work'
  | 'short_break'
  | 'long_break'
  | 'intervals'
  | 'long_break_after'
  | 'auto_break'
  | 'auto_next'
  | 'cycle',
  number | null
>

export const pomodoroSettingsQuery = 'SELECT * FROM pomodoro_settings'

export async function readPomodoroSettings(
  tx: Pick<Transaction, 'getOptional'>,
): Promise<PomodoroSettings> {
  const row = await tx.getOptional<SettingsRow>(pomodoroSettingsQuery + ' WHERE id = ?', [
    settingsRow,
  ])
  const flag = (value: number | null | undefined, first: boolean) =>
    value === null || value === undefined ? first : value === 1
  return {
    plan: {
      work: row?.work ?? defaultPlan.work,
      shortBreak: row?.short_break ?? defaultPlan.shortBreak,
      longBreak: row?.long_break ?? defaultPlan.longBreak,
      intervals: row?.intervals ?? defaultPlan.intervals,
      longBreakAfter: row?.long_break_after ?? defaultPlan.longBreakAfter,
      autoBreak: flag(row?.auto_break, defaultPlan.autoBreak),
      autoNext: flag(row?.auto_next, defaultPlan.autoNext),
    },
    cycle: row?.cycle ?? 0,
  }
}

/** Writes the named columns and leaves the others. */
async function store(tx: Transaction, values: Partial<SettingsRow>) {
  const kept = await tx.getOptional('SELECT id FROM pomodoro_settings WHERE id = ?', [settingsRow])
  const names = Object.keys(values)
  await tx.execute(
    kept
      ? `UPDATE pomodoro_settings SET ${names.map((name) => name + ' = ?').join(', ')} WHERE id = ?`
      : `INSERT INTO pomodoro_settings (${names.join(', ')}, id) VALUES (${names.map(() => '?').join(', ')}, ?)`,
    [...Object.values(values), settingsRow],
  )
}

const planColumns = [
  'work',
  'short_break',
  'long_break',
  'intervals',
  'long_break_after',
  'auto_break',
  'auto_next',
] as const

/** The plan the user chose for the space; null while it goes by the defaults, whatever the count is. */
export async function ownPomodoroPlan(
  tx: Pick<Transaction, 'getOptional'>,
): Promise<PomodoroPlan | null> {
  const row = await tx.getOptional<SettingsRow>(pomodoroSettingsQuery + ' WHERE id = ?', [
    settingsRow,
  ])
  const isChosen = planColumns.some((name) => (row?.[name] ?? null) !== null)
  return isChosen ? (await readPomodoroSettings(tx)).plan : null
}

/** Goes by the defaults again; the count goes on. */
export const resetGeneralPlan = (tx: Transaction) =>
  store(tx, Object.fromEntries(planColumns.map((name) => [name, null])))

/** Keeps the count of full pomodoros and nothing else. */
export const storeCycle = (tx: Transaction, cycle: number) => store(tx, { cycle })

/** Keeps the plan of the next pomodoros; the count goes on. */
export const storeGeneralPlan = (tx: Transaction, plan: PomodoroPlan) =>
  store(tx, {
    work: plan.work,
    short_break: plan.shortBreak,
    long_break: plan.longBreak,
    intervals: plan.intervals,
    long_break_after: plan.longBreakAfter,
    auto_break: plan.autoBreak ? 1 : 0,
    auto_next: plan.autoNext ? 1 : 0,
  })

/** A client checks what the user typed itself, see `readPlanInput`. */
export function assertPlan(plan: PomodoroPlan) {
  if (!isPlan(plan)) throw new Error('Параметры помодоро вне допустимых пределов.')
}
