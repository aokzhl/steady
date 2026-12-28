import type { ListContext, ListFilter } from '@steady/task-sync'
import { listHeading, listLabel, listProject } from '@steady/task-sync/task-list'
import { observer } from 'mobx-react-lite'
import type { ReactNode } from 'react'
import { LabelHeading } from '@/modules/labels'
import { ProjectHeading } from '@/modules/projects'
import { LostName } from '@/shared/ui/name-field'
import { ScreenHeading } from '@/shared/ui/screen'
import { dateCaption } from '../model/date-caption'
import type { ListSpace } from '../model/list-rows'

type ListPlace = {
  readonly list: ListContext
  readonly filter: ListFilter
  readonly today: string
}

/**
 * The current day above the title of the list, or the heading of its project or label, with what
 * narrows it. `projectSummary` stands under the name of a project.
 */
export const ListHeading = observer(function ListHeading({
  place: { list, filter, today },
  space,
  projectSummary,
}: {
  /** The open list with what narrows it, and the current day. */
  place: ListPlace
  /** Null while there are no tasks to show. */
  space: ListSpace | null
  projectSummary?: ReactNode
}) {
  const caption = dateCaption(today)
  const { title, narrowed } = listHeading(list, filter, {
    project: space?.project ?? null,
    labels: space?.stores.labels.data ?? [],
  })
  if (listLabel(list) !== null && space?.label)
    return (
      <LabelHeading
        label={space.label}
        caption={caption}
        title={title}
        narrowed={narrowed}
        onRemove={(label) => void space.removeLabel(label)}
      />
    )
  // The name is read a moment after the list is known, unless the file cannot be read.
  if (listLabel(list) !== null && !space?.isUnreadable) return null
  if (listProject(list) !== null)
    return (
      space && (
        <ProjectHeading
          project={space.project}
          narrowed={narrowed}
          summary={projectSummary}
          unreadable={space.isUnreadable}
        />
      )
    )
  return (
    <ScreenHeading caption={caption} title={title} narrowed={narrowed}>
      {/* A name typed in the heading of a list another device took away. */}
      {space && <LostName names={space.stores.labels.names} place="heading" />}
      {space && <LostName names={space.stores.projects.names} place="heading" />}
    </ScreenHeading>
  )
})
