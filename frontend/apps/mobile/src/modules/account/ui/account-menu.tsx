import type { Credentials } from '@steady/native-session'
import { observer } from 'mobx-react-lite'
import { useEffect, useState, type PropsWithChildren, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { BackHandler, Keyboard, Text } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { typography, useColors } from '@/shared/ui/theme'
import { PageBar } from '@/shared/ui/top-bar'
import { AccountPage, earlierPasswordNote, type AccountInput } from '../model/account-page'
import { accountStore as store } from '../model/account-store'
import { EmailField, ErrorNote, Lead, PasswordField } from './account-fields'
import type { AccountForm } from './account-fields'
import { CodeStep, EmailStep } from './reset-steps'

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

type SignInFormProps = {
  form: AccountForm
  /** Signs in, or first asks to confirm leaving the account of a closed session. */
  requestSignIn: (credentials: Credentials) => Promise<void>
  onForgotten: () => void
  /** Set while the unsent changes of a closed session decide whether to warn first. */
  checking: boolean
}

const SignInForm = observer(function SignInForm(props: SignInFormProps) {
  const { form, requestSignIn, onForgotten, checking } = props
  const submit = form.handleSubmit(async ({ email, password }) => {
    Keyboard.dismiss()
    await requestSignIn({ email: email.trim(), password })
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
        disabled={store.busy || checking}
        onPress={onForgotten}
      />
      <ErrorNote message={store.error || store.checkError} />
      <Action
        wide
        label="Войти"
        testID="submit-sign-in"
        onPress={() => void submit()}
        disabled={store.busy || checking}
      />
    </>
  )
})

export const AccountMenu = observer(function AccountMenu({
  close,
  holdScreen,
  saveInput,
  unsentChanges,
  pending,
}: {
  close: () => void
  /** Set while a swipe from the edge would throw away a started password reset. */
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
  const { reset, warning, isChecking } = page
  const resetting = reset.step !== null
  useEffect(() => holdScreen(resetting), [holdScreen, resetting])
  useEffect(() => {
    void store.restore()
    return () => store.dismissSignIn()
  }, [])
  useEffect(() => {
    if (store.takeSignOutAsked()) void page.requestSignOut()
  }, [page])
  const leaving = store.account ?? store.lapsed
  if (
    warning?.leaveBy === 'signIn' &&
    warning.owner === (store.lapsed?.id ?? null) &&
    !store.account
  ) {
    const { credentials } = warning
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
          onPress={() => void page.signIn(credentials)}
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
  if (!store.account && reset.step !== null)
    return (
      <Page key={reset.step} inner title="Восстановление пароля" onBack={page.goBack}>
        {reset.step === 'email' ? (
          <EmailStep reset={reset} form={form} />
        ) : (
          <CodeStep
            reset={reset}
            form={form}
            signIn={(password) => page.requestSignIn({ email: reset.email, password })}
            signingIn={store.busy || isChecking}
          />
        )}
      </Page>
    )
  if (!store.account)
    return (
      <Page key="signIn" title="Вход в Steady" onBack={close}>
        {store.lapsed && (
          <Note>
            Сессия {store.lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
          </Note>
        )}
        {store.lapsed && pending?.(store.lapsed.id)}
        {reset.changed && <Note>Пароль изменён. Войдите с новым паролем.</Note>}
        <SignInForm
          form={form}
          requestSignIn={page.requestSignIn}
          checking={isChecking}
          onForgotten={() => {
            // Android would close the keyboard of the next field together with this one.
            Keyboard.dismiss()
            page.openReset()
          }}
        />
        <Lead>Нет аккаунта? Создайте его в Steady для Mac.</Lead>
        {store.lapsed && (
          <Action
            wide
            label="Выйти"
            testID="sign-out"
            variant="text"
            disabled={store.busy || isChecking}
            onPress={() => void page.requestSignOut()}
          />
        )}
      </Page>
    )
  return (
    <Page key="account" title="Аккаунт Steady" onBack={close}>
      {page.isEarlierPassword && <Note>{earlierPasswordNote}</Note>}
      <Note>{store.account.email}</Note>
      {store.confirmed && <Note muted>{store.account.id}</Note>}
      {pending?.(store.account.id)}
      <ErrorNote message={store.error || store.checkError} />
      <Action
        wide
        label="Выйти"
        testID="sign-out"
        disabled={store.busy || isChecking}
        onPress={() => void page.requestSignOut()}
      />
      <Action wide label="Назад" testID="close-account" variant="text" onPress={close} />
    </Page>
  )
})
