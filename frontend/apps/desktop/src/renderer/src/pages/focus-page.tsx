import { useCallback, useRef } from 'react'
import { observer } from 'mobx-react-lite'
import { FocusWorkspace } from '@/modules/focus'
import {
  DeskInspector,
  NoticeStatus,
  useOpenTasks,
  useRestoredTasks,
  useTaskDesk,
  useTasks,
  type OpenSpace,
} from '@/modules/tasks'

/** «Фокус» of the window: the session of the time tools with the tasks to start it for. */
export const FocusPage = observer(function FocusPage() {
  const tasks = useRestoredTasks()
  if (tasks?.space) return <OpenFocus space={tasks.space} />
  // Without a space, as while the account context is checked, there is nothing to start.
  return <main className="workspace focus-page">{tasks && <FocusHeading />}</main>
})

const OpenFocus = observer(function OpenFocus({ space }: { space: OpenSpace }) {
  const { today, focusTool, place, openTimeline } = useTasks()
  const { scope, opening, focus, notice, listFocus } = space
  const region = useRef<HTMLElement>(null)
  // The details of a task the search found and the new task open beside it, as beside the calendar.
  const desk = useTaskDesk(
    space,
    space.listed,
    useCallback(() => region.current, []),
  )
  const tasks = useOpenTasks(scope, opening, today)
  return (
    <>
      <NoticeStatus notice={notice} />
      <main ref={region} tabIndex={-1} className="workspace focus-page">
        <FocusHeading />
        {!desk.details.inDetails && desk.notice}
        <FocusWorkspace
          scope={scope}
          opening={opening}
          today={today}
          focus={focus}
          tasks={tasks}
          tool={focusTool}
          onTool={place.chooseTool}
          onStart={space.startTool}
          focusRequest={listFocus}
          onStopped={space.focusList}
          onProblem={(label) => notice.show({ label, undo: null })}
          onTimeline={openTimeline}
          onRetry={() => void space.retry(false)}
        />
      </main>
      <DeskInspector desk={desk} today={today} />
    </>
  )
})

function FocusHeading() {
  return (
    <header className="calendar-heading">
      <div>
        <p className="meta-line">Инструменты времени</p>
        <h1>Фокус</h1>
      </div>
    </header>
  )
}
