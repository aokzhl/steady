import { useId } from 'react'
import { observer } from 'mobx-react-lite'
import { X } from 'lucide-react'
import {
  guestImportAlmost,
  guestImportFailed,
  guestImportGoing,
  guestImportLines,
  guestImportNote,
  guestImportNotLeft,
  guestImportTitle,
  guestImportUnread,
  guestImportWaits,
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
        if (!open && shown?.step !== 'moving') currentAccount.closeGuestImport()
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
        {shown && <GuestImportStep shown={shown} email={email} canMove={currentAccount.canMove} />}
      </DialogContent>
    </Dialog>
  )
})

/** What is still to move: nothing once the account has it. */
const offered = ({ begun, offer }: GuestImport) => (begun === 'taken' ? null : offer)

const failure = ({ step, begun, notLeft }: GuestImport) => {
  if (step === 'unread') return guestImportUnread
  if (step !== 'failed') return null
  if (notLeft) return guestImportNotLeft
  return begun === 'taken' ? guestImportAlmost : guestImportFailed
}

type GuestImportStepProps = {
  shown: GuestImport
  email: string | null
  /** Whether the account is open for it now. */
  canMove: boolean
}

const GuestImportStep = ({ shown, email, canMove }: GuestImportStepProps) => {
  const { step, begun } = shown
  const offer = offered(shown)
  const isMoving = step === 'moving'
  const problem = failure(shown)
  const waits = useId()
  const isBlocked = isMoving || !canMove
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
      {!canMove && (
        <p id={waits} role="status" className="text-sm text-muted-foreground">
          {guestImportWaits}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {step === 'unread' ? (
          // Nothing was asked, so there is nothing to refuse.
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Закрыть
            </Button>
          </DialogClose>
        ) : (
          // With everything in the account there is nothing to leave.
          begun !== 'taken' && (
            <Button
              type="button"
              variant="outline"
              disabled={isMoving}
              onClick={() => void currentAccount.leaveGuestData()}
            >
              Оставить в гостевом режиме
            </Button>
          )
        )}
        <Button
          type="button"
          // It keeps the focus while it works.
          className="aria-disabled:opacity-50"
          aria-disabled={isBlocked || undefined}
          aria-describedby={canMove ? undefined : waits}
          onClick={() => isBlocked || void currentAccount.importGuestData()}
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
