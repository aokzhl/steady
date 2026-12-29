import { counted } from './counted.ts'
import { proposedEntityId } from './derived-id.ts'
import { labelGone, labelNamed, labelNameProblem, type TaskLabel } from './label.ts'
import { projectNameProblem, type ProjectColor, type TaskProject } from './project.ts'
import { normalLine } from './text-line.ts'

// The Proposals of the Assistant that change projects and labels (#339). A card shows what this device has of them,
// never what the model has called them, and is applied only over the same. Pure: no database, no platform.
// `@steady/task-sync/proposal` exports it for every client.

export const catalogActions = [
  ...(['create_project', 'rename_project', 'recolor_project'] as const),
  ...(['archive_project', 'restore_project'] as const),
  ...(['create_label', 'rename_label', 'delete_label'] as const),
] as const
export type CatalogAction = (typeof catalogActions)[number]

/** Whether an action makes something new, which Steady gives an id of the Proposal. */
export const isNewEntity = (action: CatalogAction) => action.startsWith('create_')
export const isOfLabel = (action: CatalogAction) => action.endsWith('_label')
/** Whether an action gives a name, which the person can correct in the card. */
export const givesName = (action: CatalogAction) => /^(create|rename)_/.test(action)
/** The same with a colour. */
export const givesColor = (action: CatalogAction) =>
  action === 'create_project' || action === 'recolor_project'

/** What the model asks to change. */
export type AskedCatalogChange = {
  action: CatalogAction
  /** The id of a project or of a label, or its name: the model knows an archived project by that alone. Null for a new one. */
  target: string | null
  /** The name to give. */
  name: string | null
  /** The colour to give; null is «Без цвета». */
  color: ProjectColor | null
}
export type AskedCatalog = { kind: 'catalog'; changes: readonly AskedCatalogChange[] }

/** One change in a card. */
export type CatalogEntry = {
  /** Its place among all the asked ones, which the id of something new comes from. */
  index: number
  action: CatalogAction
  /** The id of the project or of the label, also of a new one. */
  id: string
  /** The name it gets; the one it has where the action gives none. */
  name: string
  /** The colour a project gets; the one it has where the action gives none. Null is «Без цвета». */
  color: ProjectColor | null
  /** What is there now; null for something new, and when another device has applied it. */
  before: { name: string; color: ProjectColor | null; archived: boolean } | null
  /** The open tasks of a project as the sidebar counts them, or all the tasks with a label; null for none to tell of. */
  tasks: number | null
  /** «Отменить» has left the new project in the archive: applied again, it comes back from there. */
  isInArchive: boolean
  /** Why nothing can be done with it, for the user; it is not chosen then. */
  problem: string | null
  /** Whether that is because it is so already. */
  isDone: boolean
  /** The tasks this device has taken a deleted label from, by their ids, for «Отменить». */
  labelled?: readonly string[]
}
export type ProposedCatalog = {
  kind: 'catalog'
  entries: readonly CatalogEntry[]
  /** Another device has applied it: what was there before is not known here. */
  isElsewhere?: true
}

/** What the user applies: the places of the changes they left chosen, with what they have corrected. */
export type AcceptedCatalog = {
  kind: 'catalog'
  changes: readonly { index: number; name?: string; color?: ProjectColor | null }[]
}

/** What the model is told of one: the name is the one it has now, and the colour is only there where it is new. */
export type ChangedEntity = {
  action: CatalogAction
  id: string
  name: string
  color?: ProjectColor | null
}
export type CatalogChanged = { status: 'applied'; catalog: readonly ChangedEntity[] }

/** Why the card is not applied: a project or a label is not as it shows it. */
export const catalogStaleProblem = 'Проекты и метки уже изменились'
export const nothingInCatalogProblem = 'Выберите хотя бы одно изменение.'
/** Why «Отменить» does not put the old values over the ones they have got since. */
export const catalogChangedProblem = 'Это уже изменили. Отменить нельзя.'
export const projectUsedProblem =
  'В проекте уже есть задачи. Отменить нельзя, но его можно убрать в архив.'
