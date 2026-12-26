import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { noFilter } from '@steady/task-sync/list-filter'
import { ListRow, type OpenSpace } from '@/modules/tasks'
import { Button } from '@/shared/ui/button'
import { Rows } from '@/shared/ui/motion'

type DayListProps = Pick<
  ComponentProps<typeof ListRow>,
  'shown' | 'today' | 'trigger' | 'openTask'
> & {
  space: OpenSpace
  day: string
  /** Whether the tasks of the account have reached this Mac, so that a day without them is empty. */
  loaded: boolean
}

/** Every task of a day, as the lists show them, and «Добавить задачу» for it. */
export const DayList = observer(function DayList({ day, loaded, ...row }: DayListProps) {
  const { space } = row
  const { calendar, tasks, request } = space.stores
  const add = useRef<HTMLButtonElement>(null)
  /** Whether the focus is on a row, which may leave the day once it is done. */
  const focused = useRef(false)
  /** Null until they are read. */
  const rows = tasks.isTurning(request) ? null : calendar.rowsOn(day)
  const count = rows?.length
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
        <Rows of={rows ? day : ''}>
          {/* The day names the project of each task, as a list of several days does. */}
          {rows?.map((own) => (
            <ListRow key={own.id} {...row} row={own} list="next7" filter={noFilter} />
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
        onClick={() => space.openForm(day)}
      >
        <Plus /> Добавить задачу
      </Button>
    </div>
  )
})
