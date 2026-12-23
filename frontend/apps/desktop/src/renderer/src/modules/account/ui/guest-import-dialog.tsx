import { observer } from 'mobx-react-lite'
import { X } from 'lucide-react'
import {
  guestImportAlmost,
  guestImportFailed,
  guestImportGoing,
  guestImportLines,
  guestImportNote,
  guestImportTitle,
  guestImportUnread,
} from '@steady/task-sync/guest-import'
import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/ui/dialog'
import { currentAccount, type GuestImport } from '../model/current-account'
import { Alert } from './account-fields'

type GuestImportDialogProps = {
  /** The dialog has gone: the focus goes to the window. */
  onClosed: () => void
}

/** Offers a guest who has signed in to move into the account, and tells how a move goes. */
export const GuestImportDialog = observer(function GuestImportDialog({
  onClosed,
}: GuestImportDialogProps) {
  const { guestImport: shown, state } = currentAccount
  const email = 'account' in state ? (state.account?.email ?? null) : null
  return (
    <Dialog
      open={shown !== null}
      onOpenChange={(open) => {
        // What has begun goes on to its end.
        if (!open && shown?.step !== 'moving') void currentAccount.leaveGuestData()
      }}
    >
      <DialogContent
        {...(shown && offered(shown) ? {} : { 'aria-describedby': undefined })}
        className="w-[min(30rem,calc(100vw-2rem))] gap-4"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClosed()
        }}
      >
        {shown && <GuestImportStep shown={shown} email={email} />}
      </DialogContent>
    </Dialog>
  )
})

/** What is still to move: nothing once the account has it. */
const offered = ({ begun, offer }: GuestImport) => (begun === 'taken' ? null : offer)

const failure = ({ step, begun }: GuestImport) => {
  if (step === 'unread') return guestImportUnread
  if (step !== 'failed') return null
  return begun === 'taken' ? guestImportAlmost : guestImportFailed
}

function GuestImportStep({ shown, email }: { shown: GuestImport; email: string | null }) {
  const { step, begun } = shown
  const offer = offered(shown)
  const isMoving = step === 'moving'
  const problem = failure(shown)
  return (
    <>
      <DialogTitle className="pr-8">
        {step === 'unread' || begun ? guestImportGoing : guestImportTitle}
      </DialogTitle>
      {offer && (
        <>
          <DialogDescription>
            {email && (
              <>
                Вы вошли как <strong className="text-foreground">{email}</strong>.{' '}
              </>
            )}
            {guestImportNote}
          </DialogDescription>
          <ul className="import-list" aria-label="Что перейдёт в аккаунт">
            {guestImportLines(offer).map(({ name, value }) => (
              <li key={name}>
                <span>{name}</span> <strong>{value}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {problem && <Alert>{problem}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        {/* With everything in the account there is nothing to leave. */}
        {begun !== 'taken' && (
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={isMoving}>
              Оставить в гостевом режиме
            </Button>
          </DialogClose>
        )}
        <Button
          type="button"
          // It keeps the focus while it works.
          className="aria-disabled:opacity-50"
          aria-disabled={isMoving || undefined}
          onClick={() => isMoving || void currentAccount.importGuestData()}
        >
          {isMoving ? 'Переносим…' : problem ? 'Повторить' : 'Перенести'}
        </Button>
      </div>
      {/* Last, so that the choice gets the focus. */}
      <DialogClose asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Закрыть"
          disabled={isMoving}
          className="absolute top-2 right-2 text-muted-foreground"
        >
          <X />
        </Button>
      </DialogClose>
    </>
  )
}
