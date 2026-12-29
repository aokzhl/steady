import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import { proposedTaskIds, type NewTaskIds } from '../model/derived-id.ts'
import { hasLabel } from '../model/label.ts'
import {
  changeProblems,
  draftOf,
  isOfTools,
  mostProposed,
  proposalChangedProblem,
  readChange,
  type AcceptedChange,
  type AcceptedTasks,
  type AskedChange,
  type CreatedTask,
  type ProposalAnswer,
  type ProposalResult,
  type ProposalState,
  type ProposedChange,
  type ShownChanges,
} from '../model/proposal.ts'
import type { TaskDraft } from '../model/task-draft.ts'
import type { ThemePort } from '../model/proposed-tools.ts'
import { sessionOwnerProblem } from '../model/time-session.ts'
import type { AssignableCatalog } from './assistant-reads.ts'
import type { Checked, StateOf } from './decisions.ts'
import { openProposedCatalog, type CatalogPorts } from './proposed-catalog.ts'
import { openProposedEdits, type EditPorts } from './proposed-edits.ts'
import { openProposedRepeat } from './proposed-repeat.ts'
import { openProposedTools, type ToolPorts } from './proposed-tools.ts'
import { openThemeChange } from './theme-change.ts'

/** The Proposals of the Assistant (ADR-0016), each by the id `proposalId` gives it. */
export type ProposalCommands = {
  /**
   * What is wrong in the change of a Proposal, in words for the model; empty for a valid one. One found valid stays
   * so: what happens to its project while the card waits is for the user to correct, not for the model. A pause, a
   * resume and a stop are for the session of this moment from then on, also after a restart. Of changes of tasks
   * what is so already is left out.
   */
  checkChange(proposal: string, change: AskedChange): Promise<string[]>
  /**
   * The change as its card shows it, `state` being what `readProposal` has told. Settings and tasks that wait are
   * read anew each time: what the card shows then is what `applyProposal` goes by. Null for a time tool of another device
   * that nothing was done with.
   */
  showChange(
    proposal: string,
    change: AskedChange,
    state: ProposalState,
  ): Promise<ProposedChange | null>
  /**
   * What is known of a Proposal here. `heard` is the result the service of the Assistant has, null while it
   * waits for one: a decision made here that it has not heard of goes before it, and any other one after. One that
   * another device has applied is applied here too as soon as its tasks have come.
   */
  readProposal(proposal: string, heard: ProposalResult | null): Promise<ProposalState>
  /**
   * Applies a Proposal: everything the user left in it with the decision, in one transaction. One that is
   * decided already stays as it is, so a second press changes nothing. A task that is there already, for
   * another device has applied the same Proposal, is not made again. A session is only of this device, so it gets
   * a new id. Settings and tasks that are not as the card shows them are `stale`. What has not come to this device
   * yet Focus finds, as for any change (ADR-0012).
   */
  applyProposal(proposal: string, change: AcceptedChange): Promise<ProposalAnswer>
  /** «Не надо», or `byMessage` the next message instead of a decision: nothing is changed. */
  declineProposal(proposal: string, options: { byMessage: boolean }): Promise<ProposalState>
  /**
   * «Отменить»: takes away what the Proposal has created for good, as `undoCreation`, and it waits for the user
   * again. Refused as a whole if they have worked with any of it since: that would be lost. One they have deleted
   * is no reason to refuse. `heard` is as in `readProposal`: another device may have applied it. A pause and a
   * resume are taken back while the session is as they left it, a start and a stop never, and the settings on the
   * device that has changed them. The old values of tasks come back there too, unless a task has got others since;
   * deleted ones come back on any device.
   */
  undoProposal(proposal: string, heard: ProposalResult | null): Promise<ProposalAnswer>
  /** Keeps that the service of the Assistant has heard of the decision `version`, unless there is a later one. */
  keepTold(proposal: string, version: number): Promise<void>
}

type Reading = Pick<Transaction, 'getAll' | 'getOptional'>

