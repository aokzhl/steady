import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import type {
  ProposalResult,
  ProposalState,
  ProposedChange,
  ShownChanges,
} from '../model/proposal.ts'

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
