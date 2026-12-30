import { busyWarning, cardStanding, type Proposal } from '@steady/stores/assistant'
import { planLabel } from '@steady/task-sync/time-session'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { useSpace } from '@/modules/space'
import { Action } from '@/shared/ui/action'
import { useAssistant } from '../assistant-provider'
import { CardRow, RowMeta, RowProject, RowTitle, RowValue } from './card-row'
import { ChangeCard, Warning, type ProposalCardProps } from './change-card'

/**
 * How the card stands by the session of this phone, which its buttons, a stage that ends and other screens change too.
 * The screen hears of a decision and of the session it changes apart, in either order: until the next change of the
 * session the card goes by its decision alone.
 */
function useStanding(proposal: Proposal) {
  const { focus } = useSpace()
  /** The session as it was when the last decision came; undefined before any. */
  const [decidedAt, setDecidedAt] = useState<typeof focus.session | undefined>(undefined)
  if (proposal.isDeciding && decidedAt !== focus.session) setDecidedAt(focus.session)
  // One that was refused changes nothing, so there is nothing more to hear of.
  const isDecided = decidedAt === focus.session && proposal.problem === null
  const isAwaited = proposal.isDeciding || !focus.isKnown || isDecided
  return cardStanding(proposal, isAwaited ? undefined : (focus.session?.data ?? null))
}

/** A time tool to start, pause, go on with or stop: what it is for, and the session that is in its way. */
export const TimerCard = observer(function TimerCard(props: ProposalCardProps) {
  const { change } = props.proposal
  const { openTask } = useAssistant()
  const { busy, ...standing } = useStanding(props.proposal)
  if (change.kind !== 'timer') return null
  const { task, title, project, plan } = change
  const working = busy?.owner?.occurrence
  const toSession = working !== undefined && (
    <Action
      label="К текущей задаче"
      variant="secondary"
      centered
      testID="open-session-task"
      onPress={() => openTask(working)}
    />
  )
  return (
    <ChangeCard {...props} standing={standing} instead={busy ? toSession : undefined}>
      {(status) => (
        <>
          {status === 'pending' && busy && <Warning>{busyWarning(busy)}</Warning>}
          <CardRow>
            <RowTitle>{title ?? 'Без задачи'}</RowTitle>
            {(plan || task !== null) && (
              <RowMeta>
                {plan && <RowValue>{planLabel(plan)}</RowValue>}
                {task !== null && <RowProject project={project} />}
              </RowMeta>
            )}
          </CardRow>
        </>
      )}
    </ChangeCard>
  )
})