type ProposalPorts = Omit<ToolPorts, 'theme'> & {
  edits: EditPorts
  catalog: CatalogPorts
  theme: ThemePort | null
  /** Refuses the commands of a closed space, and waits until it is open. */
  opened(): Promise<void>
  read: Pick<CommonPowerSyncDatabase, 'readTransaction'>['readTransaction']
  write<T>(command: (tx: Transaction) => Promise<T>): Promise<T>
  now: () => Date
  today: () => string
  /** Every project, the archived ones too, and the labels a task can get. */
  readChoices(tx: Pick<Transaction, 'getAll'>): Promise<AssignableCatalog>
  addTask(
    tx: Transaction,
    draft: Omit<TaskDraft, 'newChild'>,
    made: { ids: NewTaskIds; at: Date },
  ): Promise<unknown>
  /** A task as the space has it, and whether the user has worked with it; null without one. */
  readCreated(
    tx: Reading,
    task: string,
  ): Promise<{ created: CreatedTask; isDeleted: boolean; isTouched: boolean } | null>
  /** Whether the session of a time tool is of one of the tasks. */
  isInSession(tx: Transaction, tasks: readonly string[]): Promise<boolean>
  /** Removes a task for good. */
  removeTask(tx: Transaction, task: string): Promise<void>
}

/** The ids of all the tasks a Proposal can create. */
const proposedRows = (proposal: string) =>
  Array.from({ length: mostProposed }, (_, index) => proposedTaskIds(proposal, index).task)

type StoredProposal = {
  result: string | null
  version: number
  told: number
  shown: string | null
}

const sameTask = (a: CreatedTask, b: CreatedTask) => {
  const values = ({ id, title, day, time, project, labels, repeat, subtasks }: CreatedTask) => [
    ...[id, title, day, time, project, [...labels].sort()],
    repeat && [repeat.kind, repeat.kind === 'days' ? [...repeat.days] : []],
    subtasks.map((subtask) => [subtask.id, subtask.title]),
  ]
  return JSON.stringify(values(a)) === JSON.stringify(values(b))
}

/** The tasks to create; a label deleted since the card came is left out, as in `createTask`. */
const acceptedTasks = (change: AcceptedTasks, { labels }: AssignableCatalog) =>
  readChange(change).tasks.map((task, at) => ({
    ...{ ...task, index: change.tasks[at]!.index },
    labels: task.labels.filter((label) => hasLabel(labels, label)),
  }))

