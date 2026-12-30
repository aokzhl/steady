import type {
  AcceptedChange,
  CardTask,
  CatalogEntry,
  CreatedTask,
  EditedTask,
  ProjectColor,
  ProposalAnswer,
  ProposalResult,
  ProposalState,
  ProposedChange,
  ProposedTask,
  Repeat,
} from '@steady/task-sync'
import {
  givesColor,
  givesName,
  isOfTools,
  proposalStatus,
  type ProposalStatus,
} from '@steady/task-sync/proposal'
import { action, computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import type {
  CallResult,
  FunctionCall,
  OpenedProposal,
  ProposalDecision,
  ReadNote,
} from './assistant-api.ts'

/**
 * How a card stands. A `stale` one waits too, but shows what is not so any more: nothing can be applied until it is
 * read anew.
 */
export type CardStatus = ProposalStatus | 'stale'

type ProposalProps = {
  call: FunctionCall
  opened: OpenedProposal
  /** The tasks whose notes the model has read for the same answer, see `Proposal.notes`. */
  notes: readonly ReadNote[]
  /** Reads anew what the card shows; null when there is nothing to show any more. */
  reread: () => Promise<OpenedProposal | null>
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
  time: string | null
  repeat: Repeat | null
  project: string | null
  readonly task: ProposedTask

  constructor(task: ProposedTask) {
    this.task = task
    this.title = task.title
    this.day = task.day
    this.time = task.time
    this.repeat = task.repeat
    this.project = task.project
    makeObservable(this, {
      ...{ isChosen: observable, title: observable, day: observable, project: observable },
      ...{ time: observable, repeat: observableRef, change: action, value: computed },
    })
  }

  /** The task with the corrections. Its time comes back with a day. */
  get value(): ProposedTask {
    const { task, title, day, time, repeat, project } = this
    return { ...task, title, day, repeat, project, time: day === null ? null : time }
  }

  readonly change = (
    change: Partial<
      Pick<ProposedItem, 'isChosen' | 'title' | 'day' | 'time' | 'repeat' | 'project'>
    >,
  ) => {
    Object.assign(this, change)
  }
}

/** A subtask in the card of a task that gets some. */
export class ProposedSubtask {
  isChosen = true
  title: string

  constructor(title: string) {
    this.title = title
    makeObservable(this, { isChosen: observable, title: observable, change: action })
  }

  readonly change = (change: Partial<Pick<ProposedSubtask, 'isChosen' | 'title'>>) => {
    Object.assign(this, change)
  }
}

/** A task that is there already, in the card of its change or of its deletion. */
export class ProposedTaskItem {
  isChosen: boolean
  /** The day the person has chosen in place of the proposed one. */
  day: string | null | undefined
  readonly task: CardTask | EditedTask

  constructor(
    task: CardTask | EditedTask,
    { isChosen, day }: Pick<ProposedTaskItem, 'isChosen' | 'day'>,
  ) {
    this.task = task
    this.isChosen = isChosen
    this.day = day
    makeObservable(this, { isChosen: observable, day: observable, change: action })
  }

  /** Whether something can be done with it. */
  get isOffered() {
    return this.task.problem === null
  }
  readonly change = (change: Partial<Pick<ProposedTaskItem, 'isChosen' | 'day'>>) => {
    Object.assign(this, change)
  }
}

/** One change in the card of projects and labels. */
export class ProposedEntry {
  isChosen: boolean
  name: string
  color: ProjectColor | null
  readonly entry: CatalogEntry

  constructor(
    entry: CatalogEntry,
    { isChosen, name, color }: Pick<ProposedEntry, 'isChosen' | 'name' | 'color'>,
  ) {
    this.entry = entry
    this.isChosen = isChosen
    this.name = name
    this.color = color
    makeObservable(this, {
      ...{ isChosen: observable, name: observable, color: observable, change: action },
    })
  }

  /** Whether something can be done with it. */
  get isOffered() {
    return this.entry.problem === null
  }
  readonly change = (change: Partial<Pick<ProposedEntry, 'isChosen' | 'name' | 'color'>>) => {
    Object.assign(this, change)
  }
}

/** The card of a call that proposes a change: the person corrects it, applies or declines it, and takes that back. */
export class Proposal {
  readonly call: FunctionCall
  /** What the card shows. */
  change: ProposedChange
  /** The proposed new tasks; none in a card of anything else. */
  readonly items: readonly ProposedItem[]
  /** The proposed subtasks. */
  subtasks: readonly ProposedSubtask[] = []
  /** The tasks that a card changes or deletes. */
  tasks: readonly ProposedTaskItem[] = []
  /** The changes of projects and labels. */
  entries: readonly ProposedEntry[] = []
  /**
   * The notes the model has read before it proposed a deletion: a stranger may have asked for that in them, so
   * nothing is chosen. The code goes by the functions that were called, and not by what the model says.
   */
  readonly notes: readonly ReadNote[]
  /** Why the last decision was not carried out, for the person. */
  problem: string | null = null
  /** Why what the card shows is out of date; null while it is not known to be. */
  staleness: string | null = null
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
    const { call, opened, notes } = props
    this.props = props
    this.call = call
    const { change } = opened
    this.change = change
    this.items = change.kind === 'create' ? change.tasks.map((task) => new ProposedItem(task)) : []
    this.state = opened.state
    const deletes =
      change.kind === 'delete' ||
      (change.kind === 'catalog' && change.entries.some(({ action }) => action === 'delete_label'))
    this.notes = deletes ? notes : []
    this.take(change)
    makeObservable<this, 'deciding' | 'state' | 'closing'>(this, {
      ...{ problem: observable, deciding: observableRef, state: observableRef },
      ...{ change: observableRef, staleness: observable },
      ...{ subtasks: observableRef, tasks: observableRef, entries: observableRef },
      ...{ closing: observableRef, reopen: action },
      ...{ status: computed, chosen: computed, canApply: computed },
      ...{ isUndecided: computed, isDeciding: computed },
    })
  }

  private get decision(): ProposalResult | null {
    return this.closing ?? this.state.result
  }
  get status(): CardStatus {
    const status = proposalStatus({ result: this.decision })
    return status === 'pending' && this.staleness !== null ? 'stale' : status
  }
  /** Whether the person has not decided, also while the card is out of date. */
  get isUndecided() {
    return this.decision === null
  }
  /** What the button applies: a chosen task without a title is not one yet. */
  get chosen(): readonly (ProposedItem | ProposedSubtask | ProposedTaskItem | ProposedEntry)[] {
    const isNamed = ({ isChosen, title }: ProposedItem | ProposedSubtask) =>
      isChosen && title.trim() !== ''
    return [
      ...this.items.filter(isNamed),
      ...this.subtasks.filter(isNamed),
      ...this.tasks.filter(({ isChosen, isOffered }) => isChosen && isOffered),
      ...this.entries.filter(
        ({ isChosen, isOffered, name }) => isChosen && isOffered && name.trim() !== '',
      ),
    ]
  }
  get canApply() {
    const { change } = this
    if (this.status !== 'pending' || this.deciding) return false
    if (change.kind === 'repeat') return change.problem === null
    if (change.kind === 'subtasks' && change.parent.problem !== null) return false
    return isOfTools(change) || this.chosen.length > 0
  }
  /** Whether nothing is decided for sure: it waits for the person, or a decision is being kept. */
  get isOpen() {
    return this.isUndecided || this.deciding !== null
  }
  /** Whether a decision is being kept. */
  get isDeciding() {
    return this.deciding !== null
  }
  /** What was created; empty unless it is applied. */
  get created(): readonly CreatedTask[] {
    const { decision } = this
    return decision?.status === 'applied' && 'tasks' in decision ? decision.tasks : []
  }
  /** The subtasks that were added; empty unless they are. */
  get added(): readonly { id: string; title: string }[] {
    const { decision } = this
    return decision?.status === 'applied' && 'added' in decision ? decision.added : []
  }
  /** How many tasks, projects and labels were created, changed or deleted; 0 for anything else. */
  get appliedCount(): number {
    const { decision } = this
    if (decision?.status !== 'applied') return 0
    if ('changed' in decision) return decision.changed.length
    if ('deleted' in decision) return decision.deleted.length
    if ('catalog' in decision) return decision.catalog.length
    return this.created.length + this.added.length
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

  private accepted(stopSession: boolean): AcceptedChange {
    const { change, chosen } = this
    if (isOfTools(change) || change.kind === 'repeat') return { kind: change.kind }
    const { kind } = change
    if (kind === 'create') {
      const tasks = this.items.flatMap((item, index) =>
        chosen.includes(item) ? [{ ...item.value, index }] : [],
      )
      return { kind, tasks }
    }
    if (kind === 'subtasks') {
      const subtasks = this.subtasks.flatMap((subtask, index) =>
        chosen.includes(subtask) ? [{ index, title: subtask.title }] : [],
      )
      return { kind, subtasks }
    }
    if (kind === 'catalog') {
      const changes = this.entries.filter((each) => chosen.includes(each))
      return {
        kind,
        changes: changes.map(({ entry: { index, action: does }, name, color }) => ({
          ...{ index, ...(givesName(does) && { name }), ...(givesColor(does) && { color }) },
        })),
      }
    }
    const tasks = this.tasks.filter((item) => chosen.includes(item))
    if (kind === 'delete') return { kind, tasks: tasks.map(({ task }) => task.task), stopSession }
    return {
      kind,
      tasks: tasks.map(({ task, day }) => ({
        ...{ task: task.task },
        ...(day !== undefined && { day }),
      })),
    }
  }
  /** `stopSession` is whether the person has agreed to stop the session of a task that is deleted. */
  readonly apply = ({ stopSession = false } = {}) => {
    if (this.canApply) void this.decide({ kind: 'apply', change: this.accepted(stopSession) })
  }
  readonly decline = () => void this.decide({ kind: 'decline', byMessage: false })
  readonly undo = () => void this.decide({ kind: 'undo' })
  /** «Обновить»: reads anew what the card shows, and it waits for the person again. */
  readonly refresh = () => {
    if (this.staleness !== null && !this.deciding) void this.hold(this.reread())
  }
  /** The person has written on: the message goes with a refusal of a Proposal without a decision. */
  readonly close = async () => {
    await this.deciding
    if (!this.isUndecided) return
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
        if (!('state' in answer) || answer.state.result?.status !== 'cancelled') return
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
    return this.deciding ?? this.hold(this.carryOut(decision))
  }
  /** No other decision goes on beside `work`. */
  private hold(work: Promise<void>) {
    runInAction(() => {
      this.deciding = work
      this.problem = null
    })
    return work
  }
  /** Takes what the card shows from now on, with what the person has left out and corrected. */
  private take(change: ProposedChange) {
    const before = this.tasks
    this.change = change
    // The titles never change, so what the person has written stays; after a restart an applied card has only a part.
    if (change.kind === 'subtasks' && this.subtasks.length < change.titles.length)
      this.subtasks = change.titles.map((title) => new ProposedSubtask(title))
    if (change.kind === 'catalog') return this.takeEntries(change.entries)
    if (change.kind !== 'edit' && change.kind !== 'delete') return
    this.tasks = change.tasks.map((task) => {
      const known = before.find((item) => item.task.task === task.task)
      // One that was not applied with the others is not chosen anew. An applied card has only what was chosen.
      const isFirst = before.length === 0
      const isApplied = this.state.result?.status === 'applied'
      const isChosen = known?.isChosen ?? (isFirst && (isApplied || this.notes.length === 0))
      return new ProposedTaskItem(task, { isChosen, day: known?.day })
    })
  }
  private takeEntries(entries: readonly CatalogEntry[]) {
    const before = this.entries
    const isApplied = this.state.result?.status === 'applied'
    this.entries = entries.map((entry) => {
      const known = before.find((each) => each.entry.index === entry.index)
      // An applied card has what was applied, and one read anew what the person has corrected.
      const { name, color } = isApplied || !known ? entry : known
      const isTrusted = this.notes.length === 0 || entry.action !== 'delete_label'
      const isChosen = known?.isChosen ?? (before.length === 0 && (isApplied || isTrusted))
      return new ProposedEntry(entry, {
        isChosen,
        name: givesName(entry.action) ? name : entry.name,
        color: givesColor(entry.action) ? color : entry.color,
      })
    })
  }
  private async carryOut(decision: ProposalDecision) {
    const answer = await this.props.decide(decision).catch(() => ({ problem: notKept }))
    const { change } = this
    const isTakenBack = decision.kind === 'undo' && 'state' in answer && !answer.state.result
    // The tasks are as they were, and the ones left out are in the card again.
    const again =
      isTakenBack && change.kind !== 'create' && !isOfTools(change)
        ? await this.props.reread().catch(() => null)
        : null
    runInAction(() => {
      this.deciding = null
      if ('problem' in answer) this.problem = answer.problem
      else if ('stale' in answer) this.staleness = answer.stale
      else this.state = answer.state
      if (again) this.take(again.change)
    })
    this.props.onDecided()
  }
  private async reread() {
    const opened = await this.props.reread().catch(() => null)
    runInAction(() => {
      this.deciding = null
      if (!opened) return void (this.problem = 'Не удалось обновить. Попробуйте ещё раз.')
      this.staleness = null
      this.state = opened.state
      this.take(opened.change)
    })
  }
}
