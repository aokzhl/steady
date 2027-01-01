import { useEffect, type ReactNode } from 'react'
import { observer } from 'mobx-react-lite'
import { useWatch } from 'react-hook-form'

import { Button } from '@/shared/ui/button'
import { DialogDescription } from '@/shared/ui/dialog'
import type { AccountDialog } from '../model/account-dialog'
import { Alert, CodeField, Resend, twoActions, type AccountForm } from './account-fields'

type StepProps = { dialog: AccountDialog }

const actionRow = 'flex flex-wrap justify-end gap-2'

const Strong = ({ children }: { children: ReactNode }) => (
  <strong className="font-semibold break-words text-foreground">{children}</strong>
)

/** «Вход через Google»: the person is in the browser, or the device enters the account. */
export const WaitingStep = observer(function WaitingStep({ dialog }: StepProps) {
  const isEntering = dialog.google.entering !== null
  return (
    <>
      <DialogDescription>
        {isEntering
          ? 'Входим…'
          : 'Продолжите в браузере. После входа вы вернётесь в Steady. Если закрыли страницу, нажмите «Отмена» и начните снова.'}
      </DialogDescription>
      <div className={actionRow}>
        <Button
          type="button"
          variant="outline"
          disabled={dialog.isSigningIn}
          onClick={() => dialog.leaveGoogle()}
        >
          Отмена
        </Button>
      </div>
    </>
  )
})

/** «Аккаунта с этим Google ещё нет». */
export const AccountMissingStep = observer(function AccountMissingStep({ dialog }: StepProps) {
  const { google, isBusy } = dialog
  return (
    <>
      <DialogDescription>
        Вы выбрали Google <Strong>{google.email}</Strong>. Создайте новый аккаунт Steady или войдите
        в существующий, и этот Google привяжется к нему.
      </DialogDescription>
      {google.problem && <Alert>{google.problem}</Alert>}
      <div className={actionRow}>
        <Button type="button" variant="outline" disabled={isBusy} onClick={dialog.chooseExisting}>
          Войти в существующий
        </Button>
        <Button type="button" autoFocus disabled={isBusy} onClick={dialog.createAccount}>
          {dialog.isSigningIn ? 'Создаём…' : 'Создать аккаунт'}
        </Button>
      </div>
    </>
  )
})

/** What «Войти в существующий» does with the Google. */
export const ExistingNote = ({ email }: { email: string }) => (
  <DialogDescription>
    Войдите, и Google <Strong>{email}</Strong> привяжется к вашему аккаунту.
  </DialogDescription>
)

/** «Подтвердите email» of a Google that does not vouch for it. */
export const GoogleCodeStep = observer(function GoogleCodeStep({
  dialog,
  form,
}: StepProps & { form: AccountForm }) {
  const { google, isBusy } = dialog
  const { problem, sent, resendAt } = google.code
  const code = useWatch({ control: form.control, name: 'code' })
  // A code for something else may have been typed before.
  useEffect(() => form.resetField('code'), [form])
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void google.enterCode(form.getValues('code')).then(() => {
          if (google.code.problem) form.setFocus('code')
        })
      }}
    >
      <DialogDescription className="break-words">
        Подтвердите, что email этого Google ваш.{' '}
        {sent ? 'Код из 6 цифр отправлен на ' : 'Введите последний код, отправленный на '}
        <Strong>{google.email}</Strong>.
      </DialogDescription>
      <CodeField
        form={form}
        problem={problem?.field === 'code' ? problem.text : undefined}
        onEdit={() => google.code.forgetProblem()}
      />
      {problem?.field === 'form' && <Alert>{problem.text}</Alert>}
      <Resend
        key={resendAt}
        until={resendAt}
        disabled={isBusy}
        onResend={() => {
          form.resetField('code')
          form.setFocus('code')
          void google.sendCode()
        }}
      />
      <div className={twoActions}>
        <Button
          type="button"
          variant="ghost"
          disabled={isBusy}
          onClick={() => {
            form.resetField('code')
            dialog.showStep('signIn')
            dialog.leaveGoogle()
          }}
        >
          Назад ко входу
        </Button>
        <Button type="submit" disabled={isBusy || code.length !== 6}>
          Подтвердить
        </Button>
      </div>
    </form>
  )
})
