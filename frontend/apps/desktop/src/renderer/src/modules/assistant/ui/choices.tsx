import type { AskedChoice } from '@steady/stores/assistant'
import { Button } from '@/shared/ui/button'
import { ReplyText } from './reply-text'

type ChoicesProps = {
  asked: AskedChoice
  /** What the answer says before the question: the model may have asked there already. */
  before: string
  /** Sends a choice as the next message; null once there is one, or while nothing can be sent at all. */
  onChoose: ((option: string) => void) | null
  isReady: boolean
}

/** A question of the Assistant with answers to press. Another answer is typed as any message. */
export const Choices = ({
  asked: { question, options },
  before,
  onChoose,
  isReady,
}: ChoicesProps) => (
  <>
    {!before.includes(question) && <ReplyText text={question} />}
    {onChoose && (
      <div role="group" aria-label={question} className="assistant-choices">
        {options.map((option) => (
          <Button
            key={option}
            type="button"
            size="sm"
            variant="secondary"
            disabled={!isReady}
            onClick={() => onChoose(option)}
          >
            {option}
          </Button>
        ))}
      </div>
    )}
  </>
)
