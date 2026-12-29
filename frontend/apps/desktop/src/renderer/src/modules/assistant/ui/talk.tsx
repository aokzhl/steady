import { useEffect, useLayoutEffect, useRef } from 'react'
import { CircleAlert, Sparkles } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Activity, AssistantChat, Turn } from '@steady/stores/assistant'
import { Button } from '@/shared/ui/button'
import { answerOrder, type AnswerPart } from '../model/answer-order'
import { examples } from '../model/examples'
import { functionWords } from '../model/function-words'
import { Choices } from './choices'
import { ProposalCard } from './proposal-card'
import { ReplyText } from './reply-text'
import { ShownNotes } from './shown-notes'
import { ShownReport } from './shown-report'
import { ShownTasks } from './shown-tasks'

/** While it writes, the words tell so themselves. */
const activities: Record<Activity, string | null> = {
  thinking: 'Думаю…',
  writing: null,
  reconnecting: 'Восстанавливаю связь…',
  stopping: 'Останавливаю…',
}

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
  useEffect(() => {
    // A card reads its tasks by itself, after the talk is drawn.
    const grown = new MutationObserver(() => {
      const { current } = region
      if (current && follows.current) current.scrollTop = current.scrollHeight
    })
    grown.observe(region.current!, { childList: true, subtree: true })
    return () => grown.disconnect()
  }, [])
  const doing = activity && (functionWords(chat.calling) ?? activities[activity])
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
          chat={chat}
          isLast={index === turns.length - 1}
          onOpenSession={onOpenSession}
          onRetry={index === turns.length - 1 && !isReadOnly ? chat.retry : null}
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
    chat: AssistantChat
    isLast: boolean
    /** Null for any turn but the last one. */
    onRetry: (() => void) | null
  }

const wordsBefore = ({ parts }: NonNullable<Turn['answer']>, index: number) =>
  parts
    .slice(0, index)
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')

type AnswerProps = Pick<TurnViewProps, 'chat' | 'isLast' | 'onOpenSession'> & {
  answer: NonNullable<Turn['answer']>
}

/** The words of an answer with its cards and questions. */
const Answer = observer(function Answer({ answer, chat, isLast, onOpenSession }: AnswerProps) {
  const { isReadOnly } = chat
  const { parts } = answer
  const shownIn = (part: (typeof parts)[number]) =>
    'toolCallId' in part ? chat.shown(answer.id, part.toolCallId) : null
  /** A card that follows has a question of its own. */
  const hasCardAfter = (index: number) =>
    parts.slice(index + 1).some((part) => 'toolCallId' in part)
  const kinds = parts.map((part): AnswerPart => {
    // An empty one says nothing yet.
    if (part.type === 'text') return part.text.trim() === '' ? 'other' : 'text'
    return shownIn(part)?.kind === 'report' ? 'report' : 'other'
  })
  return answerOrder(kinds, isLast && chat.activity !== null).map((index) => {
    const part = parts[index]!
    if (part.type === 'text') return part.text !== '' && <ReplyText key={index} text={part.text} />
    if (!('toolCallId' in part)) return null
    const proposal = chat.proposal(answer.id, part.toolCallId)
    if (proposal)
      return (
        <ProposalCard
          key={index}
          proposal={proposal}
          isReadOnly={isReadOnly}
          onOpenSession={onOpenSession}
        />
      )
    const shown = shownIn(part)
    if (shown?.kind === 'tasks')
      return (
        <ShownTasks
          key={index}
          shown={shown}
          watchTasks={chat.watchTasks}
          onAsk={isLast && !isReadOnly && !hasCardAfter(index) ? chat.send : null}
          isReady={isLast && chat.isReady}
        />
      )
    if (shown?.kind === 'notes')
      return <ShownNotes key={index} shown={shown} watchTasks={chat.watchTasks} />
    if (shown?.kind === 'report') return <ShownReport key={index} report={shown.report} />
    return (
      shown && (
        <Choices
          key={index}
          asked={shown}
          before={wordsBefore(answer, index)}
          onChoose={isLast && !isReadOnly ? chat.send : null}
          isReady={isLast && chat.isReady}
        />
      )
    )
  })
})

/** A message with the answer to it. Only the turn that is written now is drawn with each word. */
const TurnView = observer(function TurnView({
  asked,
  answer,
  ending,
  isApplied,
  chat,
  isLast,
  onOpenSession,
  onRetry,
}: TurnViewProps) {
  // Only the last turn waits for anything: the others are not drawn again as the chat goes on.
  const canRetry = isLast && chat.isReady
  return (
    <article>
      <div className="assistant-asked">
        {asked.parts.map((part) => (part.type === 'text' ? part.text : ''))}
      </div>
      {answer && (
        <Answer answer={answer} chat={chat} isLast={isLast} onOpenSession={onOpenSession} />
      )}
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
