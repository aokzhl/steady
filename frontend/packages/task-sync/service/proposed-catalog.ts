import type { Transaction } from '@powersync/common'

import {
  appliedEntries,
  catalogChangedProblem,
  catalogElsewhere,
  catalogStaleProblem,
  correctedEntry,
  entityChanged,
  groupsOf,
  isEntryAsShown,
  isNewEntity,
  isOfLabel,
  labelBackProblem,
  labelUsedProblem,
  mostProposed,
  nameProblem,
  newEntityId,
  nothingInCatalogProblem,
  projectUsedProblem,
  readEntry,
  takenNames,
  takenProblem,
  undoElsewhereProblem,
  type AcceptedCatalog,
  type AskedCatalog,
  type AskedCatalogChange,
  type CatalogChanged,
  type CatalogEntry,
  type NamedChange,
  type ProposalResult,
  type ProposedCatalog,
} from '../model/proposal.ts'
import { labelNamed, nameKey, type DeletedLabel } from '../model/label.ts'
import type { ProjectColor, TaskProject } from '../model/project.ts'
import { dayAndMonth } from '../model/task-row.ts'
import type { AssignableCatalog } from './assistant-reads.ts'
import {
  forEach,
  isAppliedHere,
  openDeciding,
  Refused,
  wrong,
  type Checked,
  type Decisions,
  type StateOf,
  type WriteInTurn,
} from './decisions.ts'

/** What the commands of a space write about projects and labels, all in the transaction of one decision. */
export type CatalogWrites = {
  createProject(project: {
    id: string
    name: string
    color: ProjectColor | null
    at: Date
  }): Promise<unknown>
  nameProject(project: string, name: string): Promise<void>
  colorProject(project: string, color: ProjectColor | null): Promise<void>
  /** Refused while the session is of a task of it. */
  archiveProject(project: string): Promise<void>
  restoreProject(project: string): Promise<void>
  /** Makes a label, or brings back the deleted one with this id, which no task has. */
  createLabel(label: { id: string; name: string; at: Date }): Promise<unknown>
  nameLabel(label: string, name: string): Promise<void>
  deleteLabel(label: string): Promise<DeletedLabel>
  undoDeleteLabel(deleted: DeletedLabel): Promise<void>
}

export type CatalogPorts = {
  /** How many open tasks each project has, by its id, as the sidebar counts them. */
  openTasks(tx: Pick<Transaction, 'getAll'>): Promise<ReadonlyMap<string, number>>
  /** Whether any task is of the project, a deleted one too. */
  hasTasks(tx: Pick<Transaction, 'getAll'>, project: string): Promise<boolean>
}

type Ports = CatalogPorts & {
  now: () => Date
  today: () => string
  readChoices(tx: Pick<Transaction, 'getAll'>): Promise<AssignableCatalog>
  writeInTurn: WriteInTurn
}

/** The most projects an error tells the model of. */
const mostNamed = 50

/** How many tasks have the label, each with its subtasks as one; the deleted ones do not count. */
const labelledTasks = `SELECT COUNT(DISTINCT COALESCE(p.id, t.id)) AS tasks
  FROM task_labels l JOIN tasks t ON t.id = l.task_id LEFT JOIN tasks p ON p.id = t.parent_id
  WHERE l.label_id = ? AND t.deleted_at IS NULL AND p.deleted_at IS NULL`

/** The project or the label the model means, by its id or its name, or what is wrong in that. */
function targetOf(
  { action, target }: AskedCatalogChange,
  { projects, labels }: AssignableCatalog,
  today: string,
): { id: string } | { problem: string } {
  if (target === null) return { problem: 'id: назови проект или метку.' }
  if (isOfLabel(action)) {
    const label = labels.find(({ id }) => id === target) ?? labelNamed(labels, target)
    return label ? { id: label.id } : { problem: `id: метки ${target} нет.` }
  }
  const known = projects.find(({ id }) => id === target)
  if (known) return known
  const named = projects.filter(({ name }) => nameKey(name) === nameKey(target))
  // Names repeat: the archive has the one to bring back, and the sidebar any other one.
  const meant = named.filter(({ archived }) => archived === (action === 'restore_project'))
  const found = meant.length > 0 ? meant : named
  if (found.length === 1) return found[0]!
  const told = ({ id, name, createdAt }: TaskProject) =>
    `«${name}»${createdAt ? ` от ${dayAndMonth(createdAt.slice(0, 10), today)}` : ''}: ${id}`
  if (found.length > 1)
    return { problem: `id: таких проектов несколько. Назови id: ${found.map(told).join('; ')}.` }
  const archived = projects.filter((project) => project.archived).slice(0, mostNamed)
  const names = archived.map(({ name }) => `«${name}»`).join(', ')
  return {
    problem: `id: такого проекта нет. ${names ? `В архиве: ${names}.` : 'В архиве проектов нет.'}`,
  }
}

