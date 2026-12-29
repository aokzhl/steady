import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import type { PomodoroPlan } from '../model/pomodoro.ts'
import type {
  AppliedTimer,
  ProposalAnswer,
  ProposalResult,
  ProposalState,
  ProposedChange,
  ShownChanges,
} from '../model/proposal.ts'
import {
  noSessionProblem,
  planValues,
  readPlanValues,
  readSettings,
  reverseOf,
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
  type ProposedSettings,
  type ProposedTimer,
  type SettingsValues,
} from '../model/proposed-tools.ts'
import { refusalOf } from '../model/task-refusal.ts'
import { sessionTitle, type ActiveSession, type SessionAction } from '../model/time-session.ts'
import type { openThemeChange } from './theme-change.ts'
import type { SessionStart } from './time-tools.ts'

/** What a tool is for, as it is called now. */
type Named = Pick<ProposedTimer, 'title' | 'project'>

/** The decisions about the Proposals, as `openProposals` keeps them. */
export type Decisions = {
  read: Pick<CommonPowerSyncDatabase, 'readTransaction'>['readTransaction']
  stored(tx: Pick<Transaction, 'getOptional'>, proposal: string): Promise<ProposalState | null>
  shownOf<Kind extends keyof ShownChanges>(
    tx: Pick<Transaction, 'getOptional'>,
    proposal: string,
    kind: Kind,
  ): Promise<ShownChanges[Kind] | null>
  decide(tx: Transaction, proposal: string, result: ProposalResult | null): Promise<ProposalState>
  keepRow(tx: Transaction, proposal: string, shown: ProposedChange | null): Promise<void>
  /** Keeps what the card shows in place of what it did. */
  keepShown(tx: Transaction, proposal: string, shown: ProposedChange): Promise<void>
}

