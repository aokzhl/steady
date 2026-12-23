import type { Transaction } from '@powersync/common'

import { defaultPlan, type PomodoroPlan } from '../model/pomodoro.ts'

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

/** Keeps the count of full pomodoros and nothing else. */
export async function storeCycle(tx: Transaction, cycle: number) {
  const kept = await tx.getOptional('SELECT id FROM pomodoro_settings WHERE id = ?', [settingsRow])
  await tx.execute(
    kept
      ? 'UPDATE pomodoro_settings SET cycle = ? WHERE id = ?'
      : 'INSERT INTO pomodoro_settings (cycle, id) VALUES (?, ?)',
    [cycle, settingsRow],
  )
}
