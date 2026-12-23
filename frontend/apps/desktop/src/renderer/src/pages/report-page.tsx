import { useCallback, useLayoutEffect, useRef } from 'react'
import { currentAccount } from '@/modules/account'
import { ResultsWaiting } from '@/modules/focus'
import { ReportHeading, ReportWorkspace } from '@/modules/report'
import {
  DeskInspector,
  NoticeStatus,
  useRestoredTasks,
  useTaskDesk,
  useTasks,
} from '@/modules/tasks'

type Space = NonNullable<ReturnType<typeof useTasks>['space']>

/** «Отчёт» of the window: what the time tools counted in a day, a week or a month. */
export function ReportPage() {
  const tasks = useRestoredTasks()
  if (tasks?.space) return <OpenReport space={tasks.space} />
  return <main className="workspace report-page">{tasks && <PlacedHeading />}</main>
}

function PlacedHeading({ space }: { space?: Space }) {
  const { today, report, moveReport } = useTasks()
  return (
    <ReportHeading
      place={report}
      today={today}
      onMove={moveReport}
      aside={
        space && (
          <ResultsWaiting
            scope={space.scope}
            opening={space.opening}
            onSignIn={() => currentAccount.askSignIn(true)}
          />
        )
      }
    />
  )
}

function OpenReport({ space }: { space: Space }) {
  const { today, report, moveReport } = useTasks()
  const { scope, opening, notice, listFocus } = space
  const region = useRef<HTMLElement>(null)
  // The details of a task the search found and the new task open beside it, as beside the calendar.
  const desk = useTaskDesk(
    space,
    null,
    useCallback(() => region.current, []),
  )
  const handledFocus = useRef(listFocus)
  useLayoutEffect(() => {
    if (handledFocus.current === listFocus) return
    handledFocus.current = listFocus
    region.current?.focus({ preventScroll: true })
  }, [listFocus])
  return (
    <>
      <NoticeStatus notice={notice} />
      <main ref={region} tabIndex={-1} className="workspace report-page">
        <PlacedHeading space={space} />
        {!desk.details.inDetails && desk.notice}
        <ReportWorkspace
          scope={scope}
          opening={opening}
          projects={space.projects.all ?? []}
          labels={space.labels.all ?? []}
          place={report}
          today={today}
          onMove={moveReport}
          onRetry={() => space.retry(false)}
        />
      </main>
      <DeskInspector desk={desk} today={today} />
    </>
  )
}
