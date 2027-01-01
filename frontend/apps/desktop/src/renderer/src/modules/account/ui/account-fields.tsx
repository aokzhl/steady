import { useEffect, useState, type ReactNode } from 'react'
import { useFormState, type UseFormReturn } from 'react-hook-form'

import { newPasswordProblem } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { AccountInput } from '../model/account-dialog'
import { tooManyRequests } from '../model/account-steps'

export type AccountForm = UseFormReturn<AccountInput>

export const linkButton = 'h-auto justify-self-start px-0'
export const twoActions = 'flex flex-wrap items-center justify-between gap-2'

export const Alert = ({ id, children }: { id?: string; children: ReactNode }) => {
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {children}
    </p>
  )
}

type FieldProps = { id: string; label: string; children: ReactNode }

export const Field = ({ id, label, children }: FieldProps) => {
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  )
}

type EmailFieldProps = { form: AccountForm; problem?: string | undefined; onEdit?: () => void }

export const EmailField = ({ form, problem, onEdit }: EmailFieldProps) => {
  return (
    <Field id="account-email" label="Email">
      <Input
        id="account-email"
        type="email"
        autoComplete="username"
        autoFocus
        required
        maxLength={320}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? 'account-email-problem' : undefined}
        {...form.register('email', { onChange: () => onEdit?.() })}
      />
      {problem && <Alert id="account-email-problem">{problem}</Alert>}
    </Field>
  )
}

const newPasswordErrors = {
  short: 'Пароль короче 8 символов.',
  long: 'Пароль длиннее 1024 символов.',
}

/** The password of a new account or after a reset. sso takes it by its length alone. */
export const NewPasswordField = ({ form, label }: { form: AccountForm; label: string }) => {
  const { errors } = useFormState({ control: form.control, name: 'password' })
  const error = errors.password
  return (
    <Field id="account-new-password" label={label}>
      <Input
        id="account-new-password"
        type="password"
        autoComplete="new-password"
        required
        aria-invalid={error ? true : undefined}
        aria-describedby="account-new-password-hint"
        {...form.register('password', {
          validate: (password) => {
            const problem = newPasswordProblem(password)
            return problem ? newPasswordErrors[problem] : true
          },
        })}
      />
      {error ? (
        <Alert id="account-new-password-hint">{error.message}</Alert>
      ) : (
        <p id="account-new-password-hint" className="text-xs text-muted-foreground">
          Не короче 8 символов
        </p>
      )}
    </Field>
  )
}

type CodeFieldProps = { form: AccountForm; problem?: string | undefined; onEdit: () => void }

/** The six digits from a letter. */
export const CodeField = ({ form, problem, onEdit }: CodeFieldProps) => {
  return (
    <Field id="account-code" label="Код">
      <Input
        id="account-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        className="h-11 text-center text-2xl font-semibold tracking-[0.5em] tabular-nums md:text-2xl"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? 'account-code-problem' : undefined}
        {...form.register('code', {
          onChange: (event: { target: HTMLInputElement }) => {
            // A code pasted from the letter may come with spaces.
            form.setValue('code', event.target.value.replace(/\D/g, '').slice(0, 6))
            onEdit()
          },
        })}
      />
      {problem && <Alert id="account-code-problem">{problem}</Alert>}
    </Field>
  )
}

type ResendProps = { until: number; disabled: boolean; onResend: () => void }

/** One more letter, once sso sends it. */
export const Resend = ({ until, disabled, onResend }: ResendProps) => {
  const [now, setNow] = useState(Date.now)
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  if (left > 60) return <p className="text-sm text-muted-foreground">{tooManyRequests(left)}</p>
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className={linkButton}
      disabled={disabled || left > 0}
      onClick={onResend}
    >
      {left > 0 ? `Отправить код ещё раз через ${clock}` : 'Отправить код ещё раз'}
    </Button>
  )
}
