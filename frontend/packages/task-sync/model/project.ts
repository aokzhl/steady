import type { RefusalReason } from './task-schema.ts'
import { lineProblem, normalLine, validLine } from './text-line.ts'

// The rules of a project, the same on every client and in Focus (spec #140, «Проект»): its name,
// its colours, its place among the others and what the archive leaves of it. Pure: no database, no
// platform. `@steady/task-sync/project` exports it for every client.

/** The colours a project can have, in the order of the menu, with their names. */
const palette = {
  studio: 'Синий',
  personal: 'Зелёный',
  learning: 'Коричневый',
  violet: 'Фиолетовый',
  rose: 'Розовый',
  teal: 'Бирюзовый',
  amber: 'Жёлтый',
} as const

export type ProjectColor = keyof typeof palette

/** The colours in the order of the menu; «Без цвета», null, is last. */
export const projectColors: readonly (ProjectColor | null)[] = [
  ...(Object.keys(palette) as ProjectColor[]),
  null,
]

/** What a colour is called: «Синий», «Без цвета». A colour never tells anything alone. */
export function projectColorName(color: ProjectColor | null): string {
  return color === null ? 'Без цвета' : palette[color]
}

/** The design token of a colour; null for none, which shows a neutral ring. */
export function projectColorToken(color: ProjectColor | null) {
  return color === null ? null : (`project-${color}` as const)
}

/** A stored colour; one only a later version knows reads as none. */
export function readProjectColor(value: unknown): ProjectColor | null {
  return typeof value === 'string' && Object.hasOwn(palette, value) ? (value as ProjectColor) : null
}

export function assertProjectColor(color: ProjectColor | null) {
  if (!projectColors.includes(color)) throw new Error('Неизвестный цвет проекта.')
}

/** A project as this device shows it, also with the task that belongs to it. */
export type TaskProject = {
  id: string
  name: string
  color: ProjectColor | null
  /**
   * Whether it is in the archive: its tasks can only be read, and show in its own list,
   * «Выполненные» and «Удалённые» alone (Q6 (#136)).
   */
  archived: boolean
  /** The ISO 8601 moment of its creation, for its place among the others. */
  createdAt: string | null
}

/** A group of fields of a project that changes on its own (ADR-0012). */
export type ProjectField = 'name' | 'color' | 'archived'

/** How far this device's changes of a project got on their way to Focus, as `TaskDelivery`. */
export type ProjectDelivery =
  | { state: 'local' | 'confirmed' | 'pending' | 'signInRequired' }
  /** Focus finally refused a change, of `group` alone if it is set; else the creation. */
  | { state: 'rejected'; reason: RefusalReason; group?: ProjectField }
  /** Another device made another change of `group` first; the project keeps the local one. */
  | { state: 'conflict'; group: Exclude<ProjectField, 'archived'> }
  | { state: 'conflict'; group: 'archived'; archived: boolean }

/** A project of `TaskSpace.watchProjects`. */
export type ProjectListItem = TaskProject & {
  /** The number of its open tasks, for the sidebar. */
  open: number
  delivery: ProjectDelivery
  /** The revision a rename begins on, see `TaskSpace.renameProject`. */
  revisions: { name: number }
}

/**
 * Whether a task of a project has an active session of a time tool, which has to be finished before
 * the project goes to the archive. No client has sessions until #142, so by default none has.
 */
export type HasActiveSession = (project: string) => Promise<boolean>

/** Why a project with an active session does not go to the archive, for the user. */
export const activeSessionProblem = 'В проекте идёт сессия. Сначала закончите её.'

/** The name as it is kept: one line without spaces around it. */
export const normalProjectName = normalLine

/** What to correct in an entered name before it can be kept; null for a valid one. */
export function projectNameProblem(text: string): string | null {
  return lineProblem(text, 200, 'Введите название проекта.')
}

/** The name to keep; throws what to correct in an invalid one. */
export function validProjectName(text: string): string {
  return validLine(text, projectNameProblem(text))
}

/** The order of projects everywhere: as they were created. */
export function compareProjects(a: TaskProject, b: TaskProject) {
  return (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id)
}

/** How a project reads where an archived one shows too: «Обучение · в архиве». */
export function projectLabel({ name, archived }: Pick<TaskProject, 'name' | 'archived'>) {
  return archived ? name + ' · в архиве' : name
}

/**
 * Why a new task cannot go to the project `project` out of the `known` ones, as when it was
 * archived after the form chose it; null when it can. «Без проекта» always can.
 */
export function chosenProjectProblem(
  project: string | null,
  known: readonly Pick<TaskProject, 'id' | 'archived'>[],
): string | null {
  if (project === null) return null
  const chosen = known.find(({ id }) => id === project)
  if (!chosen) return 'Проект не найден. Выберите другой.'
  return chosen.archived ? 'Проект в архиве. Выберите другой.' : null
}

/**
 * What to tell next to a project whose change Focus finally did not accept; null otherwise. Unlike
 * a task, a project does not tell that a change waits to be sent.
 */
export function projectDeliveryNote(delivery: ProjectDelivery): string | null {
  if (delivery.state === 'rejected')
    return delivery.reason === 'invalid'
      ? 'Не отправлено: сервер не принял данные'
      : 'Не отправлено: сервер отклонил изменение'
  if (delivery.state !== 'conflict') return null
  if (delivery.group === 'archived')
    return delivery.archived
      ? 'Конфликт: на сервере проект в архиве'
      : 'Конфликт: на сервере проект не в архиве'
  return delivery.group === 'name'
    ? 'Конфликт: на сервере другое название'
    : 'Конфликт: на сервере другой цвет'
}
