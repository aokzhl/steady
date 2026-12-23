import { useEffect, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { useWatch } from 'react-hook-form'

import { Button } from '@/shared/ui/button'
import { DialogDescription } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'

import { tooManyRequests, type AccountSteps } from '../model/account-steps'
import { Alert, EmailField, Field, NewPasswordField, type AccountForm } from './account-fields'

type StepProps = {
  steps: AccountSteps
  form: AccountForm
  /** Runs a request of this step; `pending` until it ends. */
  run: (action: () => Promise<void>) => void
  pending: boolean
}

const linkButton = 'h-auto justify-self-start px-0'
const twoActions = 'flex flex-wrap items-center justify-between gap-2'

/** «Регистрация» and the first step of «Восстановление пароля»: both ask for a letter. */
export const RequestCodeStep = observer(function RequestCodeStep(props: StepProps) {
  const { steps, form, run, pending } = props
  const { problem } = steps
  const registers = steps.step === 'signUp'
  const main = registers ? 'Создать аккаунт' : 'Получить код'
  return (
    <form
      className="grid gap-4"
      onSubmit={form.handleSubmit(({ email, password }) =>
        run(() => (registers ? steps.register({ email, password }) : steps.requestReset(email))),
      )}
    >
      <DialogDescription>
        {registers
          ? 'Мы отправим на email код подтверждения.'
          : 'Мы отправим код для нового пароля, если такой аккаунт есть.'}
      </DialogDescription>
      <EmailField
        form={form}
        problem={problem?.field === 'email' ? problem.text : undefined}
        onEdit={() => steps.forgetProblem()}
      />
      {registers && <NewPasswordField form={form} label="Пароль" />}
      {problem?.field === 'form' && <Alert>{problem.text}</Alert>}
      {steps.limited && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className={linkButton}
          disabled={pending}
          onClick={form.handleSubmit(() => steps.enterLastCode())}
        >
          У меня есть код
        </Button>
      )}
      <div className={twoActions}>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => {
            form.clearErrors()
            steps.show('signIn')
          }}
        >
          {registers ? 'У меня есть аккаунт' : 'Назад ко входу'}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? 'Отправляем…' : problem?.field === 'form' ? 'Повторить' : main}
        </Button>
      </div>
    </form>
  )
})

type CodeStepProps = StepProps & {
  /** Signs in with the password that came with the code. */
  onSignIn: (password: string) => void
  signingIn: boolean
}

/** «Подтвердите email» and the second step of «Восстановление пароля». */
export const CodeStep = observer(function CodeStep(props: CodeStepProps) {
  const { steps, form, run, pending, onSignIn, signingIn } = props
  const { problem } = steps
  const confirms = steps.step === 'confirm'
  const [email, code] = useWatch({ control: form.control, name: ['email', 'code'] })
  const codeProblem = problem?.field === 'code'
  const busy = pending || signingIn
  return (
    <form
      className="grid gap-4"
      onSubmit={form.handleSubmit((entry) =>
        run(async () => {
          const password = await steps.redeem(entry)
          if (password !== null) onSignIn(password)
          else form.setFocus('code')
        }),
      )}
    >
      <DialogDescription className="break-words">
        {steps.sent ? 'Код из 6 цифр отправлен на ' : 'Введите последний код, отправленный на '}
        <strong className="text-foreground">{email.trim()}</strong>.
        {confirms && (
          <>
            {' '}
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto px-0"
              disabled={busy}
              onClick={() => {
                form.resetField('code')
                steps.show('signUp')
              }}
            >
              Изменить email
            </Button>
          </>
        )}
      </DialogDescription>
      <p role="status" className="sr-only">
        {steps.sent && `Код из 6 цифр отправлен на ${email.trim()}.`}
      </p>
      <Field id="account-code" label="Код">
        <Input
          id="account-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          className="h-11 text-center text-2xl font-semibold tracking-[0.5em] tabular-nums md:text-2xl"
          aria-invalid={codeProblem ? true : undefined}
          aria-describedby={codeProblem ? 'account-code-problem' : undefined}
          {...form.register('code', {
            onChange: (event: { target: HTMLInputElement }) => {
              // A code pasted from the letter may come with spaces.
              form.setValue('code', event.target.value.replace(/\D/g, '').slice(0, 6))
              steps.forgetProblem()
            },
          })}
        />
        {codeProblem && <Alert id="account-code-problem">{problem.text}</Alert>}
      </Field>
      {!confirms && <NewPasswordField form={form} label="Новый пароль" />}
      {problem?.field === 'form' && <Alert>{problem.text}</Alert>}
      <Resend
        key={steps.resendAt}
        until={steps.resendAt}
        disabled={busy}
        onResend={() => {
          form.resetField('code')
          // The button is about to be disabled, which would drop the focus out of the form.
          form.setFocus('code')
          const password = steps.signsInBeforeResend()
          if (password !== null) onSignIn(password)
          else run(() => steps.resend(email))
        }}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="submit" disabled={busy || code.length !== 6}>
          {signingIn ? 'Входим…' : confirms ? 'Подтвердить' : 'Сменить пароль'}
        </Button>
      </div>
    </form>
  )
})

type ResendProps = { until: number; disabled: boolean; onResend: () => void }

function Resend({ until, disabled, onResend }: ResendProps) {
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
