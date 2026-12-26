import { useCallback, useRef } from 'react'
import { observer } from 'mobx-react-lite'
import { FocusWorkspace } from '@/modules/focus'
import {
  DeskInspector,
  useOpenSpace,
  useRestoredPlace,
  useTaskDesk,
  useWindowPlace,
  type OpenSpace,
} from '@/modules/tasks'
import { NoticeStatus } from '@/shared/ui/notice'

/** «Фокус» of the window: the session of the time tools with the tasks to start it for. */
export const FocusPage = observer(function FocusPage() {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  if (space) return <OpenFocus space={space} />
  // Without a space, as while the account context is checked, there is nothing to start.
  return <main className="workspace focus-page">{place && <FocusHeading />}</main>
})

const OpenFocus = observer(function OpenFocus({ space }: { space: OpenSpace }) {
  const { today, focusTool, place, openTimeline } = useWindowPlace()
  const { opening, stores, notice, listFocus } = space
  const region = useRef<HTMLElement>(null)
  // The details of a task the search found and the new task open beside it, as beside the calendar.
  const desk = useTaskDesk(
    space,
    space.list.shown,
    useCallback(() => region.current, []),
  )
  return (
    <>
      <NoticeStatus notice={notice} />
      <main ref={region} tabIndex={-1} className="workspace focus-page">
        <FocusHeading />
        {!desk.details.inDetails && desk.notice}
        <FocusWorkspace
          stores={stores}
          scope={opening.scope}
          opening={opening.count}
          today={today}
          tool={focusTool}
          onTool={place.chooseTool}
          onStart={space.tools.start}
          focusRequest={listFocus}
          onStopped={space.focusList}
          onProblem={(label) => notice.show({ label, undo: null })}
          onTimeline={openTimeline}
          onRetry={() => void opening.retry(false)}
        />
      </main>
      <DeskInspector desk={desk} today={today} />
    </>
  )
})

const FocusHeading = () => (
  <header className="calendar-heading">
    <div>
      <p className="meta-line">Инструменты времени</p>
      <h1>Фокус</h1>
    </div>
  </header>
)