/** The decisions about the Proposals of the Assistant and the changes that go with them. */
export function openProposals({
  opened,
  read,
  write,
  now,
  today,
  readChoices,
  addTask,
  readCreated,
  isInSession,
  removeTask,
  theme: themePort,
  edits: editPorts,
  catalog: catalogPorts,
  ...toolPorts
}: ProposalPorts): ProposalCommands & { recover: () => Promise<void> } {
  const theme = openThemeChange(themePort, write)
  const rowOf = (tx: Pick<Transaction, 'getOptional'>, proposal: string) =>
    tx.getOptional<StoredProposal>('SELECT * FROM proposals WHERE id = ?', [proposal])
  async function stored(tx: Pick<Transaction, 'getOptional'>, proposal: string) {
    const row = await rowOf(tx, proposal)
    if (!row) return null
    const { result, version, told } = row
    const state: ProposalState = {
      ...{ version, isTold: told === version },
      result: result === null ? null : (JSON.parse(result) as ProposalResult),
    }
    return state
  }
  /** What a Proposal has created that is there, whoever has applied it; null without any. */
  async function createdOf(tx: Reading, proposal: string): Promise<ProposalResult | null> {
    const ids = proposedRows(proposal)
    const there = await tx.getAll<{ id: string; parent_id: string | null }>(
      'SELECT id, parent_id FROM tasks WHERE id IN (SELECT value FROM json_each(?))',
      [JSON.stringify(ids)],
    )
    const known = new Set(there.map(({ id }) => id))
    if (there.some(({ parent_id: parent }) => parent !== null))
      return edits.addedOf(
        tx,
        ids.filter((id) => known.has(id)),
      )
    const tasks: CreatedTask[] = []
    for (const id of ids) {
      const task = known.has(id) ? await readCreated(tx, id) : null
      if (task) tasks.push(task.created)
    }
    return tasks.length > 0 ? { status: 'applied', tasks } : null
  }
  async function stateOf(
    tx: Reading,
    proposal: string,
    heard: ProposalResult | null,
  ): Promise<ProposalState> {
    const own = await stored(tx, proposal)
    if (heard === null && !own?.version) {
      const result = await createdOf(tx, proposal)
      if (result) return { result, version: 0, isTold: false }
    }
    if (own && (!own.isTold || heard === null)) return own
    return { result: heard, version: own?.version ?? 0, isTold: true }
  }
  async function decide(tx: Transaction, proposal: string, result: ProposalResult | null) {
    const version = ((await stored(tx, proposal))?.version ?? 0) + 1
    const kept = result && JSON.stringify(result)
    if (version === 1) await keepRow(tx, proposal, null)
    await tx.execute('UPDATE proposals SET result = ?, version = ? WHERE id = ?', [
      ...[kept, version, proposal],
    ])
    return { result, version, isTold: false } satisfies ProposalState
  }

  /** Makes the row of a Proposal, if it has none, with what its card shows. */
  async function keepRow(tx: Transaction, proposal: string, shown: ProposedChange | null) {
    if (await stored(tx, proposal)) return
    await tx.execute('INSERT INTO proposals (id, version, told, shown) VALUES (?, 0, 0, ?)', [
      ...[proposal, shown && JSON.stringify(shown)],
    ])
  }
  async function keepShown(tx: Transaction, proposal: string, shown: ProposedChange) {
    await tx.execute('UPDATE proposals SET shown = ? WHERE id = ?', [
      ...[JSON.stringify(shown), proposal],
    ])
  }
  /** What the card of any change but new tasks shows here; null without it. */
  async function shownOf<Kind extends keyof ShownChanges>(
    tx: Pick<Transaction, 'getOptional'>,
    proposal: string,
    kind: Kind,
  ) {
    const shown = JSON.parse((await rowOf(tx, proposal))?.shown ?? 'null') as ProposedChange | null
    return shown?.kind === kind ? (shown as ShownChanges[Kind]) : null
  }

  async function create(tx: Transaction, proposal: string, { tasks }: AcceptedTasks) {
    const created: CreatedTask[] = []
    let at = now().getTime()
    for (const { index, ...task } of tasks) {
      const ids = proposedTaskIds(proposal, index)
      if (!(await readCreated(tx, ids.task)))
        await addTask(tx, draftOf(task, today()), { ids, at: new Date(at) })
      // The tasks and their subtasks stay in the order of the card.
      at += task.subtasks.length + 1
      created.push((await readCreated(tx, ids.task))!.created)
    }
    return created
  }

  const decisions = { read, stored, shownOf, decide, keepRow, keepShown }
  const tools = openProposedTools(decisions, { ...toolPorts, theme })
  const edits = openProposedEdits(decisions, { ...editPorts, now, readChoices, removeTask })
  const catalog = openProposedCatalog(decisions, {
    ...{ ...catalogPorts, now, today, readChoices, writeInTurn: editPorts.writeInTurn },
  })
  const repeats = openProposedRepeat(decisions, { ...editPorts, today })

  /** What is wrong in what the model asks, or what the card shows from now on. */
  async function check(tx: Transaction, proposal: string, change: AskedChange): Promise<Checked> {
    if (change.kind === 'create')
      return { shown: null, problems: changeProblems(change, await readChoices(tx)) }
    if (isOfTools(change)) return tools.check(tx, change)
    if (change.kind === 'catalog') return catalog.check(tx, proposal, change)
    return change.kind === 'repeat' ? repeats.check(tx, change) : edits.check(tx, change)
  }

  return {
    /** Ends what a crash has left half done; the space does it as it opens. */
    recover: () => theme.recover((sql) => read((tx) => tx.getAll(sql))),
    async checkChange(proposal, change) {
      await opened()
      return write(async (tx) => {
        if (await stored(tx, proposal)) return []
        const checked = await check(tx, proposal, change)
        if (checked.problems.length === 0) await keepRow(tx, proposal, checked.shown)
        return checked.problems
      })
    },
    async showChange(proposal, change, { result }) {
      if (change.kind === 'create') return readChange(change)
      await opened()
      return write(async (tx) => {
        if (isOfTools(change)) return tools.show(tx, proposal, change, result)
        if (change.kind === 'catalog') return catalog.show(tx, proposal, change, result)
        return change.kind === 'repeat'
          ? repeats.show(tx, proposal, change, result)
          : edits.show(tx, proposal, change, result)
      })
    },
    async readProposal(proposal, heard) {
      await opened()
      return read((tx) => stateOf(tx, proposal, heard))
    },
    async applyProposal(proposal, change) {
      await opened()
      if (isOfTools(change)) return tools.apply[change.kind](proposal)
      if (change.kind === 'catalog') return catalog.apply(proposal, change)
      if (change.kind === 'repeat') return repeats.apply(proposal)
      if (change.kind !== 'create') return edits.apply(proposal, change)
      return write(async (tx): Promise<ProposalAnswer> => {
        const own = await stored(tx, proposal)
        if (own?.result) return { state: own }
        const choices = await readChoices(tx)
        const accepted = { ...change, tasks: acceptedTasks(change, choices) }
        const [problem] = changeProblems(accepted, choices)
        if (accepted.tasks.length === 0) return { problem: 'Выберите хотя бы одну задачу.' }
        if (problem) return { problem: problem.replace(/^\S+: /, '') }
        const tasks = await create(tx, proposal, accepted)
        return { state: await decide(tx, proposal, { status: 'applied', tasks }) }
      })
    },
    async declineProposal(proposal, { byMessage }) {
      await opened()
      return write(async (tx) => {
        const state = await stateOf(tx, proposal, null)
        if (state.result) return state
        return decide(tx, proposal, { status: 'cancelled', closed_by_message: byMessage })
      })
    },
    async undoProposal(proposal, heard) {
      await opened()
      const { result } = await read((tx) => stateOf(tx, proposal, heard))
      if (result?.status === 'applied') {
        if ('timer' in result) return tools.undo.timer(proposal)
        if ('settings' in result) return tools.undo.settings(proposal)
        const stateNow: StateOf = (tx) => stateOf(tx, proposal, heard)
        if ('catalog' in result) return catalog.undo(proposal, stateNow)
        if ('repeated' in result) return repeats.undo(proposal, stateNow)
        for (const kind of ['changed', 'deleted', 'added'] as const)
          if (kind in result) return edits.undo[kind](proposal, stateNow)
      }
      return write(async (tx): Promise<ProposalAnswer> => {
        const state = await stateOf(tx, proposal, heard)
        if (state.result?.status !== 'applied' || !('tasks' in state.result)) return { state }
        const ours = proposedRows(proposal)
        const tasks = state.result.tasks.filter(({ id }) => ours.includes(id))
        const rows = tasks.flatMap(({ id, subtasks }) => [id, ...subtasks.map((each) => each.id)])
        if (await isInSession(tx, rows)) return { problem: sessionOwnerProblem }
        for (const task of tasks) {
          const known = await readCreated(tx, task.id)
          if (!known || known.isDeleted) continue
          if (known.isTouched || !sameTask(known.created, task))
            return { problem: proposalChangedProblem }
        }
        for (const { id } of tasks) await removeTask(tx, id)
        return { state: await decide(tx, proposal, null) }
      })
    },
    async keepTold(proposal, version) {
      await opened()
      await write((tx) =>
        tx.execute('UPDATE proposals SET told = version WHERE id = ? AND version = ?', [
          proposal,
          version,
        ]),
      )
    },
  }
}
