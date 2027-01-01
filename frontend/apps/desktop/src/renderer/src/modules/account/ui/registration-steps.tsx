import { observer } from 'mobx-react-lite'
import { useWatch } from 'react-hook-form'

import { Button } from '@/shared/ui/button'
import { DialogDescription } from '@/shared/ui/dialog'

import type { AccountDialog } from '../model/account-dialog'
import {
  Alert,
  CodeField,
  EmailField,
  linkButton,
  NewPasswordField,
  Resend,
  twoActions,
  type AccountForm,
} from './account-fields'
import { GoogleButton } from './google-button'

type StepProps = { dialog: AccountDialog; form: AccountForm }

/** «Регистрация» and the first step of «Восстановление пароля»: both ask for a letter. */
export const RequestCodeStep = observer(function RequestCodeStep({ dialog, form }: StepProps) {
  const { steps, codeRequest } = dialog
  const pending = codeRequest.isRunning
  const { problem } = steps
  const registers = steps.step === 'signUp'
  const main = registers ? 'Создать аккаунт' : 'Получить код'
  return (
    <form
      className="grid gap-4"
      onSubmit={form.handleSubmit(
        ({ email, password }) =>
          void codeRequest.run(() =>
            registers ? steps.register({ email, password }) : steps.requestReset(email),
          ),
      )}
    >
      {registers && <GoogleButton dialog={dialog} />}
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

/** «Подтвердите email» and the second step of «Восстановление пароля». */
export const CodeStep = observer(function CodeStep({ dialog, form }: StepProps) {
  const { steps, google } = dialog
  const { problem } = steps
  const confirms = steps.step === 'confirm'
  const [email, code] = useWatch({ control: form.control, name: ['email', 'code'] })
  const codeProblem = problem?.field === 'code'
  const busy = dialog.codeRequest.isRunning || dialog.isSigningIn
  return (
    <form
      className="grid gap-4"
      onSubmit={form.handleSubmit(async (entry) => {
        if (!(await dialog.enterCode(entry))) form.setFocus('code')
      })}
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
                // With a Google to link, the person was signing in to an account there is.
                steps.show(google.step === 'existing' ? 'signIn' : 'signUp')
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
      <CodeField
        form={form}
        problem={codeProblem ? problem.text : undefined}
        onEdit={() => steps.forgetProblem()}
      />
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
          dialog.resendCode()
        }}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="submit" disabled={busy || code.length !== 6}>
          {dialog.isSigningIn ? 'Входим…' : confirms ? 'Подтвердить' : 'Сменить пароль'}
        </Button>
      </div>
    </form>
  )
})
