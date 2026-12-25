import { makeObservable, observable, observableRef, runInAction } from 'mobx'

type CommandEvents<Input, Result> = {
  /** Before the command is over, so whatever follows from it leaves no gap to press something in. */
  onDone?: (result: Result, input: Input) => void
  onFailed?: (input: Input) => void
}

/**
 * A command of a form or of a dialog with how its last run goes: for the button that waits for it and for
 * what to tell once it failed. A command on a record is of its model instead.
 */
export class Command<Input = void, Result = void> {
  isRunning = false
  /** Whether the last run failed. */
  isFailed = false
  /** What the last run gave; null until it is done. */
  result: Result | null = null
  private current: object | null = null
  private readonly send: (input: Input) => Promise<Result>
  private readonly events: CommandEvents<Input, Result>

  constructor(send: (input: Input) => Promise<Result>, events: CommandEvents<Input, Result> = {}) {
    this.send = send
    this.events = events
    makeObservable(this, {
      isRunning: observable,
      isFailed: observable,
      result: observableRef,
    })
  }

  /** Carries it out; a second press while it runs is the same command. */
  readonly run = async (input: Input) => {
    if (this.isRunning) return
    const own = {}
    this.current = own
    this.settle({ isRunning: true })
    let answer: { result: Result } | null = null
    try {
      answer = { result: await this.send(input) }
    } catch {
      // `isFailed` tells it.
    }
    runInAction(() => {
      if (answer) this.events.onDone?.(answer.result, input)
      else this.events.onFailed?.(input)
      if (this.current === own) this.settle(answer ? { result: answer.result } : { isFailed: true })
    })
  }

  /** Forgets how the last run went; one that still runs ends without telling anything here. */
  readonly reset = () => {
    this.current = null
    this.settle({})
  }

  private settle({
    isRunning = false,
    isFailed = false,
    result = null,
  }: Partial<Pick<this, 'isRunning' | 'isFailed' | 'result'>>) {
    runInAction(() => {
      this.isRunning = isRunning
      this.isFailed = isFailed
      this.result = result
    })
  }
}
