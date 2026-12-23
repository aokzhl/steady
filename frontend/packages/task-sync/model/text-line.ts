// The rules of a one-line text the user names a thing with, a task or a project. Pure.

/** The text as it is kept: one line without spaces around it. */
export function normalLine(text: string): string {
  return text.trim().replace(/\s*[\r\n]+\s*/g, ' ')
}

/** What to correct in an entered line before it can be kept; null for a valid one. */
export function lineProblem(text: string, longest: number, missing: string): string | null {
  const line = normalLine(text)
  if (line === '') return missing
  if (line.includes('\0')) return 'Удалите из названия недопустимый символ (NUL).'
  // As Focus and PostgreSQL count it: in code points, so an emoji is not two.
  const length = [...line].length
  if (length > longest) return `Сократите название до ${longest} символов. Сейчас ${length}.`
  return null
}

/** The line to keep; throws `problem` of an invalid one. */
export function validLine(text: string, problem: string | null): string {
  if (problem) throw new Error(problem)
  return normalLine(text)
}
