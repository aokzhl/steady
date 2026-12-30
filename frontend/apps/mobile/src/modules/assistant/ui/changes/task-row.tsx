import type { CardStatus, Proposal, ProposedTaskItem } from '@steady/stores/assistant'
import { pathLabel } from '@steady/task-sync/subtask'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import { observer } from 'mobx-react-lite'
import type { PropsWithChildren } from 'react'
import { Text, View } from 'react-native'
import { useColors } from '@/shared/ui/theme'
import { CardRow, RowTitle } from './card-row'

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
      <RowTitle>
        {path}
        {renamed === undefined || before === null ? title : <NewTitle was={title} now={renamed} />}
      </RowTitle>
      {children}
      {status !== 'applied' && problem !== null && <RowProblem>{problem}</RowProblem>}
    </CardRow>
  )
})

const NewTitle = ({ was, now }: { was: string; now: string }) => {
  const past = { color: useColors()['muted-foreground'], fontWeight: '400' as const }
  return (
    <>
      <Text style={{ ...past, textDecorationLine: 'line-through' }}>{was}</Text>
      <Text style={past}>{' → '}</Text>
      {now}
    </>
  )
}

/** Why nothing can be done with a task. */
const RowProblem = ({ children }: { children: string }) => {
  const colors = useColors()
  return (
    <View style={{ flexDirection: 'row', gap: 5, marginTop: 3 }}>
      <CircleAlert size={12} color={colors['priority-medium']} style={{ marginTop: 3 }} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 12, lineHeight: 17 }}>
        {children}
      </Text>
    </View>
  )
}
