import type { ActiveSession, TaskLabel } from '@steady/task-sync'
import { canUndoTimer, reverseOf, takenNames, timerProblem } from '@steady/task-sync/proposal'
import { knowsBefore } from './card-words.ts'
import type { CardStatus, Proposal } from './proposal.ts'

export type CardStanding = {
  status: CardStatus
  /** Why the card is out of date; null for any other status. */
  staleness: string | null
  /** The session a start waits for; null when nothing is in the way. */
  busy: ActiveSession | null
  canUndo: boolean
}

/**
 * How a card stands now. One of a time tool goes by the `session` of this device, which may end or stop by itself;
 * null is none. While it is undefined, as before it is read, the card goes by its decision alone.
 */
export function cardStanding(
  { change, status, staleness }: Pick<Proposal, 'change' | 'status' | 'staleness'>,
  session: ActiveSession | null | undefined,
): CardStanding {
  const standing = { status, staleness, busy: null, canUndo: knowsBefore(change) }
  if (change.kind !== 'timer') return standing
  if (session === undefined) return { ...standing, canUndo: reverseOf(change.action) !== null }
  if (status === 'applied') return { ...standing, canUndo: canUndoTimer(change, session) }
  if (status !== 'pending') return standing
  if (change.action === 'start') return { ...standing, busy: session }
  const problem = timerProblem(change, session)
  return problem === null ? standing : { ...standing, status: 'stale', staleness: problem }
}

/**
 * For each change of projects and labels in the card the one of `labels` that has its name already, null for none:
 * until it is another name, or the change is left out, nothing is applied.
 */
export const takenInCard = (
  { entries }: Pick<Proposal, 'entries'>,
  labels: readonly Pick<TaskLabel, 'id' | 'name'>[],
): readonly (string | null)[] =>
  takenNames(
    entries.map(({ entry: { id, action }, name, isChosen, isOffered }) => ({
      ...{ id, action, name, isChosen: isChosen && isOffered },
    })),
    labels,
  )
