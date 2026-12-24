import { makeAutoObservable, observableRef, runInAction } from 'mobx'

/** Why a command was not carried out, for the user, and of which record it was. */
export type Problem = { id: string; text: string }

/**
 * The commands on the records of one kind. The result of one arrives with the next list; only the
 * last one tells its failure, until another begins.
 */
export class Commands {
  problem: Problem | null = null
  private last = 0

  constructor() {
    makeAutoObservable<this, 'last'>(this, { problem: observableRef, last: false, run: false })
  }

  /** Runs `send`; its result, or null once `tell` has told why it failed. */
  async run<Result>(
    id: string,
    send: () => Promise<Result>,
    tell: (error: unknown) => string,
  ): Promise<{ result: Result } | null> {
    const own = ++this.last
    runInAction(() => (this.problem = null))
    try {
      return { result: await send() }
    } catch (error) {
      if (own === this.last) runInAction(() => (this.problem = { id, text: tell(error) }))
      return null
    }
  }
}
