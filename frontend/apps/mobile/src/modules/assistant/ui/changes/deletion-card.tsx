import {
  goesTooWords,
  shownTasks,
  type CardStatus,
  type ProposedTaskItem,
} from '@steady/stores/assistant'
import { plannedLabel } from '@steady/task-sync/proposal'
import { observer } from 'mobx-react-lite'
import { useSpace } from '@/modules/space'
import { useCommand } from '@/shared/lib/use-command'
import { useAssistant } from '../assistant-provider'
import { RowMeta, RowProject, RowRepeat, RowValue } from './card-row'
import { ChangeCard, type ProposalCardProps } from './change-card'
import { TaskRow } from './task-row'

/** «Удаление»: the tasks that go, and what goes with them. */
export const DeletionCard = observer(function DeletionCard(props: ProposalCardProps) {
  const { proposal } = props
  const { desk } = useAssistant()
  /** As in the details, the deletion of the task of the session asks whether to stop it. */
  const asking = useCommand(
    async () => {
      const deleted = proposal.tasks.filter((item) => proposal.chosen.includes(item))
      const named = deleted.map(({ task: { task, parent } }) => ({
        ...{ taskId: task, isSubtask: parent !== null },
      }))
      return desk ? desk.stopsSession(named) : null
    },
    {
      onDone(stopSession) {
        if (stopSession !== null) proposal.apply({ stopSession })
      },
    },
  )
  return (
    <ChangeCard {...props} onApply={() => void asking.run()}>
      {(status) =>
        shownTasks(proposal, status).map((item) => (
          <DeletedTask key={item.task.task} item={item} status={status} />
        ))
      }
    </ChangeCard>
  )
})

const DeletedTask = observer(function DeletedTask(props: {
  item: ProposedTaskItem
  status: CardStatus
}) {
  const { today } = useSpace()
  const { before } = props.item.task
  const goesToo = before && goesTooWords(before)
  return (
    <TaskRow {...props}>
      {before && (
        <RowMeta>
          {/* A repeat goes whole, whatever day of it comes next. */}
          {!before.repeat && <RowValue>{plannedLabel(before, today)}</RowValue>}
          <RowRepeat repeat={before.repeat} />
          <RowProject project={before.project} />
        </RowMeta>
      )}
      {goesToo && <RowValue>{goesToo}</RowValue>}
    </TaskRow>
  )
})