/** The Proposals that change projects and labels (#339). */
export function openProposedCatalog(
  decisions: Decisions,
  { openTasks, hasTasks, now, today, readChoices, writeInTurn }: Ports,
) {
  const { shownOf, keepShown } = decisions
  const { applying, undoing } = openDeciding(decisions, writeInTurn, catalogStaleProblem)

  /** The changes as they are over what there is now; `known` are the ones a card had, in the same order. */
  async function readEntries(
    tx: Transaction,
    changes: readonly NamedChange[],
    known: readonly CatalogEntry[] = [],
  ) {
    const catalog = await readChoices(tx)
    const open = changes.some(({ action }) => !isOfLabel(action)) ? await openTasks(tx) : null
    const entries: CatalogEntry[] = []
    for (const [index, change] of changes.entries()) {
      const tasks = isOfLabel(change.action)
        ? (await tx.getAll<{ tasks: number }>(labelledTasks, [change.id]))[0]!.tasks
        : (open!.get(change.id) ?? 0)
      entries.push(readEntry(change, catalog, tasks, known[index]))
    }
    return entries
  }

  async function check(
    tx: Transaction,
    proposal: string,
    { changes }: AskedCatalog,
  ): Promise<Checked> {
    if (changes.length > mostProposed) return wrong(`Не больше ${mostProposed} изменений за раз.`)
    const catalog = await readChoices(tx)
    const problems: string[] = []
    const named: NamedChange[] = []
    const taken = new Set<string>()
    for (const [index, change] of changes.entries()) {
      const { action, name, color } = change
      const at = (problem: string) => problems.push(`changes[${index}].${problem}`)
      const target = isNewEntity(action)
        ? { id: newEntityId(proposal, action, index) }
        : targetOf(change, catalog, today())
      const problem = nameProblem(action, name ?? '')
      if (problem !== null) at('name: ' + problem)
      if ('problem' in target) {
        at(target.problem)
        continue
      }
      const groups = groupsOf(action).map((group) => `${target.id}/${group}`)
      if (groups.some((group) => taken.has(group))) at('id: это уже меняет другая запись.')
      groups.forEach((group) => taken.add(group))
      named.push({ index, action, id: target.id, name, color })
    }
    if (problems.length > 0) return wrong(...problems)
    const entries = await readEntries(tx, named)
    const left = entries.filter(({ isDone }) => !isDone)
    return left.length === 0
      ? wrong(...entries.map(({ name, problem }) => `«${name}»: ${problem}`))
      : { shown: { kind: 'catalog', entries: left }, problems }
  }

  async function show(
    tx: Transaction,
    proposal: string,
    asked: AskedCatalog,
    result: ProposalResult | null,
  ): Promise<ProposedCatalog | null> {
    const kept = await shownOf(tx, proposal, 'catalog')
    if (result?.status === 'applied' && 'catalog' in result)
      return kept && (await isAppliedHere(decisions, tx, proposal))
        ? { ...kept, entries: appliedEntries(kept, result) }
        : catalogElsewhere(result)
    if (!kept) return (await check(tx, proposal, asked)).shown as ProposedCatalog | null
    if (result) return kept
    const entries = await readEntries(tx, kept.entries, kept.entries)
    const shown = { ...kept, entries }
    await keepShown(tx, proposal, shown)
    return shown
  }

  const titled = (entry: CatalogEntry) => ({ title: entry.before?.name ?? entry.name, entry })

  const apply = (proposal: string, { changes }: AcceptedCatalog) =>
    applying(proposal, 'catalog', async (tx, shown, writes) => {
      const known = shown.entries.filter(({ index }) =>
        changes.some((change) => change.index === index),
      )
      if (known.length === 0) throw new Refused({ problem: nothingInCatalogProblem })
      const read = await readEntries(tx, known, known)
      if (!known.every((entry, index) => isEntryAsShown(entry, read[index]!)))
        throw new Refused({ stale: catalogStaleProblem })
      const chosen = known.map((entry) =>
        correctedEntry(
          entry,
          changes.find(({ index }) => index === entry.index)!,
        ),
      )
      const { labels } = await readChoices(tx)
      const taken = takenNames(
        chosen.map((entry) => ({ ...entry, isChosen: true })),
        labels,
      ).find((name) => name !== null)
      if (taken != null) throw new Refused({ problem: takenProblem(taken) })
      const started = now().getTime()
      const deleted = new Map<number, readonly string[]>()
      const run = async (entry: CatalogEntry, place: number) => {
        const { action, id, name, color, index } = entry
        const problem = nameProblem(action, name)
        if (problem !== null) throw new Refused({ problem })
        // They stay in the order of the card.
        const at = new Date(started + place)
        if (action === 'create_project' && entry.isInArchive) {
          await writes.restoreProject(id)
          await writes.nameProject(id, name)
          await writes.colorProject(id, color)
        } else if (action === 'create_project') await writes.createProject({ id, name, color, at })
        else if (action === 'rename_project') await writes.nameProject(id, name)
        else if (action === 'recolor_project') await writes.colorProject(id, color)
        else if (action === 'archive_project') await writes.archiveProject(id)
        else if (action === 'restore_project') await writes.restoreProject(id)
        else if (action === 'create_label') await writes.createLabel({ id, name, at })
        else if (action === 'rename_label') await writes.nameLabel(id, name)
        else deleted.set(index, (await writes.deleteLabel(id)).tasks)
      }
      await forEach(chosen.map(titled), ({ entry }) => run(entry, chosen.indexOf(entry)))
      if (deleted.size > 0)
        await keepShown(tx, proposal, {
          ...shown,
          entries: shown.entries.map((entry) => {
            const labelled = deleted.get(entry.index)
            return labelled ? { ...entry, labelled } : entry
          }),
        })
      return { status: 'applied', catalog: chosen.map(entityChanged) }
    })

  const undo = (proposal: string, stateOf: StateOf) =>
    undoing<CatalogChanged>(proposal, stateOf, async (tx, result, writes) => {
      const kept = (await isAppliedHere(decisions, tx, proposal))
        ? await shownOf(tx, proposal, 'catalog')
        : null
      if (!kept) throw new Refused({ problem: undoElsewhereProblem })
      // The last one first: what it has changed may be of one before it.
      const applied = appliedEntries(kept, result).reverse()
      await forEach(applied.map(titled), ({ entry }) => takeBack(tx, entry, writes))
    })
  /** Puts back what is still as the change `entry` has left it. */
  async function takeBack(tx: Transaction, entry: CatalogEntry, writes: CatalogWrites) {
    const { action, id, name, color, before, labelled = [] } = entry
    const { projects, labels } = await readChoices(tx)
    const changed = () => new Refused({ problem: catalogChangedProblem })
    if (isOfLabel(action)) {
      const now = labels.find((label) => label.id === id)
      const old = before?.name ?? name
      const taken = labelNamed(
        labels.filter((label) => label.id !== id),
        old,
      )
      if (action === 'create_label') {
        // One the user has deleted since is as it was.
        if (!now) return
        if (now.name !== name) throw changed()
        const [link] = await tx.getAll('SELECT id FROM task_labels WHERE label_id = ? LIMIT 1', [
          id,
        ])
        if (link) throw new Refused({ problem: labelUsedProblem })
        await writes.deleteLabel(id)
        return
      }
      if (action === 'delete_label' && now) return
      if (action === 'rename_label' && now?.name !== name) throw changed()
      if (taken) throw new Refused({ problem: labelBackProblem(taken.name) })
      if (action === 'delete_label')
        await writes.undoDeleteLabel({ label: id, tasks: [...labelled] })
      else await writes.nameLabel(id, old)
      return
    }
    const now = projects.find((project) => project.id === id)
    if (!now) throw changed()
    if (action === 'create_project') {
      if (now.name !== name || now.color !== color) throw changed()
      if (await hasTasks(tx, id)) throw new Refused({ problem: projectUsedProblem })
      // A project is never deleted: the new one goes to the archive.
      if (!now.archived) await writes.archiveProject(id)
    } else if (action === 'rename_project') {
      if (now.name !== name) throw changed()
      await writes.nameProject(id, before!.name)
    } else if (action === 'recolor_project') {
      if (now.color !== color) throw changed()
      await writes.colorProject(id, before!.color)
    } else if (action === 'archive_project') {
      if (now.archived) await writes.restoreProject(id)
    } else if (!now.archived) await writes.archiveProject(id)
  }

  return { check, show, apply, undo }
}
