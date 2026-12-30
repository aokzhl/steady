import type { AssistantChat, AskedChoice, ShownResult } from '@steady/stores/assistant'

type ShownCardProps = {
  chat: AssistantChat
  /** What a function of the answer shows: tasks, a report, notes or a question with choices. */
  shown: ShownResult | AskedChoice
  /** What the answer says before it: the model may have asked its question there already. */
  before: string
  isLast: boolean
}

/** The card of a function that has been carried out: #363 draws it. */
export const ShownCard = (_props: ShownCardProps) => null
