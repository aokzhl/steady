import {
  answerOrder,
  type AnswerPart,
  type AssistantChat,
  type Turn,
} from '@steady/stores/assistant'
import { observer } from 'mobx-react-lite'
import { ProposalCard } from './proposal-card'
import { ReplyText } from './reply-text'
import { ShownCard } from './shown-card'

type AnswerProps = {
  chat: AssistantChat
  answer: NonNullable<Turn['answer']>
  isLast: boolean
}

/** The words of an answer with its cards and questions, as the Mac orders them. */
export const Answer = observer(function Answer({ chat, answer, isLast }: AnswerProps) {
  const { parts } = answer
  const shownIn = (part: (typeof parts)[number]) =>
    'toolCallId' in part ? chat.shown(answer.id, part.toolCallId) : null
  const wordsBefore = (index: number) =>
    parts
      .slice(0, index)
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('')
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
      return <ProposalCard key={index} proposal={proposal} isReadOnly={chat.isReadOnly} />
    const shown = shownIn(part)
    return (
      shown && (
        <ShownCard
          key={index}
          {...{ chat, shown, isLast }}
          before={wordsBefore(index)}
          hasCardAfter={hasCardAfter(index)}
        />
      )
    )
  })
})
