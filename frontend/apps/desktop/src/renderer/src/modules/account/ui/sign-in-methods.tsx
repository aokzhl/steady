import { useState, type ReactNode } from 'react'
import { observer } from 'mobx-react-lite'
import { useForm, useWatch } from 'react-hook-form'
import { X } from 'lucide-react'

import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  useFocusBack,
} from '@/shared/ui/dialog'
import type { AccountInput } from '../model/account-dialog'
import { signInMethods as store } from '../model/google-account'
import { Alert, CodeField, NewPasswordField, Resend } from './account-fields'

type MethodProps = { name: string; state: string; children?: ReactNode }

const Method = ({ name, state, children }: MethodProps) => (
  <li>
    <span>
      <strong>{name}</strong>
      <small title={state}>{state}</small>
    </span>
    {children}
  </li>
)

type ActionProps = { label: string; isOff?: boolean; onClick: () => void }

/** It keeps the focus while something is on its way. */
const Action = observer(function Action({ label, isOff = false, onClick }: ActionProps) {
  const { isBusy } = store
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={isOff}
      aria-disabled={isBusy || undefined}
      onClick={() => isBusy || onClick()}
    >
      {label}
    </Button>
  )
})

/** «Способы входа»: Google and the password of the account. Google allows its «G» on its own button only. */
export const SignInMethods = observer(function SignInMethods() {
  const { methods, problem, isWaiting, isUnread, isLastGoogle } = store
  const [unlinking, setUnlinking] = useState(false)
  const google = methods?.google
  return (
    <>
      <ul className="sign-in-methods">
        <Method
          name="Google"
          state={
            isWaiting
              ? 'Продолжите в браузере'
              : methods
                ? google
                  ? (google.email ?? 'Привязан')
                  : 'Не привязан'
                : '\u00a0'
          }
        >
          {isWaiting ? (
            <Action label="Отмена" onClick={() => store.cancelLink()} />
          ) : (
            methods &&
            (google ? (
              <Action label="Отвязать…" isOff={isLastGoogle} onClick={() => setUnlinking(true)} />
            ) : (
              <Action label="Привязать" onClick={() => void store.link()} />
            ))
          )}
        </Method>
        <Method
          name="Пароль"
          state={methods ? (methods.password ? 'Задан' : 'Не задан') : '\u00a0'}
        >
          {methods && (
            <Action
              label={methods.password ? 'Сменить…' : 'Задать…'}
              onClick={() => void store.startPassword()}
            />
          )}
        </Method>
      </ul>
      {isLastGoogle && (
        <p className="sign-in-note">
          Google – единственный способ входа. Чтобы отвязать его, сначала задайте пароль.
        </p>
      )}
      {problem && <Alert>{problem}</Alert>}
      {isUnread && (
        <div>
          <Action label="Повторить" onClick={() => void store.read()} />
        </div>
      )}
      {unlinking && <UnlinkDialog onClose={() => setUnlinking(false)} />}
    </>
  )
})

const UnlinkDialog = observer(function UnlinkDialog({ onClose }: { onClose: () => void }) {
  const { methods, comesBack } = store
  const focusBack = useFocusBack()
  const email = methods?.google?.email
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogContent className="w-[min(24rem,calc(100vw-2rem))] gap-4" onCloseAutoFocus={focusBack}>
        <DialogTitle>Отвязать Google?</DialogTitle>
        <DialogDescription className="break-words">
          {comesBack ? (
            'Если снова войти через этот Google, он привяжется опять.'
          ) : email ? (
            <>
              Войти через Google <strong className="font-semibold text-foreground">{email}</strong>{' '}
              больше не получится.
            </>
          ) : (
            'Войти через этот Google больше не получится.'
          )}{' '}
          Все устройства, кроме этого, выйдут из аккаунта.
        </DialogDescription>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button
            type="button"
            onClick={() => {
              onClose()
              void store.unlink()
            }}
          >
            Отвязать
          </Button>
        </div>
        <DialogClose asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Закрыть"
            className="absolute top-2 right-2 text-muted-foreground"
          >
            <X />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
})

/** «Задать пароль» and «Сменить пароль» by the code from a letter, in the place of the settings. */
export const PasswordStep = observer(function PasswordStep() {
  const { methods, code: letter, isBusy } = store
  const form = useForm<AccountInput>({ defaultValues: { email: '', password: '', code: '' } })
  const code = useWatch({ control: form.control, name: 'code' })
  const { problem, sent, resendAt } = letter
  const title = methods?.password ? 'Сменить пароль' : 'Задать пароль'
  return (
    <>
      <DialogTitle>{title}</DialogTitle>
      <form
        className="grid gap-4"
        onSubmit={form.handleSubmit(async ({ code, password }) => {
          if (!(await store.setPassword(code, password)) && letter.problem) form.setFocus('code')
        })}
      >
        <DialogDescription className="break-words">
          {sent ? 'Код из 6 цифр отправлен на ' : 'Введите последний код, отправленный на '}
          <strong className="font-semibold text-foreground">{methods?.email}</strong>. С новым
          паролем остальные устройства выйдут из аккаунта.
        </DialogDescription>
        <CodeField
          form={form}
          problem={problem?.field === 'code' ? problem.text : undefined}
          onEdit={() => letter.forgetProblem()}
        />
        <NewPasswordField form={form} label="Новый пароль" />
        {problem?.field === 'form' && <Alert>{problem.text}</Alert>}
        <Resend
          key={resendAt}
          until={resendAt}
          disabled={isBusy}
          onResend={() => {
            form.resetField('code')
            form.setFocus('code')
            void store.resendCode()
          }}
        />
        <div className="flex justify-end">
          <Button type="submit" disabled={isBusy || code.length !== 6}>
            {title}
          </Button>
        </div>
      </form>
    </>
  )
})
