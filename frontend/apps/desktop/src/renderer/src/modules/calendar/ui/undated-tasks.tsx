import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { taskCountLabel } from '@steady/task-sync/task-list'
import { useWindowPlace } from '@/modules/tasks'
import type { CalendarGroup } from '@/shared/api'
import { useComputed } from '@/shared/lib/computed'
import { Fold, Rows } from '@/shared/ui/motion'
import { TaskPreview, type PreviewPlace } from './task-preview'

const groups: readonly { group: CalendarGroup; title: string; empty: string }[] = [
  { group: 'undated', title: 'Без даты', empty: 'Задач без даты нет' },
  {
    group: 'week',
    title: 'На этой неделе · день не выбран',
    empty: 'Недельных дел без дня нет',
  },
]

type UndatedTasksProps = PreviewPlace & {
  /** Whether the tasks of the account have reached this Mac, so that a group without them is empty. */
  loaded: boolean
}

/** The open tasks without a day beside the month, the same ones at any month. */
export const UndatedTasks = (props: UndatedTasksProps) => (
  <aside aria-label="Задачи без дня" className="calendar-side">
    {groups.map((group) => (
      <Group key={group.group} {...group} {...props} />
    ))}
  </aside>
)

/** How many rows a group shows at first, and adds with «Ещё N». */
const portion = 50

const Group = observer(function Group({
  group,
  title,
  empty,
  loaded,
  ...previews
}: (typeof groups)[number] & UndatedTasksProps) {
  const { calendar, place } = useWindowPlace()
  const { space, drag } = previews
  const { folded } = calendar
  const open = !folded.includes(group)
  const id = useId()
  const section = useRef<HTMLElement>(null)
  const [limit, setLimit] = useState(portion)
  /** Null until they are read. */
  const rows = space.stores.calendar.isRead ? space.stores.calendar[group] : null
  const isOver = useComputed(() => drag.over === group, [drag, group])
  useLayoutEffect(() => drag.takeFocus(section.current, null, rows ?? []))
  const hidden = Math.max(0, (rows?.length ?? 0) - limit)
  return (
    <section
      ref={section}
      aria-labelledby={id}
      className="calendar-group"
      data-drop={group}
      data-over={isOver || undefined}
    >
      <h2>
        <button
          id={id}
          type="button"
          className="calendar-group-heading"
          aria-label={rows ? `${title}: ${taskCountLabel(rows.length)}` : title}
          aria-expanded={open}
          onClick={() =>
            place.moveCalendar({
              folded: open ? [...folded, group] : folded.filter((each) => each !== group),
            })
          }
        >
          <ChevronRight aria-hidden />
          <span>{title}</span>
          <small>{rows?.length}</small>
        </button>
      </h2>
      <Rows of={rows ? group : ''}>
        {open && rows && (
          <Fold id={group}>
            <div className="calendar-group-items">
              {rows.length === 0 && loaded && <p className="calendar-group-empty">{empty}</p>}
              {rows.slice(0, limit).map((row) => (
                <TaskPreview key={row.id} {...previews} row={row} className="calendar-side-task" />
              ))}
              {hidden > 0 && (
                <button
                  type="button"
                  className="month-more"
                  aria-label={`Ещё ${taskCountLabel(hidden)}: ${title}`}
                  onClick={() => setLimit(limit + portion)}
                >
                  Ещё {hidden}
                </button>
              )}
            </div>
          </Fold>
        )}
      </Rows>
    </section>
  )
})
