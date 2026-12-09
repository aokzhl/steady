import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { getAccount, signIn, type Credentials } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

export function AccountMenu() {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const form = useForm<Credentials>({ defaultValues: { email: '', password: '' } })
  const client = useQueryClient()
  const key = ['account'] as const
  const account = useQuery({ queryKey: key, queryFn: getAccount, retry: false, staleTime: 0 })
  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) {
      form.reset()
      setError('')
    }
  }
  async function submit(values: Credentials) {
    setError('')
    try {
      const user = await signIn(values)
      if (!user) {
        form.resetField('password')
        setError('Проверьте email и пароль.')
        return
      }
      client.setQueryData(key, user)
      changeOpen(false)
    } catch {
      form.resetField('password')
      setError('Не удалось войти. Повторите попытку.')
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
          {account.data || account.isError ? 'Аккаунт Steady' : 'Вход в Steady'}
        </DialogTitle>
        {account.isError ? (
          <>
            <p role="alert">Не удалось проверить аккаунт в Focus.</p>
            <Button onClick={() => void account.refetch()}>Повторить</Button>
          </>
        ) : account.data ? (
          <>
            <p>{account.data.email}</p>
            <DialogClose asChild>
              <Button>Готово</Button>
            </DialogClose>
          </>
        ) : (
          <form className="grid gap-3" onSubmit={form.handleSubmit(submit)}>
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
            {error && <p role="alert">{error}</p>}
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Входим…' : 'Войти'}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
