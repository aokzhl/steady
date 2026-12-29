import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import type {
  ProposalAnswer,
  ProposalResult,
  ProposalState,
  ProposedChange,
  ShownChanges,
} from '../model/proposal.ts'
import { refusalOf } from '../model/task-refusal.ts'
import type { CatalogWrites } from './proposed-catalog.ts'
import type { TaskWrites } from './proposed-edits.ts'
import type { RepeatWrites } from './proposed-repeat.ts'

/** The decisions about the Proposals with what their cards show, as `openProposals` keeps them for its parts. */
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

/** What came of a check of what the model asks: the card, or what is wrong. */
export type Checked = { shown: ProposedChange | null; problems: string[] }
export const wrong = (...problems: string[]): Checked => ({ shown: null, problems })

/** Whether this device has applied a Proposal: only then what its card shows is what was there before. */
export const isAppliedHere = async (
  { stored }: Pick<Decisions, 'stored'>,
  tx: Pick<Transaction, 'getOptional'>,
  proposal: string,
) => (await stored(tx, proposal))?.result?.status === 'applied'

/** Thrown to leave a transaction as it was, with the answer to the user. */
export class Refused extends Error {
  readonly answer: ProposalAnswer
  constructor(answer: ProposalAnswer) {
    super('Refused')
    this.answer = answer
  }
}

/** Carries out what `run` does for each one in turn; what refuses one of several is told with its title. */
export async function forEach<One extends { title: string }>(
  all: readonly One[],
  run: (one: One) => Promise<unknown>,
) {
  const told = ({ title }: One, problem: string) =>
    new Refused({ problem: all.length > 1 ? `«${title}»: ${problem}` : problem })
  for (const one of all)
    try {
      await run(one)
    } catch (error) {
      if (error instanceof Refused) {
        const { answer } = error
        throw 'problem' in answer ? told(one, answer.problem) : error
      }
      const problem = refusalOf(error)
      throw problem === null ? error : told(one, problem)
    }
}

/** What the commands of a space write in the transaction of a decision, for the Proposals. */
export type SpaceWrites = TaskWrites & CatalogWrites & RepeatWrites
/** Runs a transaction that may change tasks and end the session. */
export type WriteInTurn = <T>(
  command: (tx: Transaction, writes: SpaceWrites) => Promise<T>,
) => Promise<T>
export type StateOf = (tx: Transaction) => Promise<ProposalState>

/** Carries out the decisions about changes of what is there. `stale` tells why a card is not what there is. */
export function openDeciding(
  { stored, shownOf, decide }: Decisions,
  writeInTurn: WriteInTurn,
  stale: string,
) {
  /** Runs the transaction of a decision: nothing is written unless all of it is. */
  async function decided(run: Parameters<typeof writeInTurn<ProposalAnswer>>[0]) {
    try {
      return await writeInTurn(run)
    } catch (error) {
      if (error instanceof Refused) return error.answer
      const problem = refusalOf(error)
      if (problem === null) throw error
      return { problem }
    }
  }
  return {
    /** Applies what is still as the card shows it, unless the Proposal is decided already. */
    applying: <Kind extends keyof ShownChanges>(
      proposal: string,
      kind: Kind,
      carryOut: (
        tx: Transaction,
        shown: ShownChanges[Kind],
        writes: SpaceWrites,
      ) => Promise<ProposalResult>,
    ) =>
      decided(async (tx, writes) => {
        const own = await stored(tx, proposal)
        if (own?.result) return { state: own }
        const shown = await shownOf(tx, proposal, kind)
        if (!shown) return { stale }
        const result = await carryOut(tx, shown, writes)
        return { state: await decide(tx, proposal, result) }
      }),
    /** Takes back what is still as the Proposal has left it, and it waits for the user again. */
    undoing: <Applied extends ProposalResult>(
      proposal: string,
      stateOf: StateOf,
      takeBack: (tx: Transaction, result: Applied, writes: SpaceWrites) => Promise<void>,
    ) =>
      decided(async (tx, writes) => {
        const state = await stateOf(tx)
        if (state.result?.status !== 'applied') return { state }
        await takeBack(tx, state.result as Applied, writes)
        return { state: await decide(tx, proposal, null) }
      }),
  }
}
