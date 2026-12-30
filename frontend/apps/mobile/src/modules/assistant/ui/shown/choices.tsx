import type { AskedChoice } from '@steady/stores/assistant'
import { View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { ReplyText } from '../reply-text'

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
      <View testID="choices" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map((option) => (
          <Action
            key={option}
            label={option}
            variant="secondary"
            disabled={!isReady}
            onPress={() => onChoose(option)}
          />
        ))}
      </View>
    )}
  </>
)
