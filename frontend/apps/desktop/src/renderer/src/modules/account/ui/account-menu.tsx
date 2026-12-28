import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { observer } from 'mobx-react-lite'
import { CircleUserRound, LogIn, X } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

import { AccountDialog, type AccountInput } from '../model/account-dialog'
import type { AccountStep } from '../model/account-steps'
import { currentAccount } from '../model/current-account'
import { Alert, EmailField, Field, type AccountForm } from './account-fields'
import { CodeStep, RequestCodeStep } from './registration-steps'

// The dialog's actions, the main one last as macOS places it.
const actionRow = 'flex flex-wrap justify-end gap-2'

const stepTitles: Record<AccountStep, string> = {
  signIn: 'Вход в Steady',
  signUp: 'Регистрация',
  confirm: 'Подтвердите email',
  reset: 'Восстановление пароля',
  resetCode: 'Восстановление пароля',
}

type AccountMenuProps = {
  /** See `AccountDialog`. */
  mayLeave: () => Promise<boolean>
  /** What of the space waits to be sent, for the account it belongs to. */
  waiting: ReactNode
  /** Opens «Настройки» in the place of the dialog. */
  onSettings: () => void
}

/** «Войти» or «Аккаунт» of the title bar with its dialog. */
export const AccountMenu = observer(function AccountMenu({
  mayLeave,
  waiting,
  onSettings,
}: AccountMenuProps) {
  const form = useForm<AccountInput>({ defaultValues: { email: '', password: '', code: '' } })
  const [dialog] = useState(() => new AccountDialog({ form, mayLeave, account: currentAccount }))
  useEffect(() => {
    if (currentAccount.state.kind !== 'unavailable') void currentAccount.refresh()
  }, [])
  // The dialog opens for it only with something to ask or to tell.
  const { signOutAsked, state } = currentAccount
  useEffect(() => {
    if (!signOutAsked) return
    currentAccount.askSignOut(false)
    void dialog.checkUnsent.run()
  }, [signOutAsked, dialog])
  const toSettings = useRef(false)
  const { steps, warning, login, logout, codeRequest } = dialog
  /** For the parts that follow whether it waits by themselves. */
  const settingsButton = () => (
    <Button
      type="button"
      variant="ghost"
      className="mr-auto"
      disabled={login.isRunning || logout.isRunning || codeRequest.isRunning}
      onClick={() => {
        toSettings.current = true
        dialog.changeOpen(false)
      }}
    >
      Настройки…
    </Button>
  )
  const showAccount = state.kind === 'signedIn' || state.kind === 'unavailable'
  const waitsForCode = steps.step === 'confirm' || steps.step === 'resetCode'
  const described = !warning && !showAccount && steps.step !== 'signIn'
  return (
    <Dialog
      // The offer to move takes its place, and it comes back after.
      open={
        currentAccount.guestImport === null &&
        (dialog.isOpen ||
          currentAccount.signInAsked ||
          currentAccount.earlierPassword ||
          warning !== null ||
          logout.isFailed)
      }
      onOpenChange={(next) => {
        if (!dialog.isBusy) dialog.changeOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={state.kind === 'checking'}>
          {showAccount ? <CircleUserRound /> : <LogIn />}
          {showAccount ? 'Аккаунт' : 'Войти'}
        </Button>
      </DialogTrigger>
      <DialogContent
        {...(described ? {} : { 'aria-describedby': undefined })}
        className="w-[min(24rem,calc(100vw-2rem))] gap-4"
        onCloseAutoFocus={() => {
          if (!toSettings.current) return
          toSettings.current = false
          // Once the focus is back on the button of the account, where the settings leave it again.
          setTimeout(onSettings)
        }}
      >
        <DialogTitle>
          {warning?.leaveBy === 'signIn'
            ? 'Войти в другой аккаунт?'
            : warning
              ? 'Выйти из аккаунта?'
              : showAccount
                ? 'Аккаунт Steady'
                : stepTitles[steps.step]}
        </DialogTitle>
        {warning ? (
          <LeaveWarning dialog={dialog} />
        ) : showAccount ? (
          <OpenedAccount dialog={dialog} waiting={waiting} settingsButton={settingsButton} />
        ) : waitsForCode ? (
          <CodeStep key={steps.step} dialog={dialog} form={form} />
        ) : steps.step !== 'signIn' ? (
          <RequestCodeStep key={steps.step} dialog={dialog} form={form} />
        ) : (
          <SignInStep
            dialog={dialog}
            form={form}
            waiting={waiting}
            settingsButton={settingsButton}
          />
        )}
        {!warning && !showAccount && (
          // Last, so that the first field gets the focus.
          <CloseButton dialog={dialog} />
        )}
      </DialogContent>
    </Dialog>
  )
})

type PartProps = {
  dialog: AccountDialog
  waiting: ReactNode
  settingsButton: () => ReactNode
}

// Each part follows what runs by itself: the dialog around it is not drawn anew.

const CloseButton = observer(function CloseButton({ dialog }: Pick<PartProps, 'dialog'>) {
  return (
    <DialogClose asChild>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Закрыть"
        disabled={dialog.isBusy}
        className="absolute top-2 right-2 text-muted-foreground"
      >
        <X />
      </Button>
    </DialogClose>
  )
})

const leaveError = <Alert>Не удалось сохранить выход на устройстве. Повторите попытку.</Alert>

/** What is not sent yet, before the account is left with it. */
const LeaveWarning = observer(function LeaveWarning({ dialog }: Pick<PartProps, 'dialog'>) {
  const { warning, login, logout, leave, stay } = dialog
  const signsIn = warning?.leaveBy === 'signIn'
  const isRunning = signsIn ? dialog.isSigningIn : dialog.isLeaving
  return (
    <>
      <p className="text-sm text-muted-foreground">{warning?.note}</p>
      {!signsIn && logout.isFailed && leaveError}
      <div className={actionRow}>
        <Button variant="outline" disabled={isRunning} onClick={() => void leave()}>
          {!signsIn ? 'Выйти' : login.isRunning ? 'Входим…' : 'Войти'}
        </Button>
        <Button disabled={isRunning} onClick={stay}>
          Отмена
        </Button>
      </div>
    </>
  )
})

/** The account that is signed in, or cannot be opened. */
const OpenedAccount = observer(function OpenedAccount({
  dialog,
  waiting,
  settingsButton,
}: PartProps) {
  const { state, earlierPassword } = currentAccount
  const account = 'account' in state ? state.account : null
  return (
    <>
      {account && (
        <p className="flex items-center gap-2 text-sm">
          <CircleUserRound className="size-4 text-muted-foreground" aria-hidden />
          {account.email}
        </p>
      )}
      {earlierPassword && (
        <p role="status" className="text-sm text-muted-foreground">
          Действует пароль, введённый в первый раз.
        </p>
      )}
      {state.kind === 'unavailable' && (
        <div className="grid gap-2">
          <Alert>
            {state.scope
              ? 'Не удалось проверить аккаунт в Focus.'
              : 'Не удалось открыть локальный контекст аккаунта.'}
          </Alert>
          <Button
            variant="secondary"
            size="sm"
            className="w-fit"
            onClick={() => void currentAccount.refresh()}
          >
            Повторить
          </Button>
        </div>
      )}
      {waiting}
      {dialog.logout.isFailed && leaveError}
      <div className={actionRow}>
        {settingsButton()}
        <Button
          variant="outline"
          disabled={dialog.isLeaving}
          onClick={() => void dialog.checkUnsent.run()}
        >
          Выйти
        </Button>
        <DialogClose asChild>
          <Button>Готово</Button>
        </DialogClose>
      </div>
    </>
  )
})

/** «Вход в Steady», also for the account whose session sso has closed. */
const SignInStep = observer(function SignInStep({
  dialog,
  form,
  waiting,
  settingsButton,
}: PartProps & { form: AccountForm }) {
  const { state } = currentAccount
  const lapsed = state.kind === 'signInRequired' ? state.account : null
  const { steps, checkSwitch } = dialog
  return (
    <form
      className="grid gap-4"
      onSubmit={form.handleSubmit(({ password }) => void checkSwitch.run(password))}
    >
      {lapsed && (
        <p className="text-sm text-muted-foreground">
          Сессия {lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
        </p>
      )}
      {lapsed && waiting}
      {steps.done && <p className="text-sm text-muted-foreground">{steps.done}</p>}
      <EmailField form={form} />
      <Field id="account-password" label="Пароль">
        <Input
          id="account-password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
          {...form.register('password')}
        />
      </Field>
      <SignInActions
        dialog={dialog}
        canLeave={lapsed !== null}
        // The password that did not come to mind is not the new one.
        forgetPassword={() => form.resetField('password')}
        settingsButton={settingsButton}
      />
    </form>
  )
})

/** Why the last sign-in did not work, and what there is to do now. */
const SignInActions = observer(function SignInActions({
  dialog,
  canLeave,
  forgetPassword,
  settingsButton,
}: Omit<PartProps, 'waiting'> & {
  /** Whether there is an account to sign out of. */
  canLeave: boolean
  forgetPassword: () => void
}) {
  const { login, logout, checkSwitch, checkUnsent, isBusy } = dialog
  return (
    <>
      {login.result === 'wrongPassword' && <Alert>Проверьте email и пароль.</Alert>}
      {(login.isFailed || checkSwitch.isFailed) && (
        <Alert>Не удалось войти. Повторите попытку.</Alert>
      )}
      {logout.isFailed && leaveError}
      <Button
        type="button"
        variant="link"
        size="sm"
        className="-mt-2 h-auto justify-self-start px-0"
        disabled={isBusy}
        onClick={() => {
          forgetPassword()
          dialog.showStep('reset')
        }}
      >
        Забыли пароль?
      </Button>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          className="mr-auto"
          disabled={isBusy}
          onClick={() => dialog.showStep('signUp')}
        >
          Создать аккаунт
        </Button>
        {canLeave && (
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => void checkUnsent.run()}
          >
            Выйти
          </Button>
        )}
        <Button type="submit" disabled={isBusy}>
          {login.isRunning ? 'Входим…' : 'Войти'}
        </Button>
      </div>
      <div className="flex border-t border-border pt-2">{settingsButton()}</div>
    </>
  )
})
