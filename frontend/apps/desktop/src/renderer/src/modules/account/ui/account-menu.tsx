import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { signIn, type Credentials } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

import { accountOptions } from '../account-options'

export function AccountMenu() {
  const [open, setOpen] = useState(false)
  const [newLogin, setNewLogin] = useState(false)
  const form = useForm<Credentials>({ defaultValues: { email: '', password: '' } })
  const client = useQueryClient()
  const account = useQuery(accountOptions())
  const login = useMutation({
    mutationFn: () => signIn(form.getValues()),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    onSuccess(user) {
      if (user) {
        client.setQueryData(accountOptions().queryKey, user)
        changeOpen(false)
      } else {
        form.resetField('password')
      }
    },
    onError() {
      form.resetField('password')
    },
  })
  const checkingAccount = !newLogin && (account.data || account.isError)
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
        <Button variant="ghost" disabled={account.isPending}>
          {account.data || account.isError ? 'Аккаунт' : 'Войти'}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle className="text-heading font-semibold">
          {checkingAccount ? 'Аккаунт Steady' : 'Вход в Steady'}
        </DialogTitle>
        {account.isError && !newLogin ? (
          <>
            <p role="alert">Не удалось проверить аккаунт в Focus.</p>
            <Button onClick={() => void account.refetch()}>Повторить</Button>
            <Button variant="outline" onClick={() => setNewLogin(true)}>
              Войти снова
            </Button>
          </>
        ) : account.data && !newLogin ? (
          <>
            <p>{account.data.email}</p>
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
}
