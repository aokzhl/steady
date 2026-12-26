import { useEffect, useState } from 'react'
import { CloudUpload } from 'lucide-react'
import { deliveryNote } from '@steady/task-sync/delivery-note'
import { resultsQueueLabel } from '@steady/task-sync/time-results'
import { sendNow, watchResultsQueue, type ResultsQueue, type TimeResult } from '@/shared/api'
import { Button } from '@/shared/ui/button'

/** What a line tells about a result on its way to Focus; nothing once it is there. */
export const ResultDeliveryNote = ({ delivery }: Pick<TimeResult, 'delivery'>) => {
  const note = deliveryNote(delivery)
  if (note === null) return null
  return (
    <span className={delivery.state === 'rejected' ? 'text-destructive' : undefined}>
      {' · ' + note}
    </span>
  )
}

type ResultsWaitingProps = {
  scope: string
  /** A new opening of the space watches them anew. */
  opening: number
  /** Opens the sign-in the results wait for; null where it is already open. */
  onSignIn: (() => void) | null
}

/** «2 результата ожидают отправки · Повторить», live; nothing while none do, and for a guest. */
export const ResultsWaiting = ({ scope, opening, onSignIn }: ResultsWaitingProps) => {
  const [queue, setQueue] = useState<ResultsQueue | null>(null)
  useEffect(() => watchResultsQueue(scope, setQueue), [scope, opening])
  return (
    queue && (
      <ResultsQueueLine
        queue={queue}
        // A space closed meanwhile sends them as it opens again.
        onSend={() => void sendNow(scope).catch(() => {})}
        onSignIn={onSignIn}
      />
    )
  )
}

export const ResultsQueueLine = ({
  queue,
  onSend,
  onSignIn,
}: Pick<ResultsWaitingProps, 'onSignIn'> & { queue: ResultsQueue; onSend: () => void }) => {
  const label = resultsQueueLabel(queue)
  if (label === null) return null
  const action = queue.signInRequired
    ? onSignIn && { name: 'Войти', run: onSignIn }
    : { name: 'Повторить', run: onSend }
  return (
    <div className="results-waiting">
      <CloudUpload aria-hidden />
      <span role="status">{label}</span>
      {action && (
        <Button type="button" variant="ghost" size="xs" onClick={action.run}>
          {action.name}
        </Button>
      )}
    </div>
  )
}
