import { goesTooWords, type CardStatus, type ProposedTaskItem } from '@steady/stores/assistant'
import { plannedLabel } from '@steady/task-sync/proposal'
import { observer } from 'mobx-react-lite'
import { useRef } from 'react'
import { useSpace } from '@/modules/space'
import { useAssistant } from '../assistant-provider'
import { RowMeta, RowProject, RowRepeat, RowValue } from './card-row'
import { ChangeCard, type ProposalCardProps } from './change-card'
import { shownTasks, TaskRow } from './task-row'

/** «Удаление»: the tasks that go, and what goes with them. */
export const DeletionCard = observer(function DeletionCard(props: ProposalCardProps) {
  const { proposal } = props
  const { desk } = useAssistant()
  const isAsking = useRef(false)
  /** As in the details, the deletion of the task of the session asks whether to stop it. */
  async function apply() {
    if (!desk || isAsking.current) return
    isAsking.current = true
    const deleted = proposal.tasks.filter((item) => proposal.chosen.includes(item))
    const stopSession = await desk.stopsSession(
      deleted.map(({ task: { task, parent } }) => ({ taskId: task, isSubtask: parent !== null })),
    )
    isAsking.current = false
    if (stopSession !== null) proposal.apply({ stopSession })
  }
  return (
    <ChangeCard {...props} onApply={() => void apply()}>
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
