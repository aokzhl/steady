import { observable, runInAction } from 'mobx'
import type { AssistantApi, CallResult, FunctionCall } from './assistant-api.ts'
import type { AnsweredCall } from './function-calls.ts'
import { Proposal } from './proposal.ts'

type OpenedCallsProps = {
  api: Pick<AssistantApi, 'openCalls' | 'decide' | 'keepTold'>
  /** The person has decided about a Proposal, or taken a decision back. */
  onDecided: () => void
}

/** What came of an opened call: its card, the result for the model, or null for one the model has. */
type Opened = Proposal | CallResult | null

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
  /** What the model gets for a call it has a result of: a decision that was taken back left nothing changed. */
  resultAgain({ call, result }: AnsweredCall): CallResult {
    const proposal = this.proposal(call.message, call.call)
    if (proposal?.isUndecided)
      return { call: call.call, output: { status: 'cancelled', closed_by_message: false } }
    return this.resultOf(call) ?? result
  }
  /** What the model gets for a call; null while there is nothing to tell. */
  resultOf(call: FunctionCall): CallResult | null {
    const opened = this.opened.get(keyOf(call)) ?? null
    return opened instanceof Proposal ? opened.result : opened
  }

  /** Whether `call` still has to be opened. */
  readonly isNew = (call: FunctionCall) => !this.opened.has(keyOf(call))

  async open(calls: readonly FunctionCall[]) {
    const { api, onDecided } = this.props
    const answers = await api.openCalls(calls)
    runInAction(() =>
      answers.forEach((answer, index) => {
        const call = calls[index]!
        this.opened.set(
          keyOf(call),
          answer.kind === 'answered'
            ? answer.result
            : new Proposal({
                ...{ call, opened: answer, onDecided },
                reread: async () => {
                  const [again] = await api.openCalls([call])
                  return again?.kind === 'proposed' ? again : null
                },
                decide: (decision) => api.decide(call, decision),
                keepTold: (version) => api.keepTold(call, version),
              }),
        )
      }),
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