export const labelUsedProblem = 'Метка уже стоит у задач. Отменить нельзя, но её можно удалить.'
/** For a name a label has already, under the field for another one. */
export const takenProblem = (taken: string) =>
  `Метка «${taken}» уже есть. Выберите другое название.`
export const labelBackProblem = (taken: string) =>
  `Метка «${taken}» уже есть, поэтому прежнее название не вернуть.`

const projectGone = 'Проекта больше нет.'
const already = {
  rename_project: 'Проект уже так называется.',
  recolor_project: 'Цвет уже такой.',
  archive_project: 'Проект уже в архиве.',
  restore_project: 'Проект уже не в архиве.',
  rename_label: 'Метка уже так называется.',
  create_project: 'Проект уже создан.',
  create_label: 'Метка уже создана.',
  delete_label: labelGone,
} as const

/** What a change asks of the project or the label `id`. */
export type NamedChange = Pick<CatalogEntry, 'index' | 'action' | 'id'> & {
  name: string | null
  color: ProjectColor | null
}

type Known = {
  /** Every project, the archived ones too. */
  projects: readonly Pick<TaskProject, 'id' | 'name' | 'color' | 'archived'>[]
  labels: readonly Pick<TaskLabel, 'id' | 'name' | 'color'>[]
}

/** A change as its card shows it over what there is now; one of something that is gone stays as it was `known`. */
export function readEntry(
  { index, action, id, name: given, color }: NamedChange,
  { projects, labels }: Known,
  tasks: number | null,
  known: CatalogEntry | null = null,
): CatalogEntry {
  const name = given === null ? null : normalLine(given)
  const place = { index, action, id, isInArchive: false, problem: null, isDone: false }
  const project = projects.find((each) => each.id === id)
  const label = labels.find((each) => each.id === id)
  if (isNewEntity(action)) {
    const isThere = isOfLabel(action) ? label !== undefined : project?.archived === false
    return {
      ...{ ...place, name: name ?? '', color, before: null, tasks: null },
      isInArchive: project?.archived === true,
      problem: isThere ? already[action] : null,
      isDone: isThere,
    }
  }
  const now = isOfLabel(action) ? label && { ...label, archived: false } : project
  if (!now) {
    const problem = isOfLabel(action) ? labelGone : projectGone
    return known
      ? { ...known, problem }
      : { ...place, name: name ?? '', color, before: null, tasks: null, problem }
  }
  const before = { name: now.name, color: now.color, archived: now.archived }
  const isSo =
    (action === 'rename_project' || action === 'rename_label'
      ? name === now.name
      : action === 'recolor_project' && color === now.color) ||
    (action === 'archive_project' && now.archived) ||
    (action === 'restore_project' && !now.archived)
  return {
    ...{ ...place, before, tasks },
    name: givesName(action) ? (name ?? '') : now.name,
    color: givesColor(action) ? color : now.color,
    problem: isSo ? already[action] : null,
    isDone: isSo,
  }
}

/** Whether a change is over what its card shows: the names, the archive, and the colour that changes. */
export function isEntryAsShown(shown: CatalogEntry, now: CatalogEntry) {
  const told = ({ before, isInArchive, problem }: CatalogEntry) =>
    JSON.stringify([
      ...[isInArchive, problem, before && [before.name, before.archived]],
      shown.action === 'recolor_project' ? before?.color : null,
    ])
  return shown.problem === null && told(shown) === told(now)
}

/**
 * For each change the label that has its name already, null for none. The changes are made in their order, so a name
 * may be free by then, or taken by one of the changes before; one that is not chosen changes nothing.
 */
export function takenNames(
  changes: readonly (Pick<CatalogEntry, 'action' | 'id' | 'name'> & { isChosen: boolean })[],
  known: readonly Pick<TaskLabel, 'id' | 'name'>[],
): (string | null)[] {
  let labels = known
  return changes.map(({ action, id, name, isChosen }) => {
    if (!isOfLabel(action)) return null
    const others = labels.filter((label) => label.id !== id)
    if (action === 'delete_label') {
      if (isChosen) labels = others
      return null
    }
    const taken = labelNamed(others, name)
    if (isChosen && !taken) labels = [...others, { id, name }]
    return taken?.name ?? null
  })
}

