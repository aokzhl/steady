import type { ReportPlace, ReportRequest, TimeReport } from '@steady/task-sync'
import { reportDays, shiftReport } from '@steady/task-sync/time-report'
import { useEffect, useState } from 'react'
import { watchSpace } from '@/modules/task-space'
import { useShownAgain } from '@/shared/lib/shown-again'

/**
 * The report of a period in the space of `owner`, live; null until it is read. While another one is read, the
 * one before stays and is `reading`; `failed` if it cannot be. `shown` tells the period and the filters the report
 * is of, the same while the days of the period go by. `stale` as in `useShownAgain`.
 */
export function useReport(
  owner: string,
  request: ReportRequest,
  opening: number,
): {
  report: TimeReport | null
  shown: string
  reading: boolean
  failed: boolean
  stale: boolean
} {
  // The labels are a new list each time, so the request is compared by what is in it.
  const asked = JSON.stringify(request)
  const of = [owner, asked, opening].join()
  const [read, setRead] = useState<{ of: string; shown: string; report: TimeReport } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const { stale, renew } = useShownAgain()
  useEffect(() => {
    const { day, ...rest } = JSON.parse(asked) as ReportRequest
    const shown = JSON.stringify([reportDays(rest.period, day).from, rest])
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchReport(
          { day, ...rest },
          (report) => {
            setRead({ of, shown, report })
            setFailure(null)
            renew()
          },
          onError,
        ),
      () => setFailure(of),
    )
  }, [owner, asked, of, renew])
  return {
    report: read?.report ?? null,
    shown: read?.shown ?? '',
    reading: read?.of !== of,
    failed: failure === of,
    stale,
  }
}

const isIn = (day: string, { from, through }: { from: string; through: string }) =>
  day >= from && day <= through

/** The day a place in the report shows the period of, and whether that is the period of today. */
export function shownReport({ period, day }: Pick<ReportPlace, 'period' | 'day'>, today: string) {
  const shown = day ?? today
  return { day: shown, current: isIn(today, reportDays(period, shown)) }
}

/** The day to keep for the period of `day`: none for the one of today, which moves on with it. */
export const keptReportDay = (period: ReportPlace['period'], day: string, today: string) =>
  isIn(today, reportDays(period, day)) ? null : day

/** The day to keep a period later or, with -1, before. */
export const nextReport = (
  { period, day }: Pick<ReportRequest, 'period' | 'day'>,
  count: 1 | -1,
  today: string,
) => keptReportDay(period, shiftReport(period, day, count), today)
