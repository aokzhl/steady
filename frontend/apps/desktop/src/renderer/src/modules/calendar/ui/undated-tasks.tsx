import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { taskCountLabel } from '@steady/task-sync/task-list'
import { useTasks, type TaskDesk } from '@/modules/tasks'
import type { CalendarGroup, PeriodTasks, TaskListItem } from '@/shared/api'
import { Fold, Rows } from '@/shared/ui/motion'
import type { TaskDrag } from '../model/task-drag'
import { TaskPreview } from './task-preview'

const groups: readonly { group: CalendarGroup; title: string; empty: string }[] = [
  { group: 'undated', title: 'Без даты', empty: 'Задач без даты нет' },
  {
    group: 'week',
    title: 'На этой неделе · день не выбран',
    empty: 'Недельных дел без дня нет',
  },
]

type UndatedTasksProps = {
  /** Null until they are read. */
  items: PeriodTasks | null
  /** Whether the tasks of the account have reached this Mac, so that a group without them is empty. */
  loaded: boolean
  desk: TaskDesk
  drag: TaskDrag
}

/** The open tasks without a day beside the month, the same ones at any month. */
export function UndatedTasks({ items, ...shared }: UndatedTasksProps) {
  return (
    <aside aria-label="Задачи без дня" className="calendar-side">
      {groups.map(({ group, title, empty }) => (
        <Group
          key={group}
          group={group}
          title={title}
          empty={empty}
          items={items?.[group] ?? null}
          {...shared}
        />
      ))}
    </aside>
  )
}

/** How many rows a group shows at first, and adds with «Ещё N». */
const portion = 50

const Group = observer(function Group({
  group,
  title,
  empty,
  items,
  loaded,
  desk,
  drag,
}: (typeof groups)[number] & { items: TaskListItem[] | null } & Omit<UndatedTasksProps, 'items'>) {
  const { calendar, place } = useTasks()
  const { folded } = calendar
  const open = !folded.includes(group)
  const id = useId()
  const [limit, setLimit] = useState(portion)
  const { selection, notice } = desk.space
  const hidden = Math.max(0, (items?.length ?? 0) - limit)
  return (
    <section
      aria-labelledby={id}
      className="calendar-group"
      data-drop={group}
      data-over={drag.over === group || undefined}
    >
      <h2>
        <button
          id={id}
          type="button"
          className="calendar-group-heading"
          aria-label={items ? `${title}: ${taskCountLabel(items.length)}` : title}
          aria-expanded={open}
          onClick={() =>
            place.moveCalendar({
              folded: open ? [...folded, group] : folded.filter((each) => each !== group),
            })
          }
        >
          <ChevronRight aria-hidden />
          <span>{title}</span>
          <small>{items?.length}</small>
        </button>
      </h2>
      <Rows of={items ? group : ''}>
        {open && items && (
          <Fold id={group}>
            <div className="calendar-group-items">
              {items.length === 0 && loaded && <p className="calendar-group-empty">{empty}</p>}
              {items.slice(0, limit).map((item) => (
                <TaskPreview
                  key={item.id}
                  item={item}
                  className="calendar-side-task"
                  details={desk.detailsOf(item, true)}
                  selected={desk.details.inDetails && item.id === selection.selectedId}
                  data-moved={notice.notice?.moved === item.id || undefined}
                  {...drag.source(item)}
                />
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
