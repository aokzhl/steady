import { useMutation } from '@tanstack/react-query'
import { observer } from 'mobx-react-lite'
import { X } from 'lucide-react'
import {
  guestImportFailed,
  guestImportLines,
  guestImportNote,
  guestImportTitle,
} from '@steady/task-sync/guest-import'
import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/ui/dialog'
import { currentAccount } from '../model/current-account'
import { Alert } from './account-fields'

/** Offers a guest who has signed in to move what they have into the account; see `importGuest`. */
export const GuestImportDialog = observer(function GuestImportDialog({
  onClosed,
}: {
  /** The dialog has gone: the focus goes to the window. */
  onClosed: () => void
}) {
  const { guestImport: offer, state } = currentAccount
  const moving = useMutation({
    mutationFn: () => currentAccount.importGuestData(),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  })
  const email = state.kind === 'signedIn' ? state.account.email : null
  return (
    <Dialog
      open={offer !== null}
      onOpenChange={(open) => {
        // What has begun goes on to its end.
        if (open || moving.isPending) return
        moving.reset()
        currentAccount.leaveGuestData()
      }}
    >
      <DialogContent
        className="w-[min(30rem,calc(100vw-2rem))] gap-4"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClosed()
        }}
      >
        <DialogTitle className="pr-8">{guestImportTitle}</DialogTitle>
        <DialogDescription>
          {email && (
            <>
              Вы вошли как <strong className="text-foreground">{email}</strong>.{' '}
            </>
          )}
          {guestImportNote}
        </DialogDescription>
        {offer && (
          <ul className="import-list" aria-label="Что перейдёт в аккаунт">
            {guestImportLines(offer).map(({ name, value }) => (
              <li key={name}>
                <span>{name}</span> <strong>{value}</strong>
              </li>
            ))}
          </ul>
        )}
        {moving.isError && <Alert>{guestImportFailed}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={moving.isPending}>
              Оставить в гостевом режиме
            </Button>
          </DialogClose>
          <Button
            type="button"
            // It keeps the focus while it works.
            className="aria-disabled:opacity-50"
            aria-disabled={moving.isPending || undefined}
            onClick={() => moving.isPending || moving.mutate()}
          >
            {moving.isPending ? 'Переносим…' : moving.isError ? 'Повторить' : 'Перенести'}
          </Button>
        </div>
        {/* Last, so that the choice gets the focus. */}
        <DialogClose asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Закрыть"
            disabled={moving.isPending}
            className="absolute top-2 right-2 text-muted-foreground"
          >
            <X />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
})