export type ToolPorts = {
  theme: ReturnType<typeof openThemeChange>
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
    command: (tx: Transaction, start: () => Promise<Named>) => Promise<T>,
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

type Checked = { shown: ProposedChange | null; problems: string[] }
const wrong = (...problems: string[]): Checked => ({ shown: null, problems })

const nameOf = (session: ActiveSession): Named => ({
  title: session.owner && sessionTitle(session),
  project: session.project,
})

/** Another device has done it: its session is none of this one. */
const timerElsewhere = ({ plan, ...timer }: AppliedTimer): ProposedTimer => ({
  ...{ kind: 'timer', ...timer, session: null, owner: null },
  plan: plan && readPlanValues(plan),
})

/** The answer to «Отменить» of what this device has taken back already, or has never applied. */
const notApplied = (own: ProposalState | null, problem: string): ProposalAnswer =>
  own && own.version > 0 ? { state: own } : { problem }

/** The Proposals that change no tasks: of the time tools and of the settings (#340). */
export function openProposedTools(
  { read, stored, shownOf, decide, keepRow, keepShown }: Decisions,
  { theme, ...ports }: ToolPorts,
) {
  /** Whether this device has applied it: only then what its card shows is what was done. */
  const isAppliedHere = async (tx: Pick<Transaction, 'getOptional'>, proposal: string) =>
    (await stored(tx, proposal))?.result?.status === 'applied'

  async function checkTimer(tx: Transaction, asked: AskedTimer): Promise<Checked> {
    const { action, task, tool: named } = asked
    if (action === 'start') {
      const tool = named ?? 'pomodoro'
      const nobody = { title: null, project: null, owner: null, plan: await ports.readPlan(tx) }
      const of = task === null ? nobody : await ports.readOwner(tx, task)
      if ('problem' in of) return wrong('task: ' + of.problem)
      const plan = tool === 'pomodoro' ? of.plan : null
      return {
        shown: { kind: 'timer', action, tool, session: null, task, ...of, plan },
        problems: [],
      }
    }
    const session = await ports.readSession(tx)
    if (!session) return wrong(noSessionProblem)
    const { id, owner, tool } = session
    const problem = timerProblem({ action, session: id }, session)
    if (problem !== null) return wrong(problem + '.')
    const shown: ProposedTimer = {
      ...{ kind: 'timer', action, tool, session: id, task: owner?.task ?? null },
      ...{ ...nameOf(session), owner: null, plan: null },
    }
    return { shown, problems: [] }
  }
  async function showTimer(tx: Transaction, proposal: string, result: ProposalResult | null) {
    const isApplied = result?.status === 'applied' && 'timer' in result
    if (isApplied && !(await isAppliedHere(tx, proposal))) return timerElsewhere(result.timer)
    return shownOf(tx, proposal, 'timer')
  }
  async function applyTimer(proposal: string): Promise<ProposalAnswer> {
    const shown = await read((tx) => shownOf(tx, proposal, 'timer'))
    if (!shown) return { problem: 'Здесь нечего запускать.' }
    const { action, tool, task, session, owner, plan } = shown
    /** Does it with the decision, unless one is made or `problem` tells why not. */
    async function carryOut(tx: Transaction, problem: string | null, act: () => Promise<Named>) {
      const own = await stored(tx, proposal)
      if (own?.result) return { state: own }
      if (problem !== null) return { problem }
      const { title, project } = await act()
      const timer: AppliedTimer = {
        ...{ action, tool, task, title, project, plan: plan && planValues(plan) },
      }
      return { state: await decide(tx, proposal, { status: 'applied', timer }) }
    }
    if (action !== 'start')
      return ports.changeSession(session!, action, (tx, now, change) =>
        carryOut(tx, timerProblem(shown, now), async () => {
          await change()
          return nameOf(now!)
        }),
      )
    try {
      return await ports.startSession({ tool, owner, plan }, (tx, start) =>
        carryOut(tx, null, start),
      )
    } catch (error) {
      const problem = refusalOf(error)
      if (problem === null) throw error
      return { problem }
    }
  }
  async function undoTimer(proposal: string): Promise<ProposalAnswer> {
    const shown = await read((tx) => shownOf(tx, proposal, 'timer'))
    const back = shown && reverseOf(shown.action)
    if (!shown?.session || !back) return { problem: timerFinalProblem }
    return ports.changeSession(
      shown.session,
      back,
      async (tx, now, change): Promise<ProposalAnswer> => {
        const own = await stored(tx, proposal)
        if (own?.result?.status !== 'applied') return notApplied(own, timerFinalProblem)
        const problem = timerProblem({ ...shown, action: back }, now)
        if (problem !== null) return { problem: problem + '.' }
        await change()
        return { state: await decide(tx, proposal, null) }
      },
    )
  }

  const currentSettings = async (tx: Transaction): Promise<Required<SettingsValues>> => ({
    ...(await ports.readSettings(tx)),
    theme: theme.read() ?? 'system',
  })
  async function checkSettings(tx: Transaction, change: AskedSettings): Promise<Checked> {
    const problems = settingsProblems(change)
    if (problems.length > 0) return wrong(...problems)
    if (change.values.theme !== undefined && theme.read() === null)
      return wrong('theme: на этом устройстве тему сменить нельзя.')
    const asked = readSettings(change)
    const before = settingsOf(await currentSettings(tx), asked)
    if (sameSettings(before, asked.values)) return wrong(settingsAlreadyProblem)
    return { shown: { ...asked, before }, problems: [] }
  }
  async function showSettings(
    tx: Transaction,
    proposal: string,
    change: AskedSettings,
    result: ProposalResult | null,
  ): Promise<ProposedSettings> {
    const asked = readSettings(change)
    // It may have been applied since the state was read: what was before stays known then.
    if (await isAppliedHere(tx, proposal)) return (await shownOf(tx, proposal, 'settings'))!
    if (result) return { ...asked, before: null }
    const shown = { ...asked, before: settingsOf(await currentSettings(tx), asked) }
    await keepRow(tx, proposal, shown)
    await keepShown(tx, proposal, shown)
    return shown
  }
  /** Puts `next` in place of `now` with the decision `result`, unless there are others by now: then `changed`. */
  const replaceSettings = (
    proposal: string,
    [now, next]: [SettingsValues, SettingsValues],
    decision: {
      from: 'pending' | 'applied'
      result: ProposalResult | null
      changed: ProposalAnswer
    },
  ) =>
    theme.write(proposal, next.theme, async (tx) => {
      const own = await stored(tx, proposal)
      const { from, changed } = decision
      if (from === 'pending' && own?.result) return { isDone: false, answer: { state: own } }
      if (from === 'applied' && own?.result?.status !== 'applied')
        return { isDone: false, answer: notApplied(own, settingsChangedProblem) }
      const current = settingsOf(await currentSettings(tx), { kind: 'settings', values: now })
      if (!sameSettings(current, now)) return { isDone: false, answer: changed }
      await ports.writeSettings(tx, next)
      const state = await decide(tx, proposal, decision.result)
      return { isDone: true, answer: { state } as ProposalAnswer }
    })
  async function applySettings(proposal: string): Promise<ProposalAnswer> {
    const shown = await read((tx) => shownOf(tx, proposal, 'settings'))
    if (!shown?.before) return { stale: settingsStaleProblem }
    return replaceSettings(proposal, [shown.before, shown.values], {
      ...{ from: 'pending', result: { status: 'applied', settings: shown.values } },
      changed: { stale: settingsStaleProblem },
    })
  }
  async function undoSettings(proposal: string): Promise<ProposalAnswer> {
    const shown = await read((tx) => shownOf(tx, proposal, 'settings'))
    if (!shown?.before) return { problem: settingsChangedProblem }
    return replaceSettings(proposal, [shown.values, shown.before], {
      ...{ from: 'applied', result: null, changed: { problem: settingsChangedProblem } },
    })
  }

  return {
    /** What is wrong in what the model asks, or what the card shows from now on. */
    check: (tx: Transaction, change: AskedTimer | AskedSettings) =>
      change.kind === 'timer' ? checkTimer(tx, change) : checkSettings(tx, change),
    /** See `ProposalCommands.showChange`. */
    show: (
      tx: Transaction,
      proposal: string,
      change: AskedTimer | AskedSettings,
      result: ProposalResult | null,
    ): Promise<ProposedChange | null> =>
      change.kind === 'timer'
        ? showTimer(tx, proposal, result)
        : showSettings(tx, proposal, change, result),
    apply: { timer: applyTimer, settings: applySettings },
    undo: { timer: undoTimer, settings: undoSettings },
  }
}
