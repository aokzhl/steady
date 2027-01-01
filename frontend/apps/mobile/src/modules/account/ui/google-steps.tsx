import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import { Keyboard, Text } from 'react-native'
import { Action } from '@/shared/ui/action'
import { useColors } from '@/shared/ui/theme'
import type { AccountPage } from '../model/account-page'
import { CodeField, ErrorNote, Lead, Strong, type AccountForm } from './account-fields'
import { CodeNote, Resend, useNewCode } from './letter-code'

type StepProps = { page: AccountPage }

/** «Вход через Google»: the browser is over the page, or the device enters the account. */
export const WaitingStep = observer(function WaitingStep({ page }: StepProps) {
  const isEntering = page.google.entering !== null || page.google.opened !== null
  return (
    <>
      <Lead>
        {isEntering ? 'Входим…' : 'Продолжите в браузере. После входа вы вернётесь в Steady.'}
      </Lead>
      <Action
        wide
        label="Отмена"
        variant="outline"
        testID="cancel-google"
        disabled={page.isEntering}
        onPress={page.goBack}
      />
    </>
  )
})

/** «Аккаунта с этим Google ещё нет» */
export const AccountMissingStep = observer(function AccountMissingStep({ page }: StepProps) {
  const colors = useColors()
  const { google, isBusy } = page
  return (
    <>
      <Text
        accessibilityRole="header"
        style={{
          color: colors.foreground,
          fontSize: 21,
          lineHeight: 26,
          fontWeight: '700',
          letterSpacing: -0.6,
        }}
      >
        Аккаунта с этим Google ещё нет
      </Text>
      <Lead>
        Вы выбрали Google <Strong>{google.email}</Strong>. Создайте новый аккаунт Steady или войдите
        в существующий, и этот Google привяжется к нему.
      </Lead>
      <ErrorNote message={google.problem ?? ''} />
      <Action
        wide
        label={isBusy ? 'Создаём…' : 'Создать аккаунт'}
        testID="create-google-account"
        disabled={isBusy}
        onPress={page.createAccount}
      />
      <Action
        wide
        label="Войти в существующий"
        variant="outline"
        testID="choose-existing"
        disabled={isBusy}
        onPress={page.chooseExisting}
      />
    </>
  )
})

/** «Подтвердите email» of a Google that does not vouch for it. */
export const GoogleCodeStep = observer(function GoogleCodeStep({
  page,
  form,
}: StepProps & { form: AccountForm }) {
  const { google, isBusy } = page
  const { problem, sent, resendAt } = google.code
  const code = useNewCode(form, () => page.resendGoogleCode())
  // The browser may have come back over a step with the code of something else.
  useEffect(() => {
    if (form.getValues('code') !== '') code.renew()
    // Once, before anything is typed here.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const submit = form.handleSubmit(async ({ code }) => {
    Keyboard.dismiss()
    await page.enterGoogleCode(code)
  })
  return (
    <>
      <CodeNote
        email={google.email}
        sent={sent}
        before="Подтвердите, что email этого Google ваш. "
      />
      <CodeField
        key={code.key}
        form={form}
        testID="google-code"
        autoFocus
        editable={!page.isEntering}
        error={problem?.field === 'code' ? problem.text : undefined}
        onChangeText={() => google.code.forgetProblem()}
      />
      <ErrorNote message={problem?.field === 'form' ? problem.text : ''} />
      <Resend
        key={resendAt}
        until={resendAt}
        disabled={isBusy}
        onPress={() => void code.resend()}
      />
      <Action
        wide
        label={page.isEntering ? 'Входим…' : 'Подтвердить'}
        testID="confirm-google-code"
        disabled={isBusy}
        onPress={() => void submit()}
      />
    </>
  )
})
