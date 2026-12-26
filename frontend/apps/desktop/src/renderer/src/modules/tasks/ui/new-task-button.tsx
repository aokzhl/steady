import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { Button } from '@/shared/ui/button'
import { useRestoredPlace } from '../commons/model/place-context'
import { useOpenSpace } from '../model/space-context'

/** «Новая задача» of the title bar, for the modules without a button of their own. */
export const NewTaskButton = observer(function NewTaskButton() {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  if (!space || place?.module === 'tasks') return null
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
