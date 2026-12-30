import type { CardStatus, Proposal, ProposedSubtask } from '@steady/stores/assistant'
import { observer } from 'mobx-react-lite'
import { CardRow, RowTitle, TypedTitle } from './card-row'
import { ChangeCard, type ProposalCardProps } from './change-card'

/** «Подзадачи»: the steps of a task, to correct while they wait. */
export const SubtasksCard = (props: ProposalCardProps) => (
  <ChangeCard {...props}>
    {(status) => <Subtasks proposal={props.proposal} status={status} />}
  </ChangeCard>
)

type SubtasksProps = { proposal: Proposal; status: CardStatus }

const Subtasks = observer(function Subtasks({ proposal, status }: SubtasksProps) {
  const { subtasks, chosen, added } = proposal
  if (status === 'pending')
    return subtasks.map((subtask, index) => <OfferedSubtask key={index} subtask={subtask} />)
  const read = status === 'applied' ? added : subtasks.filter((each) => chosen.includes(each))
  return read.map(({ title }, index) => (
    <CardRow key={index}>
      <RowTitle>{title}</RowTitle>
    </CardRow>
  ))
})

const OfferedSubtask = observer(function OfferedSubtask({ subtask }: { subtask: ProposedSubtask }) {
  const { isChosen, title, change } = subtask
  return (
    <CardRow isLine chosen={{ isChosen, title, onChange: (isChosen) => change({ isChosen }) }}>
      <TypedTitle value={title} maxLength={500} onChange={(title) => change({ title })} />
    </CardRow>
  )
})
