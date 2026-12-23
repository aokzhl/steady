import { X } from 'lucide-react'
import type { NameEdit } from '@steady/task-sync/name-keeper'
import { Button } from '@/shared/ui/button'

/** A typed name whose thing was deleted on another device: the user can still read and copy it. */
export function LostName({ lost, onDismiss }: { lost: NameEdit; onDismiss: () => void }) {
  return (
    <div role="alert" className="lost-name">
      <p>
        {lost.problem} Не сохранено: «<span>{lost.name}</span>»
      </p>
      <Button type="button" variant="ghost" size="icon-xs" aria-label="Закрыть" onClick={onDismiss}>
        <X />
      </Button>
    </div>
  )
}
