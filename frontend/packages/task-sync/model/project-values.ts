import { projectColors, projectNameProblem, type ProjectColor } from './project.ts'
import { validLine } from './text-line.ts'

// What the package alone does with the values of a project: reads and checks them and puts the
// projects in order. The clients get the rest of its rules from `project.ts`.

/** A stored colour; one only a later version knows reads as none. */
export function readProjectColor(value: unknown): ProjectColor | null {
  return projectColors.find((color) => color === value) ?? null
}

export function assertProjectColor(color: ProjectColor | null) {
  if (!projectColors.includes(color)) throw new Error('Неизвестный цвет.')
}

/** The name to keep; throws what to correct in an invalid one. */
export function validProjectName(text: string): string {
  return validLine(text, projectNameProblem(text))
}

type Created = { id: string; createdAt: string | null }

/** The order of projects and of labels everywhere: as they were created. */
export function compareCreated(a: Created, b: Created) {
  return (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id)
}
