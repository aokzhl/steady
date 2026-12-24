import { useLayoutEffect, useRef } from 'react'
import { Plus } from 'lucide-react'
import { rowProject } from '@steady/task-sync/task-list'
import { ListedTask, type TaskDesk } from '@/modules/tasks'
import type { TaskListItem } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Rows } from '@/shared/ui/motion'

type DayListProps = {
  day: string
  today: string
  /** Null until they are read. */
  items: readonly TaskListItem[] | null
  /** Whether the tasks of the account have reached this Mac, so that a day without them is empty. */
  loaded: boolean
  desk: TaskDesk
}

/** Every task of a day, as the lists show them, and «Добавить задачу» for it. */
export function DayList({ day, today, items, loaded, desk }: DayListProps) {
  const add = useRef<HTMLButtonElement>(null)
  /** Whether the focus is on a row, which may leave the day once it is done. */
  const focused = useRef(false)
  const count = items?.length
  useLayoutEffect(() => {
    if (count !== 0 || !focused.current || document.activeElement !== document.body) return
    add.current?.focus({ preventScroll: true })
  }, [count])
  return (
    <div className="calendar-day-list">
      <div
        onFocus={() => (focused.current = true)}
        // A row that goes away takes the focus without leaving the day.
        onBlur={(event) => (focused.current = !event.target.isConnected)}
      >
        <Rows of={items ? day : ''}>
          {items?.map((item) => (
            <ListedTask
              key={item.id}
              item={item}
              desk={desk}
              today={today}
              project={rowProject('next7', item)}
            />
          ))}
        </Rows>
      </div>
      {count === 0 && loaded && <p className="calendar-note">На этот день задач нет</p>}
      <Button
        ref={add}
        type="button"
        variant="secondary"
        size="sm"
        className="mt-4"
        onClick={() => desk.space.openForm(day)}
      >
        <Plus /> Добавить задачу
      </Button>
    </div>
  )
}
