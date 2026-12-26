import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/shared/ui/dialog'

type DiscardTaskProps = {
  /** Removes the task from this device; true once it is gone. */
  discard: () => Promise<boolean>
  /** What to tell when it was not removed. */
  failure: string | null
}

/**
 * The bin of a task whose creation Focus refused: it is only on this device and cannot be
 * restored, so it asks first.
 */
export const DiscardTask = ({ discard, failure }: DiscardTaskProps) => {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          className="ml-auto text-muted-foreground hover:text-destructive"
          aria-label="Удалить задачу"
          title="Удалить задачу"
        >
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm gap-3 p-5">
        <DialogTitle className="text-base">Удалить задачу с этого устройства?</DialogTitle>
        <DialogDescription>Сервер её не принял, восстановить будет нельзя.</DialogDescription>
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="sm">
              Отмена
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={async () => {
              if (await discard()) setOpen(false)
            }}
          >
            Удалить
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
