import { useCallback, useLayoutEffect, useRef } from 'react'
import { observer } from 'mobx-react-lite'
import { currentAccount } from '@/modules/account'
import { ResultsWaiting } from '@/modules/focus'
import { ReportHeading, ReportWorkspace } from '@/modules/report'
import {
  DeskInspector,
  useOpenSpace,
  useRestoredPlace,
  useTaskDesk,
  useWindowPlace,
  type OpenSpace,
} from '@/modules/tasks'
import { NoticeStatus } from '@/shared/ui/notice'

/** «Отчёт» of the window: what the time tools counted in a day, a week or a month. */
export const ReportPage = observer(function ReportPage() {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  if (space) return <OpenReport space={space} />
  return <main className="workspace report-page">{place && <PlacedHeading />}</main>
})

const PlacedHeading = observer(function PlacedHeading({ space }: { space?: OpenSpace }) {
  const { today, report, place } = useWindowPlace()
  return (
    <ReportHeading
      place={report}
      today={today}
      onMove={place.moveReport}
      aside={
        space && (
          <ResultsWaiting
            scope={space.opening.scope}
            opening={space.opening.count}
            onSignIn={() => currentAccount.askSignIn(true)}
          />
        )
      }
    />
  )
})

const OpenReport = observer(function OpenReport({ space }: { space: OpenSpace }) {
  const { today, report, place } = useWindowPlace()
  const { opening, stores, notice, listFocus } = space
  const region = useRef<HTMLElement>(null)
  // The details of a task the search found and the new task open beside it, as beside the calendar.
  const desk = useTaskDesk(
    space,
    space.list.shown,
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
          scope={opening.scope}
          opening={opening.count}
          projects={stores.projects.data}
          labels={stores.labels.data ?? []}
          place={report}
          today={today}
          onMove={place.moveReport}
          onRetry={() => void opening.retry(false)}
        />
      </main>
      <DeskInspector desk={desk} today={today} />
    </>
  )
})
