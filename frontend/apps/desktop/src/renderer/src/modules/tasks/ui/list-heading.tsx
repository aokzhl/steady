import { listTitle } from '@steady/task-sync/task-list'
import { dateCaption } from '../model/date-caption'
import { ListsMenu } from './task-sidebar'
import { useTasks } from './tasks-provider'

/** The lists menu when the sidebar is away, the date caption and the heading of the list. */
export function ListHeading() {
  const { list, today, sidebarHidden } = useTasks()
  return (
    <header className="workspace-heading">
      <div className="lists-menu" data-shown={sidebarHidden || undefined}>
        <ListsMenu />
      </div>
      <p className="meta-line">{dateCaption(today)}</p>
      <h1>{listTitle(list)}</h1>
    </header>
  )
}
