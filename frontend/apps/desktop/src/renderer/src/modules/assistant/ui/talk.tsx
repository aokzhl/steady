import { useLayoutEffect, useRef } from 'react'
import { CircleAlert, Sparkles } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Activity, AssistantChat, Turn } from '@steady/stores/assistant'
import { Button } from '@/shared/ui/button'
import { ProposalCard } from './proposal-card'
import { ReplyText } from './reply-text'

/** While it writes, the words tell so themselves. */
const activities: Record<Activity, string | null> = {
  thinking: 'Думаю…',
  writing: null,
  reconnecting: 'Восстанавливаю связь…',
  stopping: 'Останавливаю…',
}

const examples = [
  'Завтра врач в 10, к среде собрать документы: паспорт и справка, по понедельникам зал',
  'Перенеси всё просроченное на понедельник',
  'Где я писал про страховку машины?',
  'Что я не успел на этой неделе?',
]

/** How far from the end, in px, the user still counts as reading it. */
const nearEnd = 48

type TalkProps = {
  chat: AssistantChat
  /** Opens the task of the session of a time tool. */
  onOpenSession: () => void
}

/** The messages of the chat. It follows what is written unless the user has scrolled up to read. */
export const Talk = observer(function Talk({ chat, onOpenSession }: TalkProps) {
  const { turns, activity, isEmpty, blocked, isReadOnly } = chat
  const region = useRef<HTMLElement>(null)
  const follows = useRef(true)
  const asked = turns.at(-1)?.asked.id
  useLayoutEffect(() => {
    // One's own message is always seen.
    follows.current = true
  }, [asked])
  useLayoutEffect(() => {
    const { current } = region
    if (current && follows.current) current.scrollTop = current.scrollHeight
  })
  const doing = activity && activities[activity]
  const isOpening = !isEmpty && turns.length === 0 && blocked === null
  return (
    <section
      ref={region}
      aria-label="Разговор"
      tabIndex={-1}
      className="assistant-talk"
      onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
        follows.current = scrollHeight - scrollTop - clientHeight < nearEnd
      }}
    >
      {isEmpty && <Hello isReady={chat.isReady} onAsk={chat.send} />}
      {turns.map((turn, index) => (
        <TurnView
          key={turn.asked.id}
          {...turn}
          proposal={chat.proposal}
          isReadOnly={isReadOnly}
          onOpenSession={onOpenSession}
          onRetry={index === turns.length - 1 && !isReadOnly ? chat.retry : null}
          canRetry={chat.isReady}
        />
      ))}
      {(doing || isOpening) && (
        <p role="status" className="assistant-working">
          <Sparkles aria-hidden /> {doing ?? 'Открываю разговор…'}
        </p>
      )}
    </section>
  )
})

const Hello = ({ isReady, onAsk }: { isReady: boolean; onAsk: (text: string) => void }) => (
  <div className="assistant-hello">
    <h2>Чем помочь?</h2>
    <p>Найду, посчитаю и подготовлю изменения. Применяете их вы.</p>
    <ul>
      {examples.map((example) => (
        <li key={example}>
          <button type="button" disabled={!isReady} onClick={() => onAsk(example)}>
            {example}
          </button>
        </li>
      ))}
    </ul>
  </div>
)

type TurnViewProps = Turn &
  Pick<TalkProps, 'onOpenSession'> & {
    /** The card of a call in a message. */
    proposal: AssistantChat['proposal']
    /** Whether the cards only show what was proposed. */
    isReadOnly: boolean
    /** Null for any turn but the last one. */
    onRetry: (() => void) | null
    canRetry: boolean
  }

/** A message with the answer to it. Only the turn that is written now is drawn with each word. */
const TurnView = observer(function TurnView({
  asked,
  answer,
  ending,
  isApplied,
  proposal,
  isReadOnly,
  onOpenSession,
  onRetry,
  canRetry,
}: TurnViewProps) {
  return (
    <article>
      <div className="assistant-asked">
        {asked.parts.map((part) => (part.type === 'text' ? part.text : ''))}
      </div>
      {answer?.parts.map((part, index) => {
        if (part.type === 'text')
          return part.text !== '' && <ReplyText key={index} text={part.text} />
        const card = 'toolCallId' in part ? proposal(answer.id, part.toolCallId) : null
        return (
          card && (
            <ProposalCard
              key={card.call.call}
              proposal={card}
              isReadOnly={isReadOnly}
              onOpenSession={onOpenSession}
            />
          )
        )
      })}
      {ending === 'stopped' && (
        <p className="assistant-muted">
          Остановлено
          {onRetry && (
            <Button type="button" variant="ghost" size="xs" disabled={!canRetry} onClick={onRetry}>
              Повторить
            </Button>
          )}
        </p>
      )}
      {ending === 'interrupted' &&
        (onRetry ? (
          <div role="alert" className="assistant-error">
            <CircleAlert aria-hidden />
            <span>
              {isApplied
                ? 'Ответ оборвался. Применённые изменения сохранены.'
                : 'Ответ оборвался. Задачи не изменились.'}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!canRetry}
              onClick={onRetry}
            >
              Повторить
            </Button>
          </div>
        ) : (
          <p className="assistant-muted">Ответ оборвался</p>
        ))}
    </article>
  )
})
