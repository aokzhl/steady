import LogOut from 'lucide-react-native/icons/log-out'
import { observer } from 'mobx-react-lite'
import { useEffect, useState, type PropsWithChildren, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { BackHandler, Keyboard, Text } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { typography, useColors } from '@/shared/ui/theme'
import { PageBar } from '@/shared/ui/top-bar'
import {
  AccountPage,
  earlierPasswordNote,
  type AccountInput,
  type InnerStep,
} from '../model/account-page'
import { accountStore as store } from '../model/account-store'
import { hasReturned, seeReturn, signInMethods } from '../model/google-sign-in'
import { EmailField, ErrorNote, Lead, PasswordField, Strong } from './account-fields'
import type { AccountForm } from './account-fields'
import { GoogleButton } from './google-button'
import { AccountMissingStep, GoogleCodeStep, WaitingStep } from './google-steps'
import { ConfirmStep, SignUpStep } from './registration-steps'
import { CodeStep, EmailStep } from './reset-steps'
import { PasswordStep, passwordTitle, SignInMethods } from './sign-in-methods'

/** A step of the account screen: a sub-page whose «←» leaves the step. */
const Page = ({
  title,
  onBack,
  inner = false,
  children,
}: PropsWithChildren<{
  title: string
  onBack: () => void
  /** The system back of Android leaves the step too, instead of the whole screen. */
  inner?: boolean
}>) => {
  useEffect(() => {
    if (!inner) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack()
      return true
    })
    return () => back.remove()
  }, [inner, onBack])
  return <Screen bar={<PageBar title={title} onBack={onBack} />}>{children}</Screen>
}

const Note = ({ children, muted = false }: PropsWithChildren<{ muted?: boolean }>) => {
  const colors = useColors()
  return (
    <Text
      selectable={muted}
      style={{
        color: muted ? colors['muted-foreground'] : colors.foreground,
        fontSize: typography.body.size + 1,
        lineHeight: typography.body.lineHeight + 2,
      }}
    >
      {children}
    </Text>
  )
}

const SignInForm = observer(function SignInForm({
  page,
  form,
}: {
  page: AccountPage
  form: AccountForm
}) {
  const { google, isExisting, isBusy } = page
  const submit = form.handleSubmit(async ({ email, password }) => {
    Keyboard.dismiss()
    google.forgetProblem()
    await page.requestSignIn({ email: email.trim(), password })
  })
  return (
    <>
      <EmailField form={form} testID="sign-in-email" editable={!store.busy} />
      <PasswordField
        form={form}
        testID="sign-in-password"
        editable={!store.busy}
        onSubmitEditing={() => void submit()}
      />
      <Action
        label="Забыли пароль?"
        variant="link"
        testID="forgot-password"
        disabled={isBusy}
        onPress={() => {
          // Android would close the keyboard of the next field together with this one.
          Keyboard.dismiss()
          page.openReset()
        }}
      />
      <ErrorNote message={store.error || store.checkError} />
      <Action
        wide
        label="Войти"
        testID="submit-sign-in"
        onPress={() => void submit()}
        disabled={isBusy}
      />
      {!isExisting && (
        <Action
          wide
          label="Создать аккаунт"
          variant="text"
          testID="open-sign-up"
          disabled={isBusy}
          onPress={() => {
            Keyboard.dismiss()
            page.openSignUp()
          }}
        />
      )}
    </>
  )
})

