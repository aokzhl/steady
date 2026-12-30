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
export function takenInCard(
  { entries }: Pick<Proposal, 'entries'>,
  labels: readonly Pick<TaskLabel, 'id' | 'name'>[],
): readonly (string | null)[] {
  const changes = entries.map(({ entry: { id, action }, name, isChosen, isOffered }) => ({
    ...{ id, action, name, isChosen: isChosen && isOffered },
  }))
  return takenNames(changes, labels).map((taken, index) =>
    changes[index]!.isChosen ? taken : null,
  )
}

/** The rows that a card has as it stands: all of them until it is decided. */
function shownOf<Row extends { isChosen: boolean; isOffered: boolean }>(
  rows: readonly Row[],
  status: CardStatus,
) {
  if (status === 'pending') return rows
  const chosen = rows.filter(({ isChosen }) => isChosen)
  if (status === 'applied') return chosen.filter(({ isOffered }) => isOffered)
  // With nothing chosen a declined card still tells what was proposed.
  return chosen.length > 0 ? chosen : rows
}

/** The changes of projects and labels that a card shows. */
export const shownEntries = ({ entries }: Pick<Proposal, 'entries'>, status: CardStatus) =>
  shownOf(entries, status)

/** The tasks that a card changes or deletes, as it shows them. */
export const shownTasks = ({ tasks }: Pick<Proposal, 'tasks'>, status: CardStatus) =>
  shownOf(tasks, status)
