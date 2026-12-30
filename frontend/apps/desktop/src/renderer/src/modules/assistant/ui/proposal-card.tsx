import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert, Trash2 } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import {
  cancelledWords,
  cardAside,
  cardNames,
  cardProblem,
  cardSize,
  cardStanding,
  isDangerous,
  notesWarning,
  takenInCard,
  type CardStanding,
  type Proposal,
} from '@steady/stores/assistant'
import { useLabels, useSpace } from '@/modules/space'
import { Button } from '@/shared/ui/button'
import { useAssistant } from '../model/assistant-context'
import { ProposedCatalogRows } from './proposed-catalog'
import { ProposedSubtasks, ProposedTaskRows } from './proposed-edits'
import { RepeatBody } from './proposed-repeat'
import { ProposedTasks } from './proposed-tasks'
import { SettingsBody, TimerBody } from './proposed-tools'

/**
 * How the card stands now, see `cardStanding`. The window hears of a decision and of the session it changes apart, in
 * either order: until the next change of the session the card goes by its decision alone.
 */
function useStanding(proposal: Proposal): CardStanding {
  const { focus } = useSpace()
  /** The session as it was when the last decision came; undefined before any. */
  const [decidedAt, setDecidedAt] = useState<typeof focus.session | undefined>(undefined)
  if (proposal.isDeciding && decidedAt !== focus.session) setDecidedAt(focus.session)
  // One that was refused changes nothing, so there is nothing more to hear of.
  const isDecided = decidedAt === focus.session && proposal.problem === null
  const isAwaited = proposal.isDeciding || !focus.isKnown || isDecided
  return cardStanding(proposal, isAwaited ? undefined : (focus.session?.data ?? null))
}

type ProposalCardProps = {
  proposal: Proposal
  /** Without the consent it only shows what was proposed and decided. */
  isReadOnly: boolean
  /** Opens the task of the session. */
  onOpenSession: () => void
}

/** A change that the Assistant proposes: the person corrects it, applies or declines it, and takes that back. */
export const ProposalCard = observer(function ProposalCard({
  proposal,
  isReadOnly,
  onOpenSession,
}: ProposalCardProps) {
  const { change, chosen, notes, problem } = proposal
  const { desk } = useAssistant()
  const { staleness, busy, canUndo, ...now } = useStanding(proposal)
  // Nobody can decide about it now, so it changes nothing.
  const status = isReadOnly && proposal.isUndecided ? 'cancelled' : now.status
  const [title, verb, done] = cardNames(change)
  const size = cardSize(proposal)
  const locked = cardProblem(change)
  const aside = cardAside(change)
  const taken = takenInCard(proposal, useLabels().offered)
  const isDeletion = change.kind === 'delete'
  const deletes = isDangerous(change)
  const isTaken = proposal.entries.some(({ isChosen }, index) => isChosen && taken[index] !== null)
  const card = useRef<HTMLElement>(null)
  const isPressed = useRef(false)
  /** The pressed button goes away with the decision, and the focus would go with it. */
  const keepingFocus = (decide: () => void) => () => {
    isPressed.current = true
    decide()
  }
  /** As in the details, the deletion of the task of the session asks whether to stop it. */
  async function apply() {
    const deleted = change.kind === 'delete' ? proposal.tasks.filter((item) => item.isChosen) : []
    const stopSession = await desk?.stopsSession(
      deleted.map(({ task: { task, parent } }) => ({ taskId: task, isSubtask: parent !== null })),
    )
    if (stopSession === null) return
    keepingFocus(() => proposal.apply({ stopSession: stopSession ?? false }))()
  }
  useEffect(() => {
    if (isPressed.current) card.current?.focus({ preventScroll: true })
    isPressed.current = false
  }, [status])
  return (
    <section
      ref={card}
      tabIndex={-1}
      className="assistant-card"
      data-status={status}
      aria-label={title}
    >
      <header>
        {deletes && <Trash2 aria-hidden />}
        <b>{title}</b>
        {size !== null && <small>{size}</small>}
      </header>
      {status === 'pending' && notes.length > 0 && (
        <p className="assistant-warning">
          <CircleAlert aria-hidden />
          <span>{notesWarning(notes)}</span>
        </p>
      )}
      {change.kind === 'catalog' && (
        <ul>
          <ProposedCatalogRows proposal={proposal} status={status} taken={taken} />
        </ul>
      )}
      {change.kind === 'repeat' && <RepeatBody change={change} />}
      {size !== null && change.kind !== 'catalog' && (
        <ul>
          {change.kind === 'create' && <ProposedTasks proposal={proposal} status={status} />}
          {change.kind === 'subtasks' && <ProposedSubtasks proposal={proposal} status={status} />}
          {(change.kind === 'edit' || isDeletion) && (
            <ProposedTaskRows proposal={proposal} status={status} />
          )}
        </ul>
      )}
      {status === 'pending' && locked && (
        <p role="alert" className="assistant-card-problem">
          <CircleAlert aria-hidden />
          {locked}
        </p>
      )}
      {change.kind === 'timer' && (
        <TimerBody timer={change} busy={status === 'pending' ? busy : null} />
      )}
      {change.kind === 'settings' && <SettingsBody settings={change} />}
      {problem && (status !== 'stale' || proposal.staleness !== null) && (
        <p role="alert" className="assistant-card-problem">
          <CircleAlert aria-hidden />
          {problem}
        </p>
      )}
      {status === 'pending' && (
        <footer>
          {!busy && (
            <Button
              type="button"
              size="sm"
              variant={deletes ? 'destructive' : 'default'}
              disabled={!proposal.canApply || isTaken}
              onClick={isDeletion ? () => void apply() : keepingFocus(proposal.apply)}
            >
              {verb + (chosen.length > 1 ? ' ' + chosen.length : '')}
            </Button>
          )}
          {busy?.owner && (
            <Button type="button" size="sm" variant="secondary" onClick={onOpenSession}>
              К текущей задаче
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={keepingFocus(proposal.decline)}>
            Не надо
          </Button>
          {aside !== null && <small>{aside}</small>}
        </footer>
      )}
      {status === 'applied' && (
        <footer className="assistant-card-done">
          <Check aria-hidden />
          {size === null ? done : `${done}: ${proposal.appliedCount}`}
          {!isReadOnly && canUndo && (
            <Button type="button" size="sm" variant="ghost" onClick={keepingFocus(proposal.undo)}>
              Отменить
            </Button>
          )}
        </footer>
      )}
      {status === 'stale' && (
        <footer className="assistant-card-stale">
          <CircleAlert aria-hidden />
          <span>{staleness}</span>
          {proposal.staleness !== null && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={keepingFocus(proposal.refresh)}
            >
              Обновить
            </Button>
          )}
        </footer>
      )}
      {status === 'cancelled' && (
        <footer className="assistant-card-cancelled">{cancelledWords(proposal)}</footer>
      )}
    </section>
  )
})
