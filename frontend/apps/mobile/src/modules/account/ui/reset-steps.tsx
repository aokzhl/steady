import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { Keyboard } from 'react-native'
import { Action } from '@/shared/ui/action'
import type { PasswordReset } from '../model/password-reset'
import {
  CodeField,
  EmailField,
  ErrorNote,
  Lead,
  NewPasswordField,
  PasswordOwner,
} from './account-fields'
import type { AccountForm } from './account-fields'
import { CodeNote, Resend } from './letter-code'

type StepProps = { reset: PasswordReset; form: AccountForm }

/** The first step of «Восстановление пароля»: where to send the code. */
export const EmailStep = observer(function EmailStep({ reset, form }: StepProps) {
  const { problem, pending } = reset
  const submit = form.handleSubmit(async ({ email }) => {
    Keyboard.dismiss()
    await reset.requestCode(email.trim())
  })
  return (
    <>
      <Lead>Мы отправим код для нового пароля, если такой аккаунт есть.</Lead>
      <EmailField
        form={form}
        testID="reset-email"
        autoFocus
        editable={pending === null}
        error={problem?.field === 'email' ? problem.text : undefined}
        onChangeText={() => reset.forgetProblem()}
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
      />
      <ErrorNote message={problem?.field === 'form' ? problem.text : ''} />
      <Action
        label="У меня есть код"
        variant="link"
        testID="have-code"
        disabled={pending !== null}
        onPress={() => void form.handleSubmit(({ email }) => reset.enterCode(email.trim()))()}
      />
      <Action
        wide
        label={pending ? 'Отправляем…' : problem?.field === 'form' ? 'Повторить' : 'Получить код'}
        testID="request-code"
        disabled={pending !== null}
        onPress={() => void submit()}
      />
    </>
  )
})

type CodeStepProps = StepProps & {
  /** Signs in with the password that came with the code. */
  signIn: (password: string) => Promise<void>
  signingIn: boolean
}

/** The second step of «Восстановление пароля»: the code from the letter and the new password. */
export const CodeStep = observer(function CodeStep(props: CodeStepProps) {
  const { reset, form, signIn, signingIn } = props
  const { problem, pending, email, sent } = reset
  /** Each code is typed into a field of its own, which starts empty and takes the focus. */
  const [codes, startCode] = useState(0)
  const entered = signingIn || pending === 'redeem'
  const busy = entered || pending !== null
  const submit = form.handleSubmit(async (entry) => {
    Keyboard.dismiss()
    const password = await reset.redeem(entry)
    if (password !== null) await signIn(password)
  })
  async function resend() {
    if (!(await reset.requestCode(email))) return
    form.resetField('code')
    startCode((count) => count + 1)
  }
  return (
    <>
      <PasswordOwner email={email} />
      <CodeNote email={email} sent={sent} />
      <CodeField
        key={codes}
        form={form}
        testID="reset-code"
        autoFocus
        // A request for one more code leaves the focus where it is.
        editable={!entered}
        error={problem?.field === 'code' ? problem.text : undefined}
        onChangeText={() => reset.forgetProblem()}
      />
      <NewPasswordField
        form={form}
        testID="new-password"
        editable={!entered}
        onSubmitEditing={() => void submit()}
      />
      <ErrorNote message={problem?.field === 'form' ? problem.text : ''} />
      <Resend
        key={reset.resendAt}
        until={reset.resendAt}
        disabled={busy}
        onPress={() => void resend()}
      />
      <Action
        wide
        label={signingIn ? 'Входим…' : pending === 'redeem' ? 'Меняем пароль…' : 'Сменить пароль'}
        testID="change-password"
        disabled={busy}
        onPress={() => void submit()}
      />
    </>
  )
})
