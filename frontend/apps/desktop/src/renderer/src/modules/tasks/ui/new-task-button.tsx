import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { Button } from '@/shared/ui/button'
import { useRestoredTasks } from './tasks-provider'

/** «Новая задача» of the title bar, for the modules without a button of their own. */
export const NewTaskButton = observer(function NewTaskButton() {
  const tasks = useRestoredTasks()
  const space = tasks?.space
  if (!space || tasks.module === 'tasks') return null
  return (
    <Button
      type="button"
      size="icon-sm"
      className="title-add"
      aria-label="Новая задача"
      title="Новая задача (⌘N)"
      onClick={() => space.openForm()}
    >
      <Plus />
    </Button>
  )
})
