import type { Ref } from 'react'
import { Plus } from 'lucide-react'
import { listTitle } from '@steady/task-sync/task-list'
import { Button } from '@/shared/ui/button'
import { dateCaption } from '../model/date-caption'
import { ListsMenu } from './task-sidebar'
import { useTasks } from './tasks-provider'

type ListHeadingProps = {
  /** «Новая задача»; none while there is no space to add tasks to. */
  addTask?: { ref: Ref<HTMLButtonElement>; open: () => void }
}

/**
 * The lists menu when the sidebar is away, the date caption and the heading of the list with
 * «Новая задача».
 */
export function ListHeading({ addTask }: ListHeadingProps) {
  const { list, today, sidebarHidden } = useTasks()
  return (
    <header className="workspace-heading">
      <div className="min-w-0">
        <div className="lists-menu" data-shown={sidebarHidden || undefined}>
          <ListsMenu />
        </div>
        <p className="meta-line">{dateCaption(today)}</p>
        <h1>{typeof list === 'string' ? listTitle(list) : 'Проект'}</h1>
      </div>
      {addTask && (
        <Button
          ref={addTask.ref}
          type="button"
          size="sm"
          className="workspace-add"
          title="Новая задача (⌘N)"
          onClick={addTask.open}
        >
          <Plus /> <span>Новая задача</span>
        </Button>
      )}
    </header>
  )
}
