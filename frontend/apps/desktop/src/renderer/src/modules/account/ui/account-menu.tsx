import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { observer } from 'mobx-react-lite'
import { CircleUserRound, LogIn, X } from 'lucide-react'
import { signOutWarning } from '@steady/task-sync/delivery-note'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

import { AccountSteps, type AccountStep } from '../model/account-steps'
import { currentAccount } from '../model/current-account'
import { Alert, EmailField, Field, type AccountInput } from './account-fields'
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
  /**
   * Whether the user may leave the task space, asked before every sign-in and sign-out: it saves
   * what they entered, or asks them about it. It comes first, as what it saves may wait to be sent.
   */
  mayLeave: () => Promise<boolean>
  /** What of the space waits to be sent, for the account it belongs to. */
  waiting: ReactNode
  /** Opens «Настройки» in the place of the dialog. */
  onSettings: () => void
}

export const AccountMenu = observer(function AccountMenu({
  mayLeave,
  waiting,
  onSettings,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false)
  // Leaving an account waits for a confirmation while its task changes are not sent: by signing
  // out, or from a closed session by signing in to another account.
  const [unsentWarning, setUnsentWarning] = useState<
    | { note: string; leaveBy: 'signOut' }
    | { note: string; leaveBy: 'signIn'; password: string }
    | null
  >(null)
  const form = useForm<AccountInput>({ defaultValues: { email: '', password: '', code: '' } })
  const [steps] = useState(() => new AccountSteps())
  const lapsed =
    currentAccount.state.kind === 'signInRequired' ? currentAccount.state.account : null
  useEffect(() => {
    if (currentAccount.state.kind !== 'unavailable') void currentAccount.refresh()
  }, [])
  const { state } = currentAccount
  const login = useMutation({
    mutationFn: (password: string) =>
      currentAccount.signIn({ email: form.getValues('email'), password }),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    onSuccess(answer, password) {
      if (answer === 'signedIn') {
        const earlier = password !== form.getValues('password')
        changeOpen(false)
        return currentAccount.tellEarlierPassword(earlier)
      }
      if (settleDoubt('refused')) return
      if (answer === 'wrongPassword') return backToSignIn()
      // The password stays in the form: the account gets it together with the code.
      setUnsentWarning(null)
      form.resetField('code')
      codeRequest.mutate(() => steps.confirmBeforeSignIn(form.getValues('email')))
    },
    onError() {
      if (!settleDoubt('failed')) backToSignIn()
    },
  })
  // Requests of a registration and a password reset. A step keeps its own failures.
  const codeRequest = useMutation({
    mutationFn: (action: () => Promise<void>) => action(),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  })
  function resendCode() {
    codeRequest.mutate(() => steps.resend(form.getValues('email')))
  }
  /** Whether the step with the code goes on after a sign-in that was only to tell of the code. */
  function settleDoubt(answer: 'refused' | 'failed') {
    const next = steps.settleDoubt(answer, resendCode)
    if (next === false) return false
    setUnsentWarning(null)
    // What this sign-in met is not about the one the user asks for later.
    login.reset()
    checkSwitch.reset()
    if (next !== true) login.mutate(next)
    return true
  }
  function backToSignIn() {
    form.resetField('password')
    leaveCodeStep()
  }
  // An accepted code works once, so a sign-in that did not follow it starts over from here. The
  // password is still good when the user only stayed.
  function leaveCodeStep() {
    if (settleDoubt('failed')) return
    setUnsentWarning(null)
    form.resetField('code')
    if (steps.step !== 'signIn') steps.showSignInAfterCode()
  }
  function showStep(step: AccountStep) {
    login.reset()
    steps.show(step)
  }
  // Before signing in from a closed session, the email and its unsent changes decide whether to
  // warn first.
  const checkSwitch = useMutation({
    mutationFn: async (_password: string) =>
      (await mayLeave()) && { note: await currentAccount.signInWarning(form.getValues('email')) },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess(left, password) {
      if (!left) return leaveCodeStep()
      if (left.note) setUnsentWarning({ note: left.note, leaveBy: 'signIn', password })
      else login.mutate(password)
    },
    onError: leaveCodeStep,
  })
  const logout = useMutation({
    mutationFn: () => currentAccount.signOut(),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess: () => changeOpen(false),
  })
  // Before signing out, the count of unsent task changes decides whether to warn first.
  const checkUnsent = useMutation({
    mutationFn: async () =>
      (await mayLeave()) && { unsent: await currentAccount.unsentTaskChanges() },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess(left) {
      if (!left) return
      const email = 'account' in state ? (state.account?.email ?? null) : null
      const note = signOutWarning(left.unsent, email)
      if (note) setUnsentWarning({ note, leaveBy: 'signOut' })
      else logout.mutate()
    },
  })
  // The dialog opens for it only with something to ask or to tell.
  const { signOutAsked } = currentAccount
  const { mutate: leaveAccount } = checkUnsent
  useEffect(() => {
    if (!signOutAsked) return
    currentAccount.askSignOut(false)
    leaveAccount()
  }, [signOutAsked, leaveAccount])
  const toSettings = useRef(false)
  const settingsButton = (
    <Button
      type="button"
      variant="ghost"
      className="mr-auto"
      disabled={login.isPending || logout.isPending || codeRequest.isPending}
      onClick={() => {
        toSettings.current = true
        changeOpen(false)
      }}
    >
      Настройки…
    </Button>
  )
  const leaving = logout.isPending || checkUnsent.isPending
  const signingIn = login.isPending || checkSwitch.isPending
  const busy = signingIn || leaving || codeRequest.isPending
  const showAccount = state.kind === 'signedIn' || state.kind === 'unavailable'
  function changeOpen(next: boolean) {
    setOpen(next)
    if (next && (state.kind === 'signedIn' || state.kind === 'signInRequired')) {
      void currentAccount.refresh()
    } else if (!next) {
      setUnsentWarning(null)
      currentAccount.tellEarlierPassword(false)
      currentAccount.askSignIn(false)
      form.reset()
      steps.show('signIn')
      codeRequest.reset()
      login.reset()
      checkSwitch.reset()
      logout.reset()
      checkUnsent.reset()
    }
  }
  const leaveError = logout.isError && (
    <Alert>Не удалось сохранить выход на устройстве. Повторите попытку.</Alert>
  )
  const stepProps = {
    steps,
    form,
    run: codeRequest.mutate,
    pending: codeRequest.isPending,
  }
  const waitsForCode = steps.step === 'confirm' || steps.step === 'resetCode'
  const described = !unsentWarning && !showAccount && steps.step !== 'signIn'
  return (
    <Dialog
      // The offer to move takes its place, and it comes back after.
      open={
        currentAccount.guestImport === null &&
        (open ||
          currentAccount.signInAsked ||
          currentAccount.earlierPassword ||
          unsentWarning !== null ||
          logout.isError)
      }
      onOpenChange={(next) => {
        if (!busy) changeOpen(next)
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
          {unsentWarning?.leaveBy === 'signIn'
            ? 'Войти в другой аккаунт?'
            : unsentWarning
              ? 'Выйти из аккаунта?'
              : showAccount
                ? 'Аккаунт Steady'
                : stepTitles[steps.step]}
        </DialogTitle>
        {unsentWarning?.leaveBy === 'signIn' ? (
          <>
            <p className="text-sm text-muted-foreground">{unsentWarning.note}</p>
            <div className={actionRow}>
              <Button
                variant="outline"
                disabled={signingIn}
                onClick={() => login.mutate(unsentWarning.password)}
              >
                {login.isPending ? 'Входим…' : 'Войти'}
              </Button>
              <Button disabled={signingIn} onClick={leaveCodeStep}>
                Отмена
              </Button>
            </div>
          </>
        ) : unsentWarning ? (
          <>
            <p className="text-sm text-muted-foreground">{unsentWarning.note}</p>
            {leaveError}
            <div className={actionRow}>
              <Button variant="outline" disabled={leaving} onClick={() => logout.mutate()}>
                Выйти
              </Button>
              <Button disabled={leaving} onClick={() => setUnsentWarning(null)}>
                Отмена
              </Button>
            </div>
          </>
        ) : showAccount ? (
          <>
            {state.account && (
              <p className="flex items-center gap-2 text-sm">
                <CircleUserRound className="size-4 text-muted-foreground" aria-hidden />
                {state.account.email}
              </p>
            )}
            {currentAccount.earlierPassword && (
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
            {leaveError}
            <div className={actionRow}>
              {settingsButton}
              <Button variant="outline" disabled={leaving} onClick={() => checkUnsent.mutate()}>
                Выйти
              </Button>
              <DialogClose asChild>
                <Button>Готово</Button>
              </DialogClose>
            </div>
          </>
        ) : waitsForCode ? (
          <CodeStep
            key={steps.step}
            {...stepProps}
            onSignIn={checkSwitch.mutate}
            signingIn={signingIn}
          />
        ) : steps.step !== 'signIn' ? (
          <RequestCodeStep key={steps.step} {...stepProps} />
        ) : (
          <form
            className="grid gap-4"
            onSubmit={form.handleSubmit(({ password }) => checkSwitch.mutate(password))}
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
            {login.data === 'wrongPassword' && <Alert>Проверьте email и пароль.</Alert>}
            {(login.isError || checkSwitch.isError) && (
              <Alert>Не удалось войти. Повторите попытку.</Alert>
            )}
            {leaveError}
            <Button
              type="button"
              variant="link"
              size="sm"
              className="-mt-2 h-auto justify-self-start px-0"
              disabled={busy}
              onClick={() => {
                // The password that did not come to mind is not the new one.
                form.resetField('password')
                showStep('reset')
              }}
            >
              Забыли пароль?
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                className="mr-auto"
                disabled={busy}
                onClick={() => showStep('signUp')}
              >
                Создать аккаунт
              </Button>
              {lapsed && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => checkUnsent.mutate()}
                >
                  Выйти
                </Button>
              )}
              <Button type="submit" disabled={busy}>
                {login.isPending ? 'Входим…' : 'Войти'}
              </Button>
            </div>
            <div className="flex border-t border-border pt-2">{settingsButton}</div>
          </form>
        )}
        {!unsentWarning && !showAccount && (
          // Last, so that the first field gets the focus.
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Закрыть"
              disabled={busy}
              className="absolute top-2 right-2 text-muted-foreground"
            >
              <X />
            </Button>
          </DialogClose>
        )}
      </DialogContent>
    </Dialog>
  )
})
