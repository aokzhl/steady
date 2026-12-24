import * as DialogPrimitive from '@radix-ui/react-dialog'
import { fadeExit, moving, menuExit } from '../lib/motion'
import { cn } from '../lib/utils'
import type { ComponentProps } from 'react'

const overlayMoves = moving(fadeExit)
const dialogMoves = moving(menuExit)

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-heading font-semibold tracking-tight', className)}
      {...props}
    />
  )
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  )
}

export function DialogContent({
  children,
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        ref={overlayMoves}
        data-slot="dialog-overlay"
        className="fixed inset-0 z-50 bg-black/55"
      />
      <DialogPrimitive.Content
        ref={dialogMoves}
        data-slot="dialog-content"
        {...props}
        className={cn(
          'fixed top-1/2 left-1/2 z-50 grid max-h-[90vh] w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-auto rounded-dialog border bg-popover p-6 text-popover-foreground shadow-popover outline-hidden',
          className,
        )}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}
