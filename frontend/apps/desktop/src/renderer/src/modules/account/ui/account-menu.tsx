import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { observer } from 'mobx-react-lite'
import { signOutWarning } from '@steady/task-sync/delivery-note'
import type { Credentials } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

import { currentAccount } from '../model/current-account'

export const AccountMenu = observer(function AccountMenu() {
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
    mutationFn: () => currentAccount.signInWarning(form.getValues('email')),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess(note) {
      if (note) setUnsentWarning({ note, leaveBy: 'signIn' })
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
    mutationFn: () => currentAccount.unsentTaskChanges(),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess(unsent) {
      const email = 'account' in state ? (state.account?.email ?? null) : null
      const note = signOutWarning(unsent, email)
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
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!signingIn && !leaving) changeOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" disabled={state.kind === 'checking'}>
          {showAccount ? 'Аккаунт' : 'Войти'}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle className="text-heading font-semibold">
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
            <p>{unsentWarning.note}</p>
            <Button variant="outline" disabled={signingIn} onClick={() => login.mutate()}>
              {login.isPending ? 'Входим…' : 'Войти'}
            </Button>
            <Button disabled={signingIn} onClick={() => setUnsentWarning(null)}>
              Отмена
            </Button>
          </>
        ) : unsentWarning ? (
          <>
            <p>{unsentWarning.note}</p>
            <Button variant="outline" disabled={leaving} onClick={() => logout.mutate()}>
              Выйти
            </Button>
            {logout.isError && (
              <p role="alert">Не удалось сохранить выход на устройстве. Повторите попытку.</p>
            )}
            <Button disabled={leaving} onClick={() => setUnsentWarning(null)}>
              Отмена
            </Button>
          </>
        ) : showAccount ? (
          <>
            {state.account && <p>{state.account.email}</p>}
            {state.kind === 'unavailable' && (
              <>
                <p role="alert">
                  {state.scope
                    ? 'Не удалось проверить аккаунт в Focus.'
                    : 'Не удалось открыть локальный контекст аккаунта.'}
                </p>
                <Button onClick={() => void currentAccount.refresh()}>Повторить</Button>
              </>
            )}
            <Button variant="outline" disabled={leaving} onClick={() => checkUnsent.mutate()}>
              Выйти
            </Button>
            {logout.isError && (
              <p role="alert">Не удалось сохранить выход на устройстве. Повторите попытку.</p>
            )}
            <DialogClose asChild>
              <Button>Готово</Button>
            </DialogClose>
          </>
        ) : (
          <form className="grid gap-3" onSubmit={form.handleSubmit(() => checkSwitch.mutate())}>
            {lapsed && (
              <p>
                Сессия {lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
              </p>
            )}
            <label htmlFor="account-email">Email</label>
            <Input
              id="account-email"
              type="email"
              autoComplete="username"
              required
              maxLength={320}
              {...form.register('email')}
            />
            <label htmlFor="account-password">Пароль</label>
            <Input
              id="account-password"
              type="password"
              autoComplete="current-password"
              required
              maxLength={1024}
              {...form.register('password')}
            />
            {login.isSuccess && !login.data && <p role="alert">Проверьте email и пароль.</p>}
            {login.isError && <p role="alert">Не удалось войти. Повторите попытку.</p>}
            <Button type="submit" disabled={signingIn}>
              {login.isPending ? 'Входим…' : 'Войти'}
            </Button>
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
            {logout.isError && (
              <p role="alert">Не удалось сохранить выход на устройстве. Повторите попытку.</p>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
})
