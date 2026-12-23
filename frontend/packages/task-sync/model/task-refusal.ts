// Why a command of a space refuses to change a task, for the user. The clients that show the reason
// next to what was typed find it with `refusalOf`. Pure: no database, no platform.
// `@steady/task-sync/task-refusal` exports it for every client.

import { sessionBusyProblem, sessionOwnerProblem } from './time-session.ts'

export const taskDeletedProblem = 'Задача удалена. Восстановите её, чтобы изменить.'
export const projectArchivedProblem = 'Проект в архиве. Восстановите его, чтобы изменить задачу.'
/** Until #163 a task has either subtasks or a repeat; a client tells it in place of the other one. */
export const seriesChildrenProblem = 'Подзадачи у повторяющейся задачи появятся позже.'
export const repeatedParentProblem = 'Задача с подзадачами пока не может повторяться.'
/** For a command that sets the time alone; «Расписание» changes the series from the occurrence on. */
export const seriesScheduleProblem = 'Время повторяющейся задачи меняется в «Расписании».'
export const unknownRepeatProblem =
  'Этот повтор задан в новой версии Steady. Обновите приложение, чтобы изменить время.'
export const endedSeriesProblem =
  'Серия закончилась раньше этого дня. Чтобы изменить время, выберите повтор.'
export const seriesDayProblem = 'У дня повторяющейся задачи всегда есть дата.'
export const weekDayProblem = 'Недельное дело можно перенести только на день его недели (пн–вс)'
export const skipProblem = 'Пропустить можно только неделю дела «Раз в неделю».'
/** For a move of what the user no longer sees as it is. */
export const movedMeanwhileProblem = 'Задачу изменили. Перенесите её ещё раз.'
export const movedElsewhereProblem = 'День уже изменили после переноса.'

const refusals = [
  taskDeletedProblem,
  projectArchivedProblem,
  seriesChildrenProblem,
  repeatedParentProblem,
  seriesScheduleProblem,
  unknownRepeatProblem,
  endedSeriesProblem,
  seriesDayProblem,
  weekDayProblem,
  skipProblem,
  movedMeanwhileProblem,
  movedElsewhereProblem,
  sessionBusyProblem,
  sessionOwnerProblem,
]

/**
 * The refusal an error of a command tells, null for another failure, such as of the disk, which may
 * pass by itself. Electron puts its own words before the message of main.
 */
export function refusalOf(error: unknown): string | null {
  const message = error instanceof Error ? error.message : ''
  return refusals.find((refusal) => message.includes(refusal)) ?? null
}
