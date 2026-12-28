import { observer } from 'mobx-react-lite'
import type { ComponentProps, ReactNode } from 'react'
import { ListHeading as Heading } from './list-heading'
import { ListsButton as Lists } from './lists-drawer'
import { NewTask as NewTaskButton, NewTaskOn as NewTaskOnDay } from './new-task'
import { useRestoredTasks } from './tasks-provider'

// The parts of the module with the open space given to them. Until the space and the place the user left it
// at are known there is nothing in them.

export const ListHeading = observer(function ListHeading(props: { projectSummary?: ReactNode }) {
  const tasks = useRestoredTasks()
  return tasks && <Heading {...props} place={tasks} space={tasks.space} />
})

export const ListsButton = observer(function ListsButton() {
  const tasks = useRestoredTasks()
  return <Lists lists={tasks && { place: tasks, space: tasks.space }} />
})

export const NewTask = observer(function NewTask() {
  const space = useRestoredTasks()?.space
  return space && <NewTaskButton space={space} />
})

export const NewTaskOn = observer(function NewTaskOn(
  props: Omit<ComponentProps<typeof NewTaskOnDay>, 'space'>,
) {
  const space = useRestoredTasks()?.space
  return space && <NewTaskOnDay {...props} space={space} />
})
