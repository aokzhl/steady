import { useEffect, useRef } from 'react'
import { Check, CircleAlert } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Proposal } from '@steady/stores/assistant'
import { Button } from '@/shared/ui/button'
import { ProposedTasks } from './proposed-tasks'

/** The title of the card, its button and the result, by the kind of what it changes. */
const names = { create: ['Новые задачи', 'Добавить', 'Добавлено'] } as const

/** A change that the Assistant proposes: the person corrects it, applies or declines it, and takes that back. */
export const ProposalCard = observer(function ProposalCard({ proposal }: { proposal: Proposal }) {
  const { status, chosen, created, problem } = proposal
  const [title, verb, done] = names[proposal.kind]
  const card = useRef<HTMLElement>(null)
  const isPressed = useRef(false)
  /** The pressed button goes away with the decision, and the focus would go with it. */
  const keepingFocus = (decide: () => void) => () => {
    isPressed.current = true
    decide()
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
        <b>{title}</b>
        <small>{proposal.items.length}</small>
      </header>
      <ul>
        <ProposedTasks proposal={proposal} />
      </ul>
      {problem && (
        <p role="alert" className="assistant-card-problem">
          <CircleAlert aria-hidden />
          {problem}
        </p>
      )}
      {status === 'pending' && (
        <footer>
          <Button
            type="button"
            size="sm"
            disabled={!proposal.canApply}
            onClick={keepingFocus(proposal.apply)}
          >
            {verb + (chosen.length > 1 ? ' ' + chosen.length : '')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={keepingFocus(proposal.decline)}>
            Не надо
          </Button>
        </footer>
      )}
      {status === 'applied' && (
        <footer className="assistant-card-done">
          <Check aria-hidden />
          {`${done}: ${created.length}`}
          <Button type="button" size="sm" variant="ghost" onClick={keepingFocus(proposal.undo)}>
            Отменить
          </Button>
        </footer>
      )}
      {status === 'cancelled' && (
        <footer className="assistant-card-cancelled">
          {proposal.isClosedByMessage && 'Закрыто новым сообщением. '}Ничего не изменилось
        </footer>
      )}
    </section>
  )
})
