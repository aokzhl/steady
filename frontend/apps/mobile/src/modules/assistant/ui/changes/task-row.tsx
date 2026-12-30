import type { CardStatus, Proposal, ProposedTaskItem } from '@steady/stores/assistant'
import { pathLabel } from '@steady/task-sync/subtask'
import { observer } from 'mobx-react-lite'
import type { PropsWithChildren } from 'react'
import { CardRow, RowProblem, RowTitle, TurnedTitle } from './card-row'

// The rows of the cards that are of tasks which are there already.

/** The tasks of a card: all of them until it is decided, then the chosen ones. */
export function shownTasks({ tasks }: Proposal, status: CardStatus) {
  const chosen = tasks.filter(({ isChosen }) => isChosen)
  // With nothing chosen a declined card still tells what was proposed.
  return status === 'pending' || chosen.length === 0 ? tasks : chosen
}

type TaskRowProps = PropsWithChildren<{
  item: ProposedTaskItem
  /** How the card shows it. */
  status: CardStatus
  /** The title it gets; undefined when it stays. */
  renamed?: string | undefined
}>

/** A task in a card: whether it is chosen, its title, what the card tells of it and what is in the way. */
export const TaskRow = observer(function TaskRow({
  item,
  status,
  renamed,
  children,
}: TaskRowProps) {
  const { task, isChosen, isOffered, change } = item
  const { title, before, problem } = task
  const parent = task.parent === null ? null : { title: task.parent }
  const path = pathLabel({ parent, title: '' })
  const chosen = {
    ...{ isChosen, title: path + title, disabled: !isOffered },
    onChange: (isChosen: boolean) => change({ isChosen }),
  }
  return (
    <CardRow chosen={status === 'pending' ? chosen : null}>
      {renamed === undefined || before === null ? (
        <RowTitle>{path + title}</RowTitle>
      ) : (
        <TurnedTitle path={path} was={title} now={renamed} />
      )}
      {children}
      {status !== 'applied' && problem !== null && <RowProblem>{problem}</RowProblem>}
    </CardRow>
  )
})
