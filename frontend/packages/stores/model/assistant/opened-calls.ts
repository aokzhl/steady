import { observable, runInAction } from 'mobx'
import type {
  AskedChoice,
  AskedScreen,
  AssistantApi,
  CallResult,
  FunctionCall,
  OpenedCall,
  OpenedProposal,
  ReadNote,
  ShownResult,
} from './assistant-api.ts'
import type { AnsweredCall } from './function-calls.ts'
import { Proposal } from './proposal.ts'

type OpenedCallsProps = {
  api: Pick<AssistantApi, 'openCalls' | 'decide' | 'keepTold'>
  /** The person has decided about a Proposal, or taken a decision back. */
  onDecided: () => void
}

/** What came of an opened call: the card that waits for a decision, or what the client has told of it. */
type Opened = Proposal | Exclude<OpenedCall, OpenedProposal>

const keyOf = ({ message, call }: Pick<FunctionCall, 'message' | 'call'>) => `${message}/${call}`

/** The calls of functions in the open chat that the client has carried out or shows as cards. */
export class OpenedCalls {
  private readonly opened = observable.map<string, Opened>([], { deep: false })
  private readonly props: OpenedCallsProps

  constructor(props: OpenedCallsProps) {
    this.props = props
  }

  /** The cards in the order of the chat. */
  get proposals(): Proposal[] {
    return [...this.opened.values()].filter((each) => each instanceof Proposal)
  }
  proposal(message: string, call: string): Proposal | null {
    const opened = this.opened.get(keyOf({ message, call }))
    return opened instanceof Proposal ? opened : null
  }
  /** What the chat shows for a call besides a Proposal: a card or a question with choices; null for nothing. */
  shown(message: string, call: string): ShownResult | AskedChoice | null {
    const opened = this.opened.get(keyOf({ message, call }))
    if (!opened || opened instanceof Proposal) return null
    return opened.kind === 'asked' ? opened : (opened.shows ?? null)
  }
  /** Whether a call could not be carried out. */
  isFailed(message: string, call: string): boolean {
    const opened = this.opened.get(keyOf({ message, call }))
    return Boolean(opened && 'result' in opened && opened.result && 'error' in opened.result)
  }
  /** The notes the model has read in the message `message`, each once; `more` are calls that are opened now. */
  notesIn(message: string, more: readonly (readonly [string, OpenedCall])[] = []): ReadNote[] {
    const notes = [...this.opened, ...more].flatMap(([key, opened]) =>
      key.startsWith(message + '/') && 'note' in opened && opened.note ? [opened.note] : [],
    )
    return [...new Map(notes.map((note) => [note.task, note])).values()]
  }
  /** Whether the reply has nothing to say after the call, see `OpenedCall.isLast`. */
  isLast(call: FunctionCall): boolean {
    const opened = this.opened.get(keyOf(call))
    return opened !== undefined && 'isLast' in opened && opened.isLast === true
  }
  /** What the model gets for a call it has a result of: a decision that was taken back left nothing changed. */
  resultAgain({ call, result }: AnsweredCall): CallResult {
    const proposal = this.proposal(call.message, call.call)
    if (proposal?.isUndecided)
      return { call: call.call, output: { status: 'cancelled', closed_by_message: false } }
    return this.resultOf(call) ?? result
  }
  /** What the model gets for a call; null while there is nothing to tell. */
  resultOf(call: FunctionCall): CallResult | null {
    const opened = this.opened.get(keyOf(call))
    return opened && 'result' in opened ? opened.result : null
  }

  /** Whether `call` still has to be opened. */
  readonly isNew = (call: FunctionCall) => !this.opened.has(keyOf(call))

  /** Opens the calls; the result is the screens they ask for, each with the message of its call. */
  async open(calls: readonly FunctionCall[]) {
    const { api, onDecided } = this.props
    const answers = await api.openCalls(calls)
    const opening = answers.map((answer, index) => [keyOf(calls[index]!), answer] as const)
    runInAction(() =>
      answers.forEach((answer, index) => {
        const call = calls[index]!
        this.opened.set(
          keyOf(call),
          answer.kind === 'proposed'
            ? new Proposal({
                ...{ call, opened: answer, onDecided },
                notes: this.notesIn(call.message, opening),
                reread: async () => {
                  const [again] = await api.openCalls([call])
                  return again?.kind === 'proposed' ? again : null
                },
                decide: (decision) => api.decide(call, decision),
                keepTold: (version) => api.keepTold(call, version),
              })
            : answer,
        )
      }),
    )
    return answers.flatMap((answer, index): { message: string; screen: AskedScreen }[] =>
      answer.kind === 'answered' && answer.opens
        ? [{ message: calls[index]!.message, screen: answer.opens }]
        : [],
    )
  }
  /**
   * The chat is read anew: what other devices have decided comes with it. The cards of the calls that still wait
   * stay with what the person has corrected in them.
   */
  forget(open: readonly FunctionCall[]) {
    const kept = new Set(open.map(keyOf))
    for (const [key, opened] of this.opened) {
      if (opened instanceof Proposal) opened.reopen()
      if (!kept.has(key) || !(opened instanceof Proposal) || !opened.isUndecided)
        this.opened.delete(key)
    }
  }
}
