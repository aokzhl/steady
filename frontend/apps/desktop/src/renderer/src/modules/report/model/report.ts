import { useEffect, useState } from 'react'
import { noReportFilter, reportDays, shiftReport } from '@steady/task-sync/time-report'
import { watchReport, type ReportPlace, type ReportRequest, type TimeReport } from '@/shared/api'

type Watched = { scope: string; /** A new opening of the space reads it anew. */ opening: number }

/**
 * The report of a period, live; null until it is read. While another one is read the one of before
 * stays, `reading`; `failed` if it cannot be.
 */
export function useReport({ scope, opening }: Watched, request: ReportRequest) {
  const { period, day, tool, project, labels, match } = { ...noReportFilter, ...request }
  const { strict = false } = request
  const [read, setRead] = useState<{ of: string; report: TimeReport | null } | null>(null)
  const chosen = labels.join()
  const of = [scope, opening, period, day, tool, project, chosen, match, strict].join()
  useEffect(() => {
    const labels = chosen === '' ? [] : chosen.split(',')
    const request = { period, day, tool, project, labels, match, strict }
    return watchReport(scope, request, (report) => setRead({ of, report }))
  }, [scope, period, day, tool, project, chosen, match, strict, of])
  return {
    report: read?.report ?? null,
    /** What the report is of, which is not the request yet while it is read. */
    of: read?.of ?? '',
    reading: read?.of !== of,
    failed: read !== null && read.of === of && read.report === null,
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

/** The place a period later or, with -1, before. */
export const nextReport = (
  { period, day }: Pick<ReportRequest, 'period' | 'day'>,
  count: 1 | -1,
  today: string,
) => keptReportDay(period, shiftReport(period, day, count), today)
