import { CircleAlert, Clock3, Timer } from 'lucide-react'
import { dayTimeLabel, resultSpan } from '@steady/task-sync/focus-day'
import { activeTimeLabel, timeToolName } from '@steady/task-sync/time-results'
import { sessionTitle } from '@steady/task-sync/time-session'
import { Button } from '@/shared/ui/button'
import type { useFocusDay } from '../model/focus-day'
import { ResultDeliveryNote } from './result-delivery'

type FocusDayCardsProps = ReturnType<typeof useFocusDay> & {
  today: string
  /** Opens «Хронология» of today. */
  onTimeline: () => void
  onRetry: () => void
}

/** «Итог дня» and «Последние записи»: of the saved results only (Q12 (#136)). */
export const FocusDayCards = ({
  day,
  last,
  failed,
  today,
  onTimeline,
  onRetry,
}: FocusDayCardsProps) => {
  if (failed)
    return (
      <div role="alert" className="save-error focus-day-error">
        <CircleAlert aria-hidden />
        <span>Не удалось прочитать записи. Повторите попытку.</span>
        <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
          Повторить
        </Button>
      </div>
    )
  if (!day || !last) return null
  const { pomodoro, stopwatch, timer } = day.byTool
  return (
    <div className="focus-day">
      <section className="focus-day-card" aria-label="Итог дня">
        <h2>Итог дня</h2>
        <strong>{dayTimeLabel(day.seconds)}</strong>
        <ul>
          <li>
            <Timer aria-hidden /> {timeToolName('pomodoro')} <span>{dayTimeLabel(pomodoro)}</span>
          </li>
          <li>
            <Clock3 aria-hidden /> {timeToolName('stopwatch')}{' '}
            <span>{dayTimeLabel(stopwatch)}</span>
          </li>
          {timer > 0 && (
            <li>
              <Clock3 aria-hidden /> {timeToolName('timer')} <span>{dayTimeLabel(timer)}</span>
            </li>
          )}
          <li>
            Полные помодоро <span>{day.fullPomodoros}</span>
          </li>
        </ul>
      </section>
      <section className="focus-day-card" aria-label="Последние записи">
        <div className="focus-day-heading">
          <h2>Последние записи</h2>
          <Button type="button" variant="ghost" size="xs" onClick={onTimeline}>
            Хронология
          </Button>
        </div>
        {last.length === 0 ? (
          <p className="focus-day-empty">Записей пока нет. Они появятся после первой сессии.</p>
        ) : (
          <ol>
            {last.map((result) => (
              <li key={result.id}>
                <span className="truncate">{sessionTitle(result)}</span>
                <small>
                  {timeToolName(result.tool)} · {resultSpan(result, today)}
                  <ResultDeliveryNote delivery={result.delivery} />
                </small>
                <strong>{activeTimeLabel(result)}</strong>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
