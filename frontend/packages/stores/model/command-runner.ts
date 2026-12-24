import { refusalOf } from '@steady/task-sync/task-refusal'
import { observable, runInAction } from 'mobx'

/** Why a command was not carried out, for the user, and of which record it was. */
export type Problem = {
  id: string
  text: string
  /** Whether the space refused it: another try would be refused as well. */
  refused: boolean
}

type Command<Result> = {
  /** What it changes: a failure is told until another command of the same kind begins. */
  kind: string
  /** The record it is of. */
  id: string
  /** What to tell once it failed, unless the space says itself why it refused. */
  failure: string
  send: () => Promise<Result>
}

/** Runs the commands on the records of a store. The change a command makes arrives with the next list. */
export class CommandRunner {
  private readonly problems = observable.map<string, Problem>({}, { deep: false })
  private readonly last = new Map<string, number>()

  /** Why the last command of `kind` was not carried out. */
  problem(kind: string): Problem | null {
    return this.problems.get(kind) ?? null
  }

  /** The result of the command, or null once `problem` tells why there is none. */
  async run<Result>({ kind, id, failure, send }: Command<Result>) {
    const own = (this.last.get(kind) ?? 0) + 1
    this.last.set(kind, own)
    runInAction(() => this.problems.delete(kind))
    try {
      return { result: await send() }
    } catch (error) {
      const refusal = refusalOf(error)
      if (own === this.last.get(kind))
        runInAction(() =>
          this.problems.set(kind, { id, text: refusal ?? failure, refused: refusal !== null }),
        )
      return null
    }
  }
}
