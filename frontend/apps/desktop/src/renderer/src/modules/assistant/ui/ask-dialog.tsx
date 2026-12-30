import type { ReactNode } from 'react'
import { observer } from 'mobx-react-lite'
import { failureOf, failureReason } from '@steady/stores/assistant'
import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  useFocusBack,
} from '@/shared/ui/dialog'

type AskDialogProps = {
  title: string
  text: string
  /** The button that does it, and the one that does not. */
  verb: string
  cancel: string
  isDangerous?: boolean
  /** What the button carries out. Its owner closes the dialog once it is done. */
  command: { isRunning: boolean; failure: { error: unknown } | null }
  /** What to tell when it was not done, as «Не удалось удалить чат.» */
  notDone: string
  onConfirm: () => void
  onClose: () => void
  children?: ReactNode
}

/** Asks before something that cannot be taken back. */
export const AskDialog = observer(function AskDialog({
  title,
  text,
  verb,
  cancel,
  isDangerous = true,
  command: { isRunning, failure },
  notDone,
  onConfirm,
  onClose,
  children,
}: AskDialogProps) {
  const focusBack = useFocusBack()
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogContent className="max-w-lg gap-3 p-5" onCloseAutoFocus={focusBack}>
        <DialogTitle className="text-base">{title}</DialogTitle>
        <DialogDescription>{text}</DialogDescription>
        {children}
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failureReason(notDone, failureOf(failure.error))}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="sm">
              {cancel}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant={isDangerous ? 'destructive' : 'default'}
            size="sm"
            aria-disabled={isRunning || undefined}
            onClick={onConfirm}
          >
            {verb}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
})
