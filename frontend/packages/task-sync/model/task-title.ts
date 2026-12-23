import { lineProblem, normalLine, validLine } from './text-line.ts'

// The rules of a task title, the same on every client and in Focus (spec #139, «Название»).
// Pure: no database, no platform. `@steady/task-sync/task-title` exports it for every client.

/** The title as it is kept: one line without spaces around it. */
export const normalTitle = normalLine

/** What to correct in an entered title before it can be kept; null for a valid one. */
export function titleProblem(text: string): string | null {
  return lineProblem(text, 500, 'Введите название задачи.')
}

/** The title to keep; throws what to correct in an invalid one. */
export function validTitle(text: string): string {
  return validLine(text, titleProblem(text))
}
