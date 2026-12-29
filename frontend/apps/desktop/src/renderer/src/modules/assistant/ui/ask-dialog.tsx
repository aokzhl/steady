import { useState, type ReactNode } from 'react'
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
  /** Does it; returns why it was not done, or null once it was, and the dialog closes. */
  onConfirm: () => Promise<string | null>
  onClose: () => void
  children?: ReactNode
}

/** Asks before something that cannot be taken back. */
export const AskDialog = ({
  title,
  text,
  verb,
  cancel,
  isDangerous = true,
  onConfirm,
  onClose,
  children,
}: AskDialogProps) => {
  const [isRunning, setRunning] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const focusBack = useFocusBack()
  async function confirm() {
    if (isRunning) return
    setRunning(true)
    setProblem(null)
    const reason = await onConfirm()
    setRunning(false)
    if (reason === null) onClose()
    else setProblem(reason)
  }
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogContent className="max-w-sm gap-3 p-5" onCloseAutoFocus={focusBack}>
        <DialogTitle className="text-base">{title}</DialogTitle>
        <DialogDescription>{text}</DialogDescription>
        {children}
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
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
            onClick={() => void confirm()}
          >
            {verb}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
