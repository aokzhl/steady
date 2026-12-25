import { useCallback, useLayoutEffect, useRef } from 'react'
import { observer } from 'mobx-react-lite'
import { currentAccount } from '@/modules/account'
import { ResultsWaiting } from '@/modules/focus'
import { ReportHeading, ReportWorkspace } from '@/modules/report'
import {
  DeskInspector,
  NoticeStatus,
  useRestoredTasks,
  useTaskDesk,
  useTasks,
  type OpenSpace,
} from '@/modules/tasks'

/** «Отчёт» of the window: what the time tools counted in a day, a week or a month. */
export const ReportPage = observer(function ReportPage() {
  const tasks = useRestoredTasks()
  if (tasks?.space) return <OpenReport space={tasks.space} />
  return <main className="workspace report-page">{tasks && <PlacedHeading />}</main>
})

const PlacedHeading = observer(function PlacedHeading({ space }: { space?: OpenSpace }) {
  const { today, report, place } = useTasks()
  return (
    <ReportHeading
      place={report}
      today={today}
      onMove={place.moveReport}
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
})

const OpenReport = observer(function OpenReport({ space }: { space: OpenSpace }) {
  const { today, report, place } = useTasks()
  const { scope, opening, notice, listFocus } = space
  const region = useRef<HTMLElement>(null)
  // The details of a task the search found and the new task open beside it, as beside the calendar.
  const desk = useTaskDesk(
    space,
    space.listed,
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
          projects={space.lists.projects.all}
          labels={space.lists.labels.all ?? []}
          place={report}
          today={today}
          onMove={place.moveReport}
          onRetry={() => void space.retry(false)}
        />
      </main>
      <DeskInspector desk={desk} today={today} />
    </>
  )
})