/** «Вход в Steady», also for the account whose session sso has closed, and «Войти в существующий». */
const SignIn = observer(function SignIn({
  page,
  form,
  pending,
}: {
  page: AccountPage
  form: AccountForm
  pending: ((owner: string) => ReactNode) | undefined
}) {
  const { google, isExisting, isBusy, reset, steps } = page
  const { lapsed } = store
  const changed = reset.changed ? 'Пароль изменён. Войдите с новым паролем.' : steps.done
  return (
    <>
      {isExisting ? (
        <Lead>
          Войдите, и Google <Strong>{google.email}</Strong> привяжется к вашему аккаунту.
        </Lead>
      ) : (
        <>
          {lapsed && (
            <Note>
              Сессия {lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
            </Note>
          )}
          {lapsed && pending?.(lapsed.id)}
          <GoogleButton page={page} />
        </>
      )}
      {changed !== null && <Note>{changed}</Note>}
      <SignInForm page={page} form={form} />
      {lapsed && !isExisting && (
        <Action
          wide
          label="Выйти"
          testID="sign-out"
          variant="text"
          disabled={isBusy}
          onPress={() => void page.requestSignOut()}
        />
      )}
    </>
  )
})

const titles: Record<Exclude<InnerStep, 'password'>, string> = {
  googleWaiting: 'Вход через Google',
  googleCode: 'Подтвердите email',
  accountMissing: 'Вход через Google',
  resetEmail: 'Восстановление пароля',
  resetCode: 'Восстановление пароля',
  signUp: 'Регистрация',
  confirm: 'Подтвердите email',
}

const Step = observer(function Step({
  step,
  page,
  form,
}: {
  step: InnerStep
  page: AccountPage
  form: AccountForm
}) {
  const { reset } = page
  switch (step) {
    case 'googleWaiting':
      return <WaitingStep page={page} />
    case 'googleCode':
      return <GoogleCodeStep page={page} form={form} />
    case 'accountMissing':
      return <AccountMissingStep page={page} />
    case 'resetEmail':
      return <EmailStep reset={reset} form={form} />
    case 'resetCode':
      return (
        <CodeStep
          reset={reset}
          form={form}
          signIn={(password) => page.requestSignIn({ email: reset.email, password })}
          signingIn={page.isEntering}
        />
      )
    case 'signUp':
      return <SignUpStep page={page} form={form} />
    case 'confirm':
      return <ConfirmStep page={page} form={form} />
    case 'password':
      return <PasswordStep />
  }
})

export const AccountMenu = observer(function AccountMenu({
  close,
  holdScreen,
  saveInput,
  unsentChanges,
  pending,
}: {
  close: () => void
  /** Set while a swipe from the edge would throw away a step that is begun. */
  holdScreen: (held: boolean) => void
  /** Saves what is typed on other screens; tells what leaving would lose, null for nothing. */
  saveInput: () => Promise<string | null>
  /** Task changes of the account that leaving it would leave unsent on the device. */
  unsentChanges: (owner: string) => Promise<number>
  /** What of an account waits to be sent, by its id. */
  pending?: (owner: string) => ReactNode
}) {
  const form = useForm<AccountInput>({
    defaultValues: { email: '', password: '', code: '' },
    // Typing takes the error away; a half of the code is not wrong yet.
    reValidateMode: 'onSubmit',
  })
  const [page] = useState(() => new AccountPage({ form, close, saveInput, unsentChanges }))
  const { warning, isChecking, inner, isExisting, google } = page
  const isHeld = inner !== null || isExisting || warning !== null
  useEffect(() => holdScreen(isHeld), [holdScreen, isHeld])
  useEffect(() => {
    void store.restore()
    return () => page.leave()
  }, [page])
  const returned = hasReturned()
  useEffect(() => {
    if (returned) seeReturn()
  }, [returned])
  // Until it is known whose the device is, nobody can tell what they would leave.
  const comes = google.opened !== null && store.ready && !page.isEntering
  useEffect(() => {
    if (comes) page.enterGoogle()
  }, [comes, page])
  // «Способы входа» are of the account that is signed in.
  const accountId = store.account?.id ?? null
  useEffect(() => (accountId === null ? undefined : signInMethods.open()), [accountId])
  useEffect(() => {
    if (store.takeSignOutAsked()) void page.requestSignOut()
  }, [page])
  const leaving = store.account ?? store.lapsed
  if (
    warning?.leaveBy === 'signIn' &&
    warning.owner === (store.lapsed?.id ?? null) &&
    !store.account
  ) {
    const { entry } = warning
    return (
      <Page
        key="leave"
        inner
        title={warning.owner === null ? 'Войти в аккаунт?' : 'Войти в другой аккаунт?'}
        onBack={page.giveUpSignIn}
      >
        {warning.notes.map((note) => (
          <Note key={note}>{note}</Note>
        ))}
        <Action
          wide
          label="Войти"
          testID="confirm-sign-in"
          disabled={store.busy}
          onPress={() => void page.signIn(entry)}
        />
        <Action
          wide
          label="Отмена"
          testID="cancel-sign-in"
          variant="text"
          disabled={store.busy}
          onPress={page.giveUpSignIn}
        />
      </Page>
    )
  }
  if (warning?.leaveBy === 'signOut' && warning.owner === leaving?.id)
    return (
      <Page key="leave" inner title="Выйти из аккаунта?" onBack={page.stay}>
        {warning.notes.map((note) => (
          <Note key={note}>{note}</Note>
        ))}
        {/* Signing out needs no account check: only its own failure shows here. */}
        <ErrorNote message={store.error} />
        <Action
          wide
          label="Выйти"
          testID="confirm-sign-out"
          disabled={store.busy}
          onPress={() => void page.signOut()}
        />
        <Action
          wide
          label="Отмена"
          testID="cancel-sign-out"
          variant="text"
          disabled={store.busy}
          onPress={page.stay}
        />
      </Page>
    )
  if (inner !== null)
    return (
      <Page
        key={inner}
        inner
        title={inner === 'password' ? passwordTitle() : titles[inner]}
        onBack={page.goBack}
      >
        <Step step={inner} page={page} form={form} />
      </Page>
    )
  if (!store.account)
    return (
      <Page
        key={isExisting ? 'existing' : 'signIn'}
        inner={isExisting}
        title="Вход в Steady"
        onBack={page.goBack}
      >
        <SignIn page={page} form={form} pending={pending} />
      </Page>
    )
  return (
    <Page key="account" title="Аккаунт Steady" onBack={close}>
      {page.isEarlierPassword && <Note>{earlierPasswordNote}</Note>}
      <Note>{store.account.email}</Note>
      {store.confirmed && <Note muted>{store.account.id}</Note>}
      {pending?.(store.account.id)}
      <SignInMethods />
      <ErrorNote message={store.error || store.checkError} />
      <Action
        wide
        label="Выйти"
        icon={LogOut}
        variant="outline"
        testID="sign-out"
        disabled={store.busy || isChecking}
        onPress={() => void page.requestSignOut()}
      />
      <Action wide label="Назад" testID="close-account" variant="text" onPress={close} />
    </Page>
  )
})
