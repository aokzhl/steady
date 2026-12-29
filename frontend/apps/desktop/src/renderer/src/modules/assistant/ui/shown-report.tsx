import { observer } from 'mobx-react-lite'
import type { ShownResult } from '@steady/stores/assistant'
import { reportDaysTitle } from '@steady/task-sync/time-report'
import { useSpace } from '@/modules/space'

type ShownReportProps = Pick<Extract<ShownResult, { kind: 'report' }>, 'report'>

/** The time the Assistant has counted: the whole of it and the rows, each beside the longest one. */
export const ShownReport = observer(function ShownReport({ report }: ShownReportProps) {
  const { today } = useSpace()
  const { from, through, time, rows, more } = report
  const title = 'Фокус, ' + reportDaysTitle(from, through, today)
  const longest = Math.max(...rows.map(({ seconds }) => seconds))
  return (
    <section className="assistant-card" aria-label={title}>
      <header>
        <b>{title}</b>
        <small>{time}</small>
      </header>
      <ul className="assistant-bars">
        {rows.map((row, index) => (
          <li key={index}>
            <span>{row.title}</span>
            <b>{row.time}</b>
            <i style={{ width: `${(row.seconds / longest) * 100}%` }} />
          </li>
        ))}
      </ul>
      {more > 0 && <footer className="assistant-muted">Ещё строк: {more}. Все – в «Отчёте»</footer>}
    </section>
  )
})
