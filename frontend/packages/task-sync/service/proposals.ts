import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import { proposedTaskIds, type NewTaskIds } from '../model/derived-id.ts'
import { hasLabel, type TaskLabel } from '../model/label.ts'
import { takesTasks, type ProjectListItem, type TaskProject } from '../model/project.ts'
import {
  changeProblems,
  draftOf,
  mostProposed,
  proposalChangedProblem,
  readChange,
  type AcceptedChange,
  type AcceptedTasks,
  type AppliedTimer,
  type AskedChange,
  type CreatedTask,
  type ProposalAnswer,
  type ProposalResult,
  type ProposalState,
  type ProposedChange,
} from '../model/proposal.ts'
import type { PomodoroPlan } from '../model/pomodoro.ts'
import type { TaskDraft } from '../model/task-draft.ts'
import {
  noSessionProblem,
  planValues,
  readPlanValues,
  readSettings,
  sameSettings,
  settingsAlreadyProblem,
  settingsChangedProblem,
  settingsOf,
  settingsProblems,
  settingsStaleProblem,
  timerFinalProblem,
  timerProblem,
  type AskedSettings,
  type AskedTimer,
  type ProposedTimer,
  type SettingsValues,
  type ThemePort,
} from '../model/proposed-tools.ts'
import { refusalOf } from '../model/task-refusal.ts'
import {
  sessionOwnerProblem,
  sessionTitle,
  type ActiveSession,
  type SessionAction,
} from '../model/time-session.ts'
import { openThemeChange } from './theme-change.ts'
import type { SessionStart } from './time-tools.ts'

/** The projects a task can go to and the labels it can get. */
export type AssignableCatalog = {
  projects: (TaskProject & Pick<ProjectListItem, 'delivery'>)[]
  labels: TaskLabel[]
}

/** What the Assistant reads of the tasks. */
export type AssistantReads = {
  /** What a new task can get now, which each request tells the model. */
  readAssignable(): Promise<AssignableCatalog>
}

/** The Proposals of the Assistant (ADR-0016), each by the id `proposalId` gives it. */
export type ProposalCommands = {
  /**
   * What is wrong in the change of a Proposal, in words for the model; empty for a valid one. One found valid stays
   * so: what happens to its project while the card waits is for the user to correct, not for the model. A pause, a
   * resume and a stop are for the session of this moment from then on, also after a restart.
   */
  checkChange(proposal: string, change: AskedChange): Promise<string[]>
  /**
   * The change as its card shows it, `state` being what `readProposal` has told. Settings that wait are read anew
   * each time: what the card shows then is what `applyProposal` goes by. Null for a time tool of another device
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
   * a new id. Settings that are not as the card shows them are `stale`.
   */
  applyProposal(proposal: string, change: AcceptedChange): Promise<ProposalAnswer>
  /** «Не надо», or `byMessage` the next message instead of a decision: nothing is changed. */
  declineProposal(proposal: string, options: { byMessage: boolean }): Promise<ProposalState>
  /**
   * «Отменить»: takes away what the Proposal has created for good, as `undoCreation`, and it waits for the user
   * again. Refused as a whole if they have worked with any of it since: that would be lost. One they have deleted
   * is no reason to refuse. `heard` is as in `readProposal`: another device may have applied it. A pause and a
   * resume are taken back while the session is as they left it, a start and a stop never, and the settings on the
   * device that has changed them.
   */
  undoProposal(proposal: string, heard: ProposalResult | null): Promise<ProposalAnswer>
  /** Keeps that the service of the Assistant has heard of the decision `version`, unless there is a later one. */
  keepTold(proposal: string, version: number): Promise<void>
}

