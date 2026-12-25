import { refusalOf } from '@steady/task-sync/task-refusal'
import { makeObservable, observable, observableRef, runInAction } from 'mobx'

/**
 * A command of one screen or sheet: whether it runs, and why the last one was not carried out. That goes
 * with its screen, unlike the problems of the stores, which every screen would tell.
 */
export class Command<Args extends readonly unknown[], Result = unknown> {
  isRunning = false
  /** What the last one was asked with, and the words of the space if it refused it; null once it is done. */
  failed: { args: Args; refusal: string | null } | null = null
  private last = 0
  private readonly send: (...args: Args) => Promise<Result>

  /** `send` rejects if the command is not carried out. */
  constructor(send: (...args: Args) => Promise<Result>) {
    this.send = send
    makeObservable(this, { isRunning: observable, failed: observableRef })
  }

  /** The result; null once `failed` tells why there is none. */
  readonly run = async (...args: Args): Promise<{ result: Result } | null> => {
    const own = ++this.last
    // An answer to an earlier one says nothing about the last one.
    const settle = (failed: typeof this.failed) =>
      runInAction(() => {
        if (own !== this.last) return
        this.isRunning = false
        this.failed = failed
      })
    runInAction(() => {
      this.isRunning = true
      this.failed = null
    })
    try {
      const result = await this.send(...args)
      settle(null)
      return { result }
    } catch (error) {
      settle({ args, refusal: refusalOf(error) })
      return null
    }
  }

  /** Forgets why the last one failed, as once the user corrects what it was asked with. */
  readonly forget = () => runInAction(() => (this.failed = null))
}
