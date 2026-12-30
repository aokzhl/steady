import type { ProposedChange } from '@steady/task-sync'
import { observer } from 'mobx-react-lite'
import type { ComponentType } from 'react'
import { CatalogCard } from './changes/catalog-card'
import type { ProposalCardProps } from './changes/change-card'
import { DeletionCard } from './changes/deletion-card'
import { EditsCard } from './changes/edits-card'
import { NewTasksCard } from './changes/new-tasks-card'
import { RepeatCard } from './changes/repeat-card'
import { SettingsCard } from './changes/settings-card'
import { SubtasksCard } from './changes/subtasks-card'
import { TimerCard } from './changes/timer-card'

const cards: Record<ProposedChange['kind'], ComponentType<ProposalCardProps>> = {
  create: NewTasksCard,
  edit: EditsCard,
  subtasks: SubtasksCard,
  delete: DeletionCard,
  timer: TimerCard,
  settings: SettingsCard,
  catalog: CatalogCard,
  repeat: RepeatCard,
}

/** A change that the Assistant proposes: each kind has a card of its own, in the common `ChangeCard`. */
export const ProposalCard = observer(function ProposalCard(props: ProposalCardProps) {
  const Card = cards[props.proposal.change.kind]
  return <Card {...props} />
})
