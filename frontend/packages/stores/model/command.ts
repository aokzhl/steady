import { computed, makeObservable, observable, observableRef, runInAction } from 'mobx'

type CommandOptions<Input, Result> = {
  /** Before the command is over, so whatever follows from it leaves no gap to press something in. */
  onDone?: (result: Result, input: Input) => void
  onFailed?: (input: Input) => void
  /**
   * For choices that go one over another, as a priority: each is sent, also while the one before still runs,
   * and the last of them tells how it went.
   */
  overlaps?: boolean
}

/**
 * A command of a form or of a dialog with how its last run goes: for the button that waits for it and for
 * what to tell once it failed. A command on a record is of its model instead.
 */
export class Command<Input = void, Result = void> {
  isRunning = false
  /** What the last run was asked with, and why it failed; null unless it did. */
  failure: { input: Input; error: unknown } | null = null
  /** What the last run gave; null until it is done. */
  result: Result | null = null
  private current: object | null = null
  private readonly send: (input: Input) => Promise<Result>
  private readonly options: CommandOptions<Input, Result>

  constructor(
    send: (input: Input) => Promise<Result>,
    options: CommandOptions<Input, Result> = {},
  ) {
    this.send = send
    this.options = options
    makeObservable(this, {
      isRunning: observable,
      failure: observableRef,
      isFailed: computed,
      result: observableRef,
    })
  }

  /** Whether the last run failed. */
  get isFailed() {
    return this.failure !== null
  }

  /**
   * Carries it out; a second press while it runs is the same command, unless it `overlaps`. The result of
   * this very run; null if it failed or was not another one.
   */
  readonly run = async (input: Input): Promise<{ result: Result } | null> => {
    if (this.isRunning && !this.options.overlaps) return null
    const own = {}
    this.current = own
    this.settle({ isRunning: true })
    let answer: { result: Result } | null = null
    let failure: typeof this.failure = null
    try {
      answer = { result: await this.send(input) }
    } catch (error) {
      failure = { input, error }
    }
    runInAction(() => {
      if (answer) this.options.onDone?.(answer.result, input)
      else this.options.onFailed?.(input)
      if (this.current === own) this.settle(answer ?? { failure })
    })
    return answer
  }

  /** Forgets how the last run went; one that still runs ends without telling anything here. */
  readonly reset = () => {
    this.current = null
    this.settle({})
  }

  private settle({
    isRunning = false,
    failure = null,
    result = null,
  }: Partial<Pick<this, 'isRunning' | 'failure' | 'result'>>) {
    runInAction(() => {
      this.isRunning = isRunning
      this.failure = failure
      this.result = result
    })
  }
}
