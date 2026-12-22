// The rules of a task title, the same on every client and in Focus (spec #139, «Название»).
// Pure: no database, no platform. `@steady/task-sync/task-title` exports it for every client.

const longest = 500

/** The length as Focus and PostgreSQL count it: in code points, so an emoji is not two. */
const lengthOf = (title: string) => [...title].length

/** The title as it is kept: one line without spaces around it. */
export function normalTitle(text: string): string {
  return text.trim().replace(/\s*[\r\n]+\s*/g, ' ')
}

/** What to correct in an entered title before it can be kept; null for a valid one. */
export function titleProblem(text: string): string | null {
  const title = normalTitle(text)
  if (title === '') return 'Введите название задачи.'
  if (title.includes('\0')) return 'Удалите из названия недопустимый символ (NUL).'
  const length = lengthOf(title)
  if (length > longest) return `Сократите название до ${longest} символов. Сейчас ${length}.`
  return null
}

/** The title to keep; throws what to correct in an invalid one. */
export function validTitle(text: string): string {
  const problem = titleProblem(text)
  if (problem) throw new Error(problem)
  return normalTitle(text)
}
