import { observer } from 'mobx-react-lite'
import { useEffect, useRef, useState } from 'react'
import { Keyboard, Text } from 'react-native'
import { announce } from '@/shared/lib/announcement'
import { Action } from '@/shared/ui/action'
import { useColors } from '@/shared/ui/theme'
import { limitNote, type PasswordReset } from '../model/password-reset'
import {
  CodeField,
  EmailField,
  ErrorNote,
  Lead,
  NewPasswordField,
  PasswordOwner,
} from './account-fields'
import type { AccountForm } from './account-fields'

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
  const colors = useColors()
  /** Each code is typed into a field of its own, which starts empty and takes the focus. */
  const [codes, startCode] = useState(0)
  const entered = signingIn || pending === 'redeem'
  const busy = entered || pending !== null
  useEffect(() => {
    if (sent > 0) announce(`Код из 6 цифр отправлен на ${email}.`)
  }, [sent, email])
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
  const address = <Text style={{ color: colors.foreground, fontWeight: '600' }}>{email}</Text>
  return (
    <>
      <PasswordOwner email={email} />
      <Lead>
        {sent > 0 ? 'Код из 6 цифр отправлен на ' : 'Введите последний код, отправленный на '}
        {address}.
      </Lead>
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

const resendLabel = 'Отправить код ещё раз'

function Resend({
  until,
  disabled,
  onPress,
}: {
  until: number
  disabled: boolean
  onPress: () => void
}) {
  const [now, setNow] = useState(Date.now)
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  const waits = left > 0
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waits])
  // Until a minute is left the limit stands in place of the button.
  const limit = left > 60 ? limitNote(left) : ''
  const limited = limit !== ''
  useEffect(() => {
    if (limited) announce(limitNote((until - Date.now()) / 1000))
  }, [limited, until])
  // Told once, when the button starts to work.
  const waited = useRef(waits)
  useEffect(() => {
    if (waited.current && !waits) announce('Код можно отправить ещё раз.')
    waited.current = waits
  }, [waits])
  if (limited) return <Lead>{limit}</Lead>
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <Action
      label={waits ? `${resendLabel} через ${clock}` : resendLabel}
      // A screen reader would tell every second.
      accessibilityLabel={resendLabel}
      accessibilityHint={waits ? 'Можно через минуту' : undefined}
      variant="link"
      testID="resend-code"
      disabled={disabled || waits}
      onPress={onPress}
    />
  )
}
