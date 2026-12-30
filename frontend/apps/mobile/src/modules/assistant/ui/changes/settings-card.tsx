import { settingsRows } from '@steady/task-sync/proposal'
import { observer } from 'mobx-react-lite'
import { ChangeCard, type ProposalCardProps } from './change-card'
import { ChangedRows } from './changed-rows'

/** The profile, the theme of this phone and the pomodoro, each «было → стало». */
export const SettingsCard = observer(function SettingsCard(props: ProposalCardProps) {
  const { change } = props.proposal
  if (change.kind !== 'settings') return null
  return <ChangeCard {...props}>{() => <ChangedRows rows={settingsRows(change)} />}</ChangeCard>
})
