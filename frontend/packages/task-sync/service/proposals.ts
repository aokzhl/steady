import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import { proposedTaskIds, type NewTaskIds } from '../model/derived-id.ts'
import { hasLabel, type TaskLabel } from '../model/label.ts'
import { takesTasks, type ProjectListItem, type TaskProject } from '../model/project.ts'
import {
  changeProblems,
  draftOf,
  proposalChangedProblem,
  proposalStatus,
  readChange,
  type AcceptedChange,
  type CreatedTask,
  type ProposalAnswer,
  type ProposalResult,
  type ProposalState,
  type ProposedChange,
} from '../model/proposal.ts'
import type { TaskDraft } from '../model/task-draft.ts'
import { sessionOwnerProblem } from '../model/time-session.ts'

/** The projects a task can go to and the labels it can get. */
export type AssignableCatalog = {
  projects: (TaskProject & Pick<ProjectListItem, 'delivery'>)[]
  labels: TaskLabel[]
}

/** The Proposals of the Assistant (ADR-0016), each by the id `proposalId` gives it. */
export type ProposalCommands = {
  /** What a new task can get now, which the Assistant is told of. */
  readAssignable(): Promise<AssignableCatalog>
  /** What is wrong in a change the model proposes, in words for it; empty for a valid one. */
  checkChange(change: ProposedChange): Promise<string[]>
  /**
   * What is known of a Proposal here. `heard` is the result the service of the Assistant has, null while it
   * waits for one: a decision made here that it has not heard of goes before it, and any other one after.
   */
  readProposal(proposal: string, heard: ProposalResult | null): Promise<ProposalState>
  /**
   * Applies a Proposal: everything the user left in it with the decision, in one transaction. One that is
   * decided already stays as it is, so a second press changes nothing. A task that is there already, for
   * another device has applied the same Proposal, is not made again.
   */
  applyProposal(proposal: string, change: AcceptedChange): Promise<ProposalAnswer>
  /** «Не надо», or `byMessage` the next message instead of a decision: nothing is changed. */
  declineProposal(proposal: string, options: { byMessage: boolean }): Promise<ProposalState>
  /**
   * «Отменить»: takes away what the Proposal has created for good, as `undoCreation`, and it waits for the user
   * again. Refused as a whole if they have worked with any of it since: that would be lost. One they have deleted
   * is no reason to refuse. `heard` is as in `readProposal`: another device may have applied it.
   */
  undoProposal(proposal: string, heard: ProposalResult | null): Promise<ProposalAnswer>
  /** Keeps that the service of the Assistant has heard of the decision `version`, unless there is a later one. */
  keepTold(proposal: string, version: number): Promise<void>
}

type ProposalPorts = {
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
    tx: Transaction,
    task: string,
  ): Promise<{ created: CreatedTask; isDeleted: boolean; isTouched: boolean } | null>
  /** Whether the session of a time tool is of one of the tasks. */
  isInSession(tx: Transaction, tasks: readonly string[]): Promise<boolean>
  /** Removes a task for good. */
  removeTask(tx: Transaction, task: string): Promise<void>
}

type StoredProposal = { result: string | null; version: number; told: number }

const sameTask = (a: CreatedTask, b: CreatedTask) => {
  const values = ({ id, title, day, time, project, labels, repeat, subtasks }: CreatedTask) => [
    ...[id, title, day, time, project, [...labels].sort()],
    repeat && [repeat.kind, repeat.kind === 'days' ? [...repeat.days] : []],
    subtasks.map((subtask) => [subtask.id, subtask.title]),
  ]
  return JSON.stringify(values(a)) === JSON.stringify(values(b))
}

/** The tasks to create; a label deleted since the card came is left out, as in `createTask`. */
const acceptedTasks = (change: AcceptedChange, { labels }: AssignableCatalog) =>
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
}: ProposalPorts): ProposalCommands {
  async function stored(tx: Pick<Transaction, 'getOptional'>, proposal: string) {
    const row = await tx.getOptional<StoredProposal>('SELECT * FROM proposals WHERE id = ?', [
      proposal,
    ])
    if (!row) return null
    const { result, version, told } = row
    const state: ProposalState = {
      ...{ version, isTold: told === version },
      result: result === null ? null : (JSON.parse(result) as ProposalResult),
    }
    return state
  }
  async function stateOf(
    tx: Pick<Transaction, 'getOptional'>,
    proposal: string,
    heard: ProposalResult | null,
  ): Promise<ProposalState> {
    const own = await stored(tx, proposal)
    if (own && (!own.isTold || heard === null)) return own
    return { result: heard, version: own?.version ?? 0, isTold: true }
  }
  async function decide(tx: Transaction, proposal: string, result: ProposalResult | null) {
    const version = ((await stored(tx, proposal))?.version ?? 0) + 1
    await tx.execute('DELETE FROM proposals WHERE id = ?', [proposal])
    await tx.execute('INSERT INTO proposals (id, result, version, told) VALUES (?, ?, ?, 0)', [
      ...[proposal, result && JSON.stringify(result), version],
    ])
    return { result, version, isTold: false } satisfies ProposalState
  }

  async function create(tx: Transaction, proposal: string, { tasks }: AcceptedChange) {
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

  return {
    async readAssignable() {
      await opened()
      const { projects, labels } = await read(readChoices)
      return { projects: projects.filter(takesTasks), labels }
    },
    async checkChange(change) {
      await opened()
      return changeProblems(change, await read(readChoices))
    },
    async readProposal(proposal, heard) {
      await opened()
      return read((tx) => stateOf(tx, proposal, heard))
    },
    async applyProposal(proposal, change) {
      await opened()
      return write(async (tx): Promise<ProposalAnswer> => {
        const own = await stored(tx, proposal)
        if (own?.result) return { state: own }
        const catalog = await readChoices(tx)
        const accepted = { ...change, tasks: acceptedTasks(change, catalog) }
        const [problem] = changeProblems(accepted, catalog)
        if (accepted.tasks.length === 0) return { problem: 'Выберите хотя бы одну задачу.' }
        if (problem) return { problem: problem.replace(/^\S+: /, '') }
        const tasks = await create(tx, proposal, accepted)
        return { state: await decide(tx, proposal, { status: 'applied', tasks }) }
      })
    },
    async declineProposal(proposal, { byMessage }) {
      await opened()
      return write(async (tx) => {
        const own = await stored(tx, proposal)
        if (own?.result) return own
        return decide(tx, proposal, { status: 'cancelled', closed_by_message: byMessage })
      })
    },
    async undoProposal(proposal, heard) {
      await opened()
      return write(async (tx): Promise<ProposalAnswer> => {
        const state = await stateOf(tx, proposal, heard)
        if (proposalStatus(state) !== 'applied' || state.result?.status !== 'applied')
          return { state }
        const ours = new Set(
          Array.from({ length: 50 }, (_, index) => proposedTaskIds(proposal, index).task),
        )
        const tasks = state.result.tasks.filter(({ id }) => ours.has(id))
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