/** What is wrong in the name a change gives, for the model or the user; null for a valid one, also a taken one. */
export function nameProblem(action: CatalogAction, name: string): string | null {
  if (!givesName(action)) return null
  return isOfLabel(action) ? labelNameProblem(name, []) : projectNameProblem(name)
}

/** The change with what the user has corrected in the card. */
export function correctedEntry(
  entry: CatalogEntry,
  { name, color }: Pick<AcceptedCatalog['changes'][number], 'name' | 'color'>,
): CatalogEntry {
  return {
    ...entry,
    ...(name !== undefined && givesName(entry.action) && { name: normalLine(name) }),
    ...(color !== undefined && givesColor(entry.action) && { color }),
  }
}

/** What two changes of one Proposal cannot both be of: the same group of values, or a label that goes. */
export const groupsOf = (action: CatalogAction): readonly string[] =>
  ({
    ...{ create_project: [], create_label: [] },
    ...{ rename_project: ['name'], rename_label: ['name'], recolor_project: ['color'] },
    ...{ archive_project: ['archived'], restore_project: ['archived'] },
    delete_label: ['name', 'deleted'],
  })[action]

/** The id of the project or the label a Proposal makes in its place `index`. */
export const newEntityId = (proposal: string, action: CatalogAction, index: number) =>
  proposedEntityId(proposal, `${isOfLabel(action) ? 'label' : 'project'}/${index}`)

export const entityChanged = ({ action, id, name, color }: CatalogEntry): ChangedEntity => ({
  ...{ action, id, name },
  ...(givesColor(action) && { color }),
})

/** The changes of a card that were applied, as the user has corrected them. */
export const appliedEntries = (
  { entries }: ProposedCatalog,
  { catalog }: CatalogChanged,
): CatalogEntry[] =>
  catalog.flatMap(({ action, id, name, color }) => {
    const entry = entries.find((each) => each.action === action && each.id === id)
    return entry ? [{ ...entry, name, ...(color !== undefined && { color }) }] : []
  })

/** What another device has applied, as the service tells it. */
export const catalogElsewhere = ({ catalog }: CatalogChanged): ProposedCatalog => ({
  ...{ kind: 'catalog', isElsewhere: true },
  entries: catalog.map(({ color = null, ...entity }, index) => ({
    ...{
      ...entity,
      color,
      index,
      before: null,
      tasks: null,
      isInArchive: false,
      problem: null,
      isDone: false,
    },
  })),
})

const tasksOf = counted('задача', 'задачи', 'задач')
const fromTasks = counted('задачи', 'задач', 'задач')

/** What a card tells under a name: how many tasks it is of, and what becomes of them. Null for nothing. */
export function entryNote({ action, tasks, isInArchive }: CatalogEntry): string | null {
  if (action === 'create_project') return isInArchive ? 'Проект убран в архив' : null
  if (action === 'restore_project') return 'Задачи снова появятся в общих списках и календаре'
  // Another device has applied it.
  if (tasks === null) return null
  if (action === 'rename_project') return tasks > 0 ? tasksOf(tasks) : 'Открытых задач нет'
  if (action === 'rename_label') return tasks > 0 ? tasksOf(tasks) : 'Задач с ней нет'
  if (action === 'delete_label')
    return tasks > 0 ? `Снимется с ${fromTasks(tasks)}, сами задачи останутся` : 'Задач с ней нет'
  if (action !== 'archive_project') return null
  if (tasks === 0) return 'Открытых задач нет'
  const hides = tasks % 10 === 1 && tasks % 100 !== 11 ? 'скроется' : 'скроются'
  return `${tasksOf(tasks)} ${hides} из общих списков и календаря`
}
