import type { AssistantChat, AskedChoice, ShownResult } from '@steady/stores/assistant'
import { observer } from 'mobx-react-lite'
import { Choices } from './shown/choices'
import { ShownNotes } from './shown/shown-notes'
import { ShownReport } from './shown/shown-report'
import { ShownTasks } from './shown/shown-tasks'

type ShownCardProps = {
  chat: AssistantChat
  /** What a function of the answer shows: tasks, a report, notes or a question with choices. */
  shown: ShownResult | AskedChoice
  /** What the answer says before it: the model may have asked its question there already. */
  before: string
  /** Whether another card of the answer follows, with a question of its own. */
  hasCardAfter: boolean
  isLast: boolean
}

/** The card of a function that has been carried out, or its question. */
export const ShownCard = observer(function ShownCard({
  chat,
  shown,
  before,
  hasCardAfter,
  isLast,
}: ShownCardProps) {
  const { watchTasks } = chat
  const onAsk = isLast && !chat.isReadOnly ? chat.send : null
  const isReady = isLast && chat.isReady
  if (shown.kind === 'tasks')
    return <ShownTasks {...{ shown, watchTasks, isReady }} onAsk={hasCardAfter ? null : onAsk} />
  if (shown.kind === 'notes') return <ShownNotes shown={shown} watchTasks={watchTasks} />
  if (shown.kind === 'report') return <ShownReport report={shown.report} />
  return <Choices asked={shown} before={before} onChoose={onAsk} isReady={isReady} />
})