type Reading = Pick<Transaction, 'getAll' | 'getOptional'>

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
    tx: Reading,
    task: string,
  ): Promise<{ created: CreatedTask; isDeleted: boolean; isTouched: boolean } | null>
  /** Whether the session of a time tool is of one of the tasks. */
  isInSession(tx: Transaction, tasks: readonly string[]): Promise<boolean>
  /** Removes a task for good. */
  removeTask(tx: Transaction, task: string): Promise<void>
  /** The theme of the device; null where it cannot be changed. */
  theme: ThemePort | null
  /** The occurrence the model has named, or why no tool starts for it. */
  readOwner(
    tx: Transaction,
    task: string,
  ): Promise<Pick<ProposedTimer, 'title' | 'project' | 'owner' | 'plan'> | { problem: string }>
  readSession(tx: Transaction): Promise<ActiveSession | null>
  readPlan(tx: Transaction): Promise<PomodoroPlan>
  /** Starts a session for `owner` once the command calls `start`, all in its transaction. */
  startSession<T>(
    start: Omit<SessionStart, 'occurrence'> & { owner: ProposedTimer['owner'] },
    command: (tx: Transaction, start: () => Promise<void>) => Promise<T>,
  ): Promise<T>
  /** Carries out an action on a session once the command calls `change`, all in its transaction. */
  changeSession<T>(
    session: string,
    action: SessionAction,
    command: (
      tx: Transaction,
      session: ActiveSession | null,
      change: () => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>
  /** The settings but the theme. */
  readSettings(tx: Transaction): Promise<Required<Omit<SettingsValues, 'theme'>>>
  writeSettings(tx: Transaction, values: SettingsValues): Promise<void>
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
  ...tools
}: ProposalPorts): AssistantReads & ProposalCommands & { recover: () => Promise<void> } {
  const theme = openThemeChange(themePort, write)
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
  /** The tasks of a Proposal that are there, whoever has applied it. */
  async function createdOf(tx: Reading, proposal: string): Promise<CreatedTask[]> {
    const ids = proposedRows(proposal)
    const there = await tx.getAll<{ id: string }>(
      'SELECT id FROM tasks WHERE id IN (SELECT value FROM json_each(?))',
      [JSON.stringify(ids)],
    )
    const known = new Set(there.map(({ id }) => id))
    const tasks: CreatedTask[] = []
    for (const id of ids) {
      const task = known.has(id) ? await readCreated(tx, id) : null
      if (task) tasks.push(task.created)
    }
    return tasks
  }
  async function stateOf(
    tx: Reading,
    proposal: string,
    heard: ProposalResult | null,
  ): Promise<ProposalState> {
    const own = await stored(tx, proposal)
    if (heard === null && !own?.version) {
      const tasks = await createdOf(tx, proposal)
      if (tasks.length > 0)
        return { result: { status: 'applied', tasks }, version: 0, isTold: false }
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
  async function shownOf<Kind extends 'timer' | 'settings'>(
    tx: Pick<Transaction, 'getOptional'>,
    proposal: string,
    kind: Kind,
  ) {
    const row = await tx.getOptional<StoredProposal>('SELECT * FROM proposals WHERE id = ?', [
      proposal,
    ])
    const shown = JSON.parse(row?.shown ?? 'null') as ProposedChange | null
    return shown?.kind === kind ? (shown as Extract<ProposedChange, { kind: Kind }>) : null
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

  /** Another device has done it: its session is none of this one. */
  const timerElsewhere = ({ plan, ...timer }: AppliedTimer): ProposedTimer => ({
    ...{ kind: 'timer', ...timer, session: null, owner: null },
    plan: plan && readPlanValues(plan),
  })
  async function checkTimer(tx: Transaction, { action, tool, task }: AskedTimer) {
    const wrong = (problem: string) => ({ shown: null, problems: [problem] })
    if (action === 'start') {
      if (tool === null) return wrong('tool: назови инструмент.')
      const named = task === null ? null : await tools.readOwner(tx, task)
      if (named && 'problem' in named) return wrong('task: ' + named.problem)
      const of = named ?? {
        title: null,
        project: null,
        owner: null,
        plan: await tools.readPlan(tx),
      }
      const plan = tool === 'pomodoro' ? of.plan : null
      const shown = { kind: 'timer', action, tool, session: null, task, ...of, plan } as const
      return { shown, problems: [] }
    }
    const session = await tools.readSession(tx)
    if (!session) return wrong(noSessionProblem)
    const { id, owner, project } = session
    const problem = timerProblem({ action, session: id }, session)
    if (problem !== null) return wrong(problem + '.')
    const shown: ProposedTimer = {
      ...{ kind: 'timer', action, tool: session.tool, session: id, task: owner?.task ?? null },
      ...{ title: owner && sessionTitle(session), project, owner: null, plan: null },
    }
    return { shown, problems: [] }
  }
  async function applyTimer(proposal: string): Promise<ProposalAnswer> {
    const shown = await read((tx) => shownOf(tx, proposal, 'timer'))
    if (!shown) return { problem: 'Здесь нечего запускать.' }
    const { kind: _kind, session, owner, plan, ...timer } = shown
    const { action, tool } = shown
    /** Does it with the decision, unless one is made or `problem` tells why not. */
    async function carryOut(tx: Transaction, problem: string | null, act: () => Promise<void>) {
      const own = await stored(tx, proposal)
      if (own?.result) return { state: own }
      if (problem !== null) return { problem }
      await act()
      const applied: AppliedTimer = { ...timer, plan: plan && planValues(plan) }
      return { state: await decide(tx, proposal, { status: 'applied', timer: applied }) }
    }
    if (action !== 'start')
      return tools.changeSession(session!, action, (tx, now, change) =>
        carryOut(tx, timerProblem(shown, now), change),
      )
    try {
      return await tools.startSession({ tool, owner, plan }, (tx, start) =>
        carryOut(tx, null, start),
      )
    } catch (error) {
      const problem = refusalOf(error)
      if (problem === null) throw error
      return { problem }
    }
  }
  async function undoTimer(proposal: string, heard: ProposalResult | null) {
    const shown = await read((tx) => shownOf(tx, proposal, 'timer'))
    if (!shown?.session || (shown.action !== 'pause' && shown.action !== 'resume'))
      return { problem: timerFinalProblem }
    const back = shown.action === 'pause' ? 'resume' : 'pause'
    return tools.changeSession(
      shown.session,
      back,
      async (tx, now, change): Promise<ProposalAnswer> => {
        const state = await stateOf(tx, proposal, heard)
        if (state.result?.status !== 'applied') return { state }
        const problem = timerProblem({ ...shown, action: back }, now)
        if (problem !== null) return { problem: problem + '.' }
        await change()
        return { state: await decide(tx, proposal, null) }
      },
    )
  }

  const currentSettings = async (tx: Transaction): Promise<Required<SettingsValues>> => ({
    ...(await tools.readSettings(tx)),
    theme: theme.read() ?? 'system',
  })
  async function checkSettings(tx: Transaction, change: AskedSettings) {
    const problems = settingsProblems(change)
    if (problems.length > 0) return { shown: null, problems }
    if (change.values.theme !== undefined && theme.read() === null)
      return { shown: null, problems: ['theme: на этом устройстве тему сменить нельзя.'] }
    const asked = readSettings(change)
    const before = settingsOf(await currentSettings(tx), asked)
    if (sameSettings(before, asked.values))
      return { shown: null, problems: [settingsAlreadyProblem] }
    return { shown: { ...asked, before }, problems: [] }
  }
  /** Puts `next` in place of `now`, unless there are others by now, with the decision `result`. */
  async function replaceSettings(
    proposal: string,
    [now, next]: [SettingsValues, SettingsValues],
    decision: {
      result: ProposalResult | null
      /** The answer without a change, as the Proposal is; null to go on. */
      readDecided: (tx: Transaction) => Promise<ProposalAnswer | null>
      changed: ProposalAnswer
    },
  ) {
    return theme.write(proposal, next.theme, async (tx) => {
      const decided = await decision.readDecided(tx)
      if (decided) return { isDone: false, answer: decided }
      const current = settingsOf(await currentSettings(tx), { kind: 'settings', values: now })
      if (!sameSettings(current, now)) return { isDone: false, answer: decision.changed }
      await tools.writeSettings(tx, next)
      const state = await decide(tx, proposal, decision.result)
      return { isDone: true, answer: { state } as ProposalAnswer }
    })
  }
  async function applySettings(proposal: string): Promise<ProposalAnswer> {
    const shown = await read((tx) => shownOf(tx, proposal, 'settings'))
    if (!shown?.before) return { stale: settingsStaleProblem }
    return replaceSettings(proposal, [shown.before, shown.values], {
      result: { status: 'applied', settings: shown.values },
      async readDecided(tx) {
        const own = await stored(tx, proposal)
        return own?.result ? { state: own } : null
      },
      changed: { stale: settingsStaleProblem },
    })
  }
  async function undoSettings(proposal: string, heard: ProposalResult | null) {
    const shown = await read((tx) => shownOf(tx, proposal, 'settings'))
    if (!shown?.before) return { problem: settingsChangedProblem }
    return replaceSettings(proposal, [shown.values, shown.before], {
      result: null,
      async readDecided(tx) {
        const state = await stateOf(tx, proposal, heard)
        return state.result?.status === 'applied' ? null : { state }
      },
      changed: { problem: settingsChangedProblem },
    })
  }

  return {
    /** Ends what a crash has left half done; the space does it as it opens. */
    recover: theme.recover,
    async readAssignable() {
      await opened()
      const { projects, labels } = await read(readChoices)
      return { projects: projects.filter(takesTasks), labels }
    },
    async checkChange(proposal, change) {
      await opened()
      return write(async (tx) => {
        if (await stored(tx, proposal)) return []
        const checked =
          change.kind === 'create'
            ? { shown: null, problems: changeProblems(change, await readChoices(tx)) }
            : change.kind === 'timer'
              ? await checkTimer(tx, change)
              : await checkSettings(tx, change)
        if (checked.problems.length === 0) await keepRow(tx, proposal, checked.shown)
        return checked.problems
      })
    },
    async showChange(proposal, change, { result }) {
      if (change.kind === 'create') return readChange(change)
      await opened()
      if (change.kind === 'timer')
        return (
          (await read((tx) => shownOf(tx, proposal, 'timer'))) ??
          (result?.status === 'applied' && 'timer' in result ? timerElsewhere(result.timer) : null)
        )
      const asked = readSettings(change)
      if (result) {
        const own = await read((tx) => shownOf(tx, proposal, 'settings'))
        return own ?? { ...asked, before: null }
      }
      return write(async (tx) => {
        const shown = { ...asked, before: settingsOf(await currentSettings(tx), asked) }
        await keepRow(tx, proposal, shown)
        await tx.execute('UPDATE proposals SET shown = ? WHERE id = ?', [
          ...[JSON.stringify(shown), proposal],
        ])
        return shown
      })
    },
    async readProposal(proposal, heard) {
      await opened()
      return read((tx) => stateOf(tx, proposal, heard))
    },
    async applyProposal(proposal, change) {
      await opened()
      if (change.kind === 'timer') return applyTimer(proposal)
      if (change.kind === 'settings') return applySettings(proposal)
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
        const state = await stateOf(tx, proposal, null)
        if (state.result) return state
        return decide(tx, proposal, { status: 'cancelled', closed_by_message: byMessage })
      })
    },
    async undoProposal(proposal, heard) {
      await opened()
      const { result } = await read((tx) => stateOf(tx, proposal, heard))
      if (result?.status === 'applied' && 'timer' in result) return undoTimer(proposal, heard)
      if (result?.status === 'applied' && 'settings' in result) return undoSettings(proposal, heard)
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
