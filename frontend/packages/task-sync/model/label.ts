import { compareCreated } from './project-values.ts'
import type { ProjectColor } from './project.ts'
import type { RefusalReason } from './task-schema.ts'
import { lineProblem, normalLine } from './text-line.ts'

// The rules of a label, the same on every client and in Focus (spec #140, «Метка»): its name, which
// is unique whatever its case, how a row shows the labels of a task and what a picker offers. Pure:
// no database, no platform. `@steady/task-sync/label` exports it for every client.

/** A label as this device shows it, also with the task it is given to. */
export type TaskLabel = {
  id: string
  name: string
  /** A colour of the palette of projects; no client shows or sets it yet. */
  color: ProjectColor | null
  /** The ISO 8601 moment of its creation, for its place among the others. */
  createdAt: string | null
}

/** How far this device's changes of a label got on their way to Focus, as `ProjectDelivery`. */
export type LabelDelivery =
  | { state: 'local' | 'confirmed' | 'pending' | 'signInRequired' }
  /** Focus finally refused a change, of `group` alone if it is set; else the creation. */
  | { state: 'rejected'; reason: RefusalReason; group?: 'name' | 'color' }
  /** Another device made another change of `group` first; the label keeps the local one. */
  | { state: 'conflict'; group: 'name' | 'color' }

/** A label of `TaskSpace.watchLabels`. */
export type LabelListItem = TaskLabel & {
  delivery: LabelDelivery
  /** The revision a rename begins on, see `TaskSpace.renameLabel`. */
  revisions: { name: number }
}

/** What `TaskSpace.deleteLabel` took away, for `TaskSpace.undoDeleteLabel`. */
export type DeletedLabel = {
  /** The label, by its id. */
  label: string
  /** The tasks that had it, by their ids. */
  tasks: string[]
}

/** How a label is written: «#дизайн». */
export function labelTag({ name }: Pick<TaskLabel, 'name'>): string {
  return '#' + name
}

/**
 * The name as names are compared: neither its case, nor its spaces, nor the way «й» is composed tell
 * two labels apart. «Ё» and «е» do.
 */
const nameKey = (name: string) =>
  normalLine(name).normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('ru-RU')

/** The label of `labels` with the name `name` whatever its case; null without one. */
export function labelNamed<Label extends Pick<TaskLabel, 'name'>>(
  labels: readonly Label[],
  name: string,
): Label | null {
  return labels.find((label) => nameKey(label.name) === nameKey(name)) ?? null
}

/**
 * What to correct in an entered name before it can be kept; null for a valid one. Creating a label
 * under a name another one of `labels` has gives that one, so it is a problem of a rename alone:
 * `renamed` is its id, null for a new label.
 */
export function labelNameProblem(
  name: string,
  labels: readonly Pick<TaskLabel, 'id' | 'name'>[],
  renamed: string | null = null,
): string | null {
  const problem = lineProblem(name, 100, 'Введите название метки.')
  if (problem !== null || renamed === null) return problem
  if (!labels.some(({ id }) => id === renamed)) return labelGone
  const taken = labelNamed(
    labels.filter(({ id }) => id !== renamed),
    name,
  )
  return taken && `Метка «${taken.name}» уже есть.`
}

/** Why a label takes no changes any more. */
export const labelGone = 'Метка удалена.'

/**
 * Whether tasks can get a label, so that it is offered for them: not one Focus refused to create,
 * whose links it would refuse too.
 */
export function takesLinks({ delivery }: Pick<LabelListItem, 'delivery'>): boolean {
  return delivery.state !== 'rejected' || delivery.group !== undefined
}

/**
 * What a picker of labels offers for what the user typed in it: the labels with that text in their
 * names, all of them without a text, and the name to create one under, null when a label with it
 * is there already or it cannot be a name.
 */
export function labelChoices<Label extends TaskLabel>(
  labels: readonly Label[],
  typed: string,
): { matches: Label[]; create: string | null } {
  const key = nameKey(typed)
  const isNew = labelNameProblem(typed, labels) === null && labelNamed(labels, typed) === null
  return {
    matches: labels.filter(({ name }) => nameKey(name).includes(key)),
    create: isNew ? normalLine(typed) : null,
  }
}

/** Whether a label with the id `label` is among `labels`. */
export const hasLabel = (labels: readonly Pick<TaskLabel, 'id'>[], label: string) =>
  labels.some(({ id }) => id === label)

/**
 * The labels of a task once it has `label`, or no more has it, in the order of the sidebar: what a
 * client shows until the change is listed, see `TaskSpace.setTaskLabel`.
 */
export function withTaskLabel(
  labels: readonly TaskLabel[],
  label: TaskLabel,
  given: boolean,
): TaskLabel[] {
  const others = labels.filter(({ id }) => id !== label.id)
  return given ? [...others, label].sort(compareCreated) : others
}

/** The most labels a row shows; the others are «+N». */
const shownInRow = 2

/**
 * The labels a row shows, two at most, and how many more the task has. `label` names every one of
 * them for a screen reader: «Метки: дизайн, важное, чтение»; null without labels.
 */
export function rowLabels(labels: readonly TaskLabel[]): {
  shown: TaskLabel[]
  more: number
  label: string | null
} {
  const names = labels.map(({ name }) => name).join(', ')
  return {
    shown: labels.slice(0, shownInRow),
    more: Math.max(labels.length - shownInRow, 0),
    label: labels.length === 0 ? null : (labels.length === 1 ? 'Метка: ' : 'Метки: ') + names,
  }
}

/** What to tell next to a label whose change Focus finally did not accept, as for a project. */
export function labelDeliveryNote(delivery: LabelDelivery): string | null {
  if (delivery.state === 'rejected')
    return delivery.reason === 'invalid'
      ? 'Не отправлено: сервер не принял данные'
      : 'Не отправлено: сервер отклонил изменение'
  if (delivery.state !== 'conflict') return null
  return delivery.group === 'name'
    ? 'Конфликт: на сервере другое название'
    : 'Конфликт: на сервере другой цвет'
}
