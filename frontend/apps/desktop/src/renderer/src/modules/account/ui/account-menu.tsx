import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { observer } from 'mobx-react-lite'
import type { Credentials } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

import { currentAccount } from '../current-account'

export const AccountMenu = observer(function AccountMenu() {
  const [open, setOpen] = useState(false)
  const [newLogin, setNewLogin] = useState(false)
  const form = useForm<Credentials>({ defaultValues: { email: '', password: '' } })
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
        form.resetField('password')
      }
    },
    onError() {
      form.resetField('password')
    },
  })
  const showAccount = state.kind === 'signedIn' || state.kind === 'unavailable'
  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) {
      form.reset()
      login.reset()
      setNewLogin(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" disabled={state.kind === 'checking'}>
          {showAccount ? 'Аккаунт' : 'Войти'}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle className="text-heading font-semibold">
          {showAccount && !newLogin ? 'Аккаунт Steady' : 'Вход в Steady'}
        </DialogTitle>
        {state.kind === 'unavailable' && !newLogin ? (
          <>
            <p role="alert">Не удалось проверить аккаунт в Focus.</p>
            <Button onClick={() => void currentAccount.refresh()}>Повторить</Button>
            <Button variant="outline" onClick={() => setNewLogin(true)}>
              Войти снова
            </Button>
          </>
        ) : state.kind === 'signedIn' && !newLogin ? (
          <>
            <p>{state.account.email}</p>
            <DialogClose asChild>
              <Button>Готово</Button>
            </DialogClose>
          </>
        ) : (
          <form className="grid gap-3" onSubmit={form.handleSubmit(() => login.mutate())}>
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
            <Button type="submit" disabled={login.isPending}>
              {login.isPending ? 'Входим…' : 'Войти'}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
})
