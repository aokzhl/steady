// Why a command of a space refuses to change a task, for the user. The clients that show the reason
// next to what was typed find it with `refusalOf`. Pure: no database, no platform.
// `@steady/task-sync/task-refusal` exports it for every client.

export const taskDeletedProblem = 'Задача удалена. Восстановите её, чтобы изменить.'
export const projectArchivedProblem = 'Проект в архиве. Восстановите его, чтобы изменить задачу.'
/** Until #163 a task has either subtasks or a repeat; a client tells it in place of the other one. */
export const seriesChildrenProblem = 'Подзадачи у повторяющейся задачи появятся позже.'
export const repeatedParentProblem = 'Задача с подзадачами пока не может повторяться.'
export const seriesScheduleProblem =
  'Задача повторяется: изменить время и повтор пока нельзя, перенести можно только этот день.'
export const seriesDayProblem = 'У дня повторяющейся задачи всегда есть дата.'
export const movedElsewhereProblem = 'День уже изменили после переноса.'

const refusals = [
  taskDeletedProblem,
  projectArchivedProblem,
  seriesChildrenProblem,
  repeatedParentProblem,
  seriesScheduleProblem,
  seriesDayProblem,
  movedElsewhereProblem,
]

/**
 * The refusal an error of a command tells, null for another failure, such as of the disk, which may
 * pass by itself. Electron puts its own words before the message of main.
 */
export function refusalOf(error: unknown): string | null {
  const message = error instanceof Error ? error.message : ''
  return refusals.find((refusal) => message.includes(refusal)) ?? null
}
