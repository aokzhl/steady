import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { Keyboard } from 'react-native'
import { Action } from '@/shared/ui/action'
import type { AccountPage } from '../model/account-page'
import {
  CodeField,
  EmailField,
  ErrorNote,
  Lead,
  NewPasswordField,
  PasswordOwner,
  type AccountForm,
} from './account-fields'
import { GoogleButton } from './google-button'
import { CodeNote, Resend } from './letter-code'

type StepProps = { page: AccountPage; form: AccountForm }

/** «Регистрация» */
export const SignUpStep = observer(function SignUpStep({ page, form }: StepProps) {
  const { steps, isBusy, codeRequest } = page
  const { problem } = steps
  const submit = form.handleSubmit(async ({ email, password }) => {
    Keyboard.dismiss()
    page.google.forgetProblem()
    await page.register({ email: email.trim(), password })
  })
  return (
    <>
      <GoogleButton page={page} />
      <Lead>Мы отправим на email код подтверждения.</Lead>
      <EmailField
        form={form}
        testID="sign-up-email"
        editable={!isBusy}
        error={problem?.field === 'email' ? problem.text : undefined}
        onChangeText={() => steps.forgetProblem()}
      />
      <NewPasswordField
        form={form}
        label="Пароль"
        testID="sign-up-password"
        editable={!isBusy}
        onSubmitEditing={() => void submit()}
      />
      <ErrorNote message={problem?.field === 'form' ? problem.text : ''} />
      {steps.limited && (
        <Action
          label="У меня есть код"
          variant="link"
          testID="have-code"
          disabled={isBusy}
          onPress={() => void form.handleSubmit(page.enterLastCode)()}
        />
      )}
      <Action
        wide
        label={
          codeRequest.isRunning
            ? 'Отправляем…'
            : problem?.field === 'form'
              ? 'Повторить'
              : 'Создать аккаунт'
        }
        testID="submit-sign-up"
        disabled={isBusy}
        onPress={() => void submit()}
      />
      <Action
        wide
        label="У меня есть аккаунт"
        variant="text"
        testID="have-account"
        disabled={isBusy}
        onPress={page.goBack}
      />
    </>
  )
})

/** «Подтвердите email»: the code of the registration, after which the person is signed in. */
export const ConfirmStep = observer(function ConfirmStep({ page, form }: StepProps) {
  const { steps, isBusy } = page
  const { problem, sent, resendAt } = steps
  const [email] = useState(() => form.getValues('email').trim())
  /** Each code is typed into a field of its own, which starts empty and takes the focus. */
  const [codes, startCode] = useState(0)
  const submit = form.handleSubmit(async ({ code, password }) => {
    Keyboard.dismiss()
    await page.enterCode({ email, code, password })
  })
  return (
    <>
      <PasswordOwner email={email} />
      <CodeNote email={email} sent={Number(sent)} />
      <Action
        label="Изменить email"
        variant="link"
        testID="change-email"
        disabled={isBusy}
        onPress={page.changeEmail}
      />
      <CodeField
        key={codes}
        form={form}
        testID="confirm-code"
        autoFocus
        editable={!page.isEntering}
        error={problem?.field === 'code' ? problem.text : undefined}
        onChangeText={() => steps.forgetProblem()}
      />
      <ErrorNote message={problem?.field === 'form' ? problem.text : ''} />
      <Resend
        key={resendAt}
        until={resendAt}
        disabled={isBusy}
        onPress={() => {
          form.resetField('code')
          startCode((count) => count + 1)
          page.resendCode(email)
        }}
      />
      <Action
        wide
        label={page.isEntering ? 'Входим…' : 'Подтвердить'}
        testID="confirm-email"
        disabled={isBusy}
        onPress={() => void submit()}
      />
    </>
  )
})
