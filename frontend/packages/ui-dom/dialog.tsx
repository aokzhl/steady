import * as DialogPrimitive from '@radix-ui/react-dialog'
import type { ComponentProps } from 'react'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close
export const DialogTitle = DialogPrimitive.Title

export function DialogContent({
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 bg-black/55" />
      <DialogPrimitive.Content
        {...props}
        className="fixed left-1/2 top-1/2 grid max-h-[90vh] w-[min(26rem,90vw)] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-auto rounded-xl border bg-popover p-6 text-popover-foreground shadow-lg"
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}
