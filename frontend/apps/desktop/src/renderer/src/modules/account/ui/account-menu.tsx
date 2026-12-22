import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { observer } from 'mobx-react-lite'
import { CircleUserRound, LogIn } from 'lucide-react'
import { signOutWarning } from '@steady/task-sync/delivery-note'
import type { Credentials } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

import { currentAccount } from '../model/current-account'

// The dialog's actions, the main one last as macOS places it.
const actionRow = 'flex flex-wrap justify-end gap-2'

type AccountMenuProps = {
  /**
   * Whether the user may leave the task space, asked before every sign-in and sign-out: it saves
   * what they entered, or asks them about it. It comes first, as what it saves may wait to be sent.
   */
  mayLeave: () => Promise<boolean>
}

export const AccountMenu = observer(function AccountMenu({ mayLeave }: AccountMenuProps) {
  const [open, setOpen] = useState(false)
  // Leaving an account waits for a confirmation while its task changes are not sent: by signing
  // out, or from a closed session by signing in to another account.
  const [unsentWarning, setUnsentWarning] = useState<{
    note: string
    leaveBy: 'signOut' | 'signIn'
  } | null>(null)
  const form = useForm<Credentials>({ defaultValues: { email: '', password: '' } })
  const lapsed =
    currentAccount.state.kind === 'signInRequired' ? currentAccount.state.account : null
  useEffect(() => {
    if (currentAccount.state.kind !== 'unavailable') void currentAccount.refresh()
  }, [])
  const { state } = currentAccount
  const login = useMutation({
    mutationFn: () => currentAccount.signIn(form.getValues()),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    onSuccess(signedIn) {
      if (signedIn) {
        changeOpen(false)
      } else {
        setUnsentWarning(null)
        form.resetField('password')
      }
    },
    onError() {
      setUnsentWarning(null)
      form.resetField('password')
    },
  })
  // Before signing in from a closed session, the email and its unsent changes decide whether to
  // warn first.
  const checkSwitch = useMutation({
    mutationFn: async () =>
      (await mayLeave()) && { note: await currentAccount.signInWarning(form.getValues('email')) },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess(left) {
      if (!left) return
      if (left.note) setUnsentWarning({ note: left.note, leaveBy: 'signIn' })
      else login.mutate()
    },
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
  const leaving = logout.isPending || checkUnsent.isPending
  const signingIn = login.isPending || checkSwitch.isPending
  const showAccount = state.kind === 'signedIn' || state.kind === 'unavailable'
  function changeOpen(next: boolean) {
    setOpen(next)
    if (next && (state.kind === 'signedIn' || state.kind === 'signInRequired')) {
      void currentAccount.refresh()
    } else if (!next) {
      setUnsentWarning(null)
      form.reset()
      login.reset()
      checkSwitch.reset()
      logout.reset()
      checkUnsent.reset()
    }
  }
  const leaveError = logout.isError && (
    <p role="alert" className="text-sm text-destructive">
      Не удалось сохранить выход на устройстве. Повторите попытку.
    </p>
  )
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!signingIn && !leaving) changeOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={state.kind === 'checking'}>
          {showAccount ? <CircleUserRound /> : <LogIn />}
          {showAccount ? 'Аккаунт' : 'Войти'}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="w-[min(24rem,calc(100vw-2rem))] gap-4">
        <DialogTitle>
          {unsentWarning?.leaveBy === 'signIn'
            ? 'Войти в другой аккаунт?'
            : unsentWarning
              ? 'Выйти из аккаунта?'
              : showAccount
                ? 'Аккаунт Steady'
                : 'Вход в Steady'}
        </DialogTitle>
        {unsentWarning?.leaveBy === 'signIn' ? (
          <>
            <p className="text-sm text-muted-foreground">{unsentWarning.note}</p>
            <div className={actionRow}>
              <Button variant="outline" disabled={signingIn} onClick={() => login.mutate()}>
                {login.isPending ? 'Входим…' : 'Войти'}
              </Button>
              <Button disabled={signingIn} onClick={() => setUnsentWarning(null)}>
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
            {state.kind === 'unavailable' && (
              <div className="grid gap-2">
                <p role="alert" className="text-sm text-destructive">
                  {state.scope
                    ? 'Не удалось проверить аккаунт в Focus.'
                    : 'Не удалось открыть локальный контекст аккаунта.'}
                </p>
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
            {leaveError}
            <div className={actionRow}>
              <Button variant="outline" disabled={leaving} onClick={() => checkUnsent.mutate()}>
                Выйти
              </Button>
              <DialogClose asChild>
                <Button>Готово</Button>
              </DialogClose>
            </div>
          </>
        ) : (
          <form className="grid gap-4" onSubmit={form.handleSubmit(() => checkSwitch.mutate())}>
            {lapsed && (
              <p className="text-sm text-muted-foreground">
                Сессия {lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
              </p>
            )}
            <div className="grid gap-2">
              <label htmlFor="account-email" className="text-sm font-medium">
                Email
              </label>
              <Input
                id="account-email"
                type="email"
                autoComplete="username"
                required
                maxLength={320}
                {...form.register('email')}
              />
            </div>
            <div className="grid gap-2">
              <label htmlFor="account-password" className="text-sm font-medium">
                Пароль
              </label>
              <Input
                id="account-password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={1024}
                {...form.register('password')}
              />
            </div>
            {login.isSuccess && !login.data && (
              <p role="alert" className="text-sm text-destructive">
                Проверьте email и пароль.
              </p>
            )}
            {login.isError && (
              <p role="alert" className="text-sm text-destructive">
                Не удалось войти. Повторите попытку.
              </p>
            )}
            {leaveError}
            <div className={actionRow}>
              {lapsed && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={leaving || signingIn}
                  onClick={() => checkUnsent.mutate()}
                >
                  Выйти
                </Button>
              )}
              <Button type="submit" disabled={signingIn}>
                {login.isPending ? 'Входим…' : 'Войти'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
})
