import type { CardStatus, ProposedTaskItem } from '@steady/stores/assistant'
import { pathLabel } from '@steady/task-sync/subtask'
import { observer } from 'mobx-react-lite'
import type { PropsWithChildren } from 'react'
import { CardRow, RowProblem, RowTitle, TurnedTitle } from './card-row'

type TaskRowProps = PropsWithChildren<{
  item: ProposedTaskItem
  /** How the card shows it. */
  status: CardStatus
  /** The title it gets; undefined when it stays. */
  renamed?: string | undefined
}>

/** A task that is there already, in a card: whether it is chosen, its title, what the card tells of it and what is in the way. */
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
      {problem !== null && <RowProblem>{problem}</RowProblem>}
    </CardRow>
  )
})
