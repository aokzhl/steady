import type {
  AcceptedChange,
  CreatedTask,
  ProposalAnswer,
  ProposalResult,
  ProposalState,
  ProposedTask,
} from '@steady/task-sync'
import { proposalStatus, type ProposalStatus } from '@steady/task-sync/proposal'
import { action, computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import type { CallResult, FunctionCall, OpenedProposal, ProposalDecision } from './assistant-api.ts'

type ProposalProps = {
  call: FunctionCall
  opened: OpenedProposal
  /** Carries the decision out; rejects when it cannot be kept. */
  decide: (decision: ProposalDecision) => Promise<ProposalAnswer>
  /** Keeps that the service has heard of the decision `version`. */
  keepTold: (version: number) => Promise<void>
  onDecided: () => void
}

const notKept = 'Не удалось сохранить. Попробуйте ещё раз.'

/** A proposed task in its card, as the person corrects it before «Добавить». */
export class ProposedItem {
  isChosen = true
  title: string
  day: string | null
  project: string | null
  readonly task: ProposedTask

  constructor(task: ProposedTask) {
    this.task = task
    this.title = task.title
    this.day = task.day
    this.project = task.project
    makeObservable(this, {
      ...{ isChosen: observable, title: observable, day: observable, project: observable },
      ...{ change: action, value: computed },
    })
  }

  /** The task with the corrections. Its time comes back with a day. */
  get value(): ProposedTask {
    const { task, title, day, project } = this
    return { ...task, title, day, project, time: day === null ? null : task.time }
  }

  readonly change = (
    change: Partial<Pick<ProposedItem, 'isChosen' | 'title' | 'day' | 'project'>>,
  ) => {
    Object.assign(this, change)
  }
}

/** The card of a call that proposes a change: the person corrects it, applies or declines it, and takes that back. */
export class Proposal {
  readonly call: FunctionCall
  readonly items: readonly ProposedItem[]
  /** Why the last decision was not carried out, for the person. */
  problem: string | null = null
  /** The decision that is being kept now. */
  private deciding: Promise<void> | null = null
  private state: ProposalState
  /**
   * The next message is on its way and takes the place of a decision. It is kept only once the service has the
   * message: over a limit it comes back, and the card waits again.
   */
  private closing: ProposalResult | null = null
  private readonly props: ProposalProps

  constructor(props: ProposalProps) {
    const { call, opened } = props
    this.props = props
    this.call = call
    this.items = opened.change.tasks.map((task) => new ProposedItem(task))
    this.state = opened.state
    makeObservable<this, 'deciding' | 'state' | 'closing'>(this, {
      ...{ problem: observable, deciding: observableRef, state: observableRef },
      ...{ closing: observableRef, reopen: action },
      ...{ status: computed, chosen: computed, canApply: computed },
    })
  }

  /** What kind of change it is, by which the card is named. */
  get kind() {
    return this.props.opened.change.kind
  }
  private get decision(): ProposalResult | null {
    return this.closing ?? this.state.result
  }
  get status(): ProposalStatus {
    return proposalStatus({ result: this.decision })
  }
  /** The tasks «Добавить» creates: a chosen one without a title is not one yet. */
  get chosen(): readonly ProposedItem[] {
    return this.items.filter(({ isChosen, title }) => isChosen && title.trim() !== '')
  }
  get canApply() {
    return this.status === 'pending' && this.chosen.length > 0 && !this.deciding
  }
  /** Whether nothing is decided for sure: it waits for the person, or a decision is being kept. */
  get isOpen() {
    return this.status === 'pending' || this.deciding !== null
  }
  /** What was created; empty unless it is applied. */
  get created(): readonly CreatedTask[] {
    const { decision } = this
    return decision?.status === 'applied' ? decision.tasks : []
  }
  /** Whether the next message took the place of a decision. */
  get isClosedByMessage() {
    const { decision } = this
    return decision?.status === 'cancelled' && decision.closed_by_message
  }
  /** The decision for the model; null while there is none. */
  get result(): CallResult | null {
    const { decision } = this
    return decision && { call: this.call.call, output: decision }
  }
  /** Whether `sent` is the decision as it is now, not an earlier one. */
  isToldBy(sent: CallResult) {
    const { decision } = this
    return decision !== null && 'output' in sent && sent.output === decision
  }
  get version() {
    return this.state.version
  }
  /** Whether the service of the Assistant has yet to hear of the decision. */
  get isUntold() {
    return this.closing !== null || !this.state.isTold
  }

  readonly apply = () => {
    if (!this.canApply) return
    const tasks = this.items.flatMap((item, index) =>
      this.chosen.includes(item) ? [{ ...item.value, index }] : [],
    )
    const change: AcceptedChange = { kind: 'create', tasks }
    void this.decide({ kind: 'apply', change })
  }
  readonly decline = () => void this.decide({ kind: 'decline', byMessage: false })
  readonly undo = () => void this.decide({ kind: 'undo' })
  /** The person has written on: the message goes with a refusal of a Proposal without a decision. */
  readonly close = async () => {
    await this.deciding
    if (this.status !== 'pending') return
    runInAction(() => (this.closing = { status: 'cancelled', closed_by_message: true }))
  }
  /** The message did not get through, and the card waits as before. */
  reopen() {
    this.closing = null
  }

  /** The service has the decision `version`, or the message that has closed the card. */
  async wasHeard(version: number) {
    const { decide, keepTold } = this.props
    let heard = version
    try {
      if (this.closing) {
        const answer = await decide({ kind: 'decline', byMessage: true })
        // Another device had applied it before the message.
        if ('problem' in answer || answer.state.result?.status !== 'cancelled') return
        heard = answer.state.version
        runInAction(() => {
          this.state = answer.state
          this.closing = null
        })
      }
      runInAction(() => {
        if (heard === this.state.version) this.state = { ...this.state, isTold: true }
      })
      await keepTold(heard)
    } catch {
      // Not kept, it is told once more after a restart, which changes nothing.
    }
  }

  private decide(decision: ProposalDecision) {
    if (this.deciding) return this.deciding
    const deciding = this.carryOut(decision)
    runInAction(() => {
      this.deciding = deciding
      this.problem = null
    })
    return deciding
  }
  private async carryOut(decision: ProposalDecision) {
    const answer = await this.props.decide(decision).catch(() => ({ problem: notKept }))
    runInAction(() => {
      this.deciding = null
      if ('problem' in answer) this.problem = answer.problem
      else this.state = answer.state
    })
    this.props.onDecided()
  }
}
