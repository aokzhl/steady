import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  useFocusBack,
} from '@/shared/ui/dialog'

type StopSessionDialogProps = {
  /** Whether it is a subtask that is being deleted. */
  isChild: boolean
  /** The title of the session. */
  session: string
  onAnswer: (stops: boolean) => void
}

/** Asks before a deletion that stops the session of the task, see `StopQuestion`. */
export const StopSessionDialog = ({ isChild, session, onAnswer }: StopSessionDialogProps) => {
  const focusBack = useFocusBack()
  return (
    <Dialog open onOpenChange={(open) => open || onAnswer(false)}>
      <DialogContent className="max-w-sm gap-3 p-5" onCloseAutoFocus={focusBack}>
        <DialogTitle className="text-base">
          Остановить сессию и удалить {isChild ? 'подзадачу' : 'задачу'}?
        </DialogTitle>
        <DialogDescription className="break-words">
          Идёт сессия: {session}. Учтённое время сохранится в истории фокуса.
        </DialogDescription>
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => onAnswer(false)}>
            Отмена
          </Button>
          <Button type="button" variant="destructive" size="sm" onClick={() => onAnswer(true)}>
            Остановить и удалить
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
