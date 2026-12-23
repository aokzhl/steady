import type { ReactNode } from 'react'
import { useFormState, type UseFormReturn } from 'react-hook-form'

import { newPasswordProblem } from '@/shared/api'
import { Input } from '@/shared/ui/input'

/** What the steps of the account dialog share. It lives only while the dialog is open. */
export type AccountInput = { email: string; password: string; code: string }
export type AccountForm = UseFormReturn<AccountInput>

export function Alert({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {children}
    </p>
  )
}

type FieldProps = { id: string; label: string; children: ReactNode }

export function Field({ id, label, children }: FieldProps) {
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

export function EmailField({ form, problem, onEdit }: EmailFieldProps) {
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
export function NewPasswordField({ form, label }: { form: AccountForm; label: string }) {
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
