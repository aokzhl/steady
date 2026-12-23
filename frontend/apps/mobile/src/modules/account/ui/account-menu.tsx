import type { Credentials } from '@steady/native-session'
import { signOutWarning, switchesAccount } from '@steady/task-sync/delivery-note'
import { observer } from 'mobx-react-lite'
import { useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { BackHandler, Keyboard, Text } from 'react-native'
import { announce } from '@/shared/lib/announcement'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { typography, useColors } from '@/shared/ui/theme'
import { PageBar } from '@/shared/ui/top-bar'
import { accountStore as store } from '../model/account-store'
import { PasswordReset } from '../model/password-reset'
import { EmailField, ErrorNote, Lead, PasswordField } from './account-fields'
import type { AccountForm, AccountInput } from './account-fields'
import { CodeStep, EmailStep } from './reset-steps'

const earlierPasswordNote = 'Действует пароль, введённый в первый раз.'

/** A step of the account screen: a sub-page whose «←» leaves the step. */
function Page({
  title,
  onBack,
  inner = false,
  children,
}: PropsWithChildren<{
  title: string
  onBack: () => void
  /** The system back of Android leaves the step too, instead of the whole screen. */
  inner?: boolean
}>) {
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

function Note({ children, muted = false }: PropsWithChildren<{ muted?: boolean }>) {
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
  signOutAsked = false,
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
  /** Signs out as it opens, with the same questions as «Выйти». */
  signOutAsked?: boolean
}) {
  // While confirming: the account that is left, null for the guest, what leaving it loses or leaves
  // behind, and how it is left: by signing out, or by signing in to another account.
  const [warning, setWarning] = useState<
    | { owner: string; notes: string[]; leaveBy: 'signOut' }
    | { owner: string | null; notes: string[]; leaveBy: 'signIn'; credentials: Credentials }
    | null
  >(null)
  const [checking, setChecking] = useState(false)
  const form = useForm<AccountInput>({
    defaultValues: { email: '', password: '', code: '' },
    // Typing takes the error away; a half of the code is not wrong yet.
    reValidateMode: 'onSubmit',
  })
  const [reset] = useState(() => new PasswordReset())
  const [earlierPassword, setEarlierPassword] = useState(false)
  const resetting = reset.step !== null
  useEffect(() => holdScreen(resetting), [holdScreen, resetting])
  useEffect(() => {
    void store.restore()
    return () => store.dismissSignIn()
  }, [])
  const leaving = store.account ?? store.lapsed
  async function signOut() {
    await store.signOut()
    if (!store.account && !store.lapsed) close()
  }
  /**
   * What leaving the account, or the guest with null, tells first; an unknown count of the unsent
   * changes of an account warns too.
   */
  async function leaveWarnings(account: { id: string; email: string } | null) {
    setChecking(true)
    const notes = [await saveInput()]
    if (account) {
      const unsent = await unsentChanges(account.id).catch(() => null)
      notes.push(signOutWarning(unsent, account.email))
    }
    setChecking(false)
    return notes.filter((note) => note !== null)
  }
  async function requestSignOut() {
    if (!leaving || checking) return
    const notes = await leaveWarnings(leaving)
    if (notes.length > 0) setWarning({ owner: leaving.id, notes, leaveBy: 'signOut' })
    else await signOut()
  }
  async function signIn(credentials: Credentials) {
    const signedIn = await store.signIn(credentials)
    setWarning(null)
    if (signedIn) {
      // An answer that was lost left the account with another password than the one typed last.
      if (reset.step === null || credentials.password === form.getValues('password')) return close()
      setEarlierPassword(true)
      announce(earlierPasswordNote)
      reset.end()
    } else if (reset.step !== null) {
      const next = leaveReset(store.refused)
      if (next !== null) await signIn({ ...credentials, password: next })
    }
  }
  /** An accepted code is spent: its password waits in the form for «Войти». */
  function leaveReset(refused: boolean) {
    const next = reset.notSignedIn(refused)
    if (reset.step === null) form.resetField('code')
    else store.dismissSignIn()
    return next
  }
  const asked = useRef(false)
  useEffect(() => {
    if (!signOutAsked || asked.current) return
    asked.current = true
    void requestSignOut()
  })
  function giveUpSignIn() {
    setWarning(null)
    if (reset.step !== null) leaveReset(false)
  }
  function goBack() {
    // A code on its way to sso may change the password, so its answer is waited for.
    if (store.busy || checking || reset.pending === 'redeem') return
    // The code is entered anew after its email, and the sign-in has a password of its own.
    form.resetField(reset.step === 'code' ? 'code' : 'password')
    form.clearErrors()
    reset.back()
  }
  /** Signing in leaves the guest or, to another account, the one of a closed session. */
  async function requestSignIn(credentials: Credentials) {
    const lapsed = store.lapsed
    if (checking) return
    if (!lapsed || switchesAccount(lapsed.email, credentials.email)) {
      const notes = await leaveWarnings(lapsed)
      if (notes.length > 0)
        return setWarning({ owner: lapsed?.id ?? null, notes, leaveBy: 'signIn', credentials })
    }
    await signIn(credentials)
  }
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
        onBack={giveUpSignIn}
      >
        {warning.notes.map((note) => (
          <Note key={note}>{note}</Note>
        ))}
        <Action
          wide
          label="Войти"
          testID="confirm-sign-in"
          disabled={store.busy}
          onPress={() => void signIn(credentials)}
        />
        <Action
          wide
          label="Отмена"
          testID="cancel-sign-in"
          variant="text"
          disabled={store.busy}
          onPress={giveUpSignIn}
        />
      </Page>
    )
  }
  if (warning?.leaveBy === 'signOut' && warning.owner === leaving?.id)
    return (
      <Page key="leave" inner title="Выйти из аккаунта?" onBack={() => setWarning(null)}>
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
          onPress={() => void signOut()}
        />
        <Action
          wide
          label="Отмена"
          testID="cancel-sign-out"
          variant="text"
          disabled={store.busy}
          onPress={() => setWarning(null)}
        />
      </Page>
    )
  if (!store.account && reset.step !== null)
    return (
      <Page key={reset.step} inner title="Восстановление пароля" onBack={goBack}>
        {reset.step === 'email' ? (
          <EmailStep reset={reset} form={form} />
        ) : (
          <CodeStep
            reset={reset}
            form={form}
            signIn={(password) => requestSignIn({ email: reset.email, password })}
            signingIn={store.busy || checking}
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
          requestSignIn={requestSignIn}
          checking={checking}
          onForgotten={() => {
            // Android would close the keyboard of the next field together with this one.
            Keyboard.dismiss()
            // The password that did not come to mind is not the new one.
            form.resetField('password')
            form.clearErrors()
            store.dismissSignIn()
            reset.open()
          }}
        />
        <Lead>Нет аккаунта? Создайте его в Steady для Mac.</Lead>
        {store.lapsed && (
          <Action
            wide
            label="Выйти"
            testID="sign-out"
            variant="text"
            disabled={store.busy || checking}
            onPress={() => void requestSignOut()}
          />
        )}
      </Page>
    )
  return (
    <Page key="account" title="Аккаунт Steady" onBack={close}>
      {earlierPassword && <Note>{earlierPasswordNote}</Note>}
      <Note>{store.account.email}</Note>
      {store.confirmed && <Note muted>{store.account.id}</Note>}
      {pending?.(store.account.id)}
      <ErrorNote message={store.error || store.checkError} />
      <Action
        wide
        label="Выйти"
        testID="sign-out"
        disabled={store.busy || checking}
        onPress={() => void requestSignOut()}
      />
      <Action wide label="Назад" testID="close-account" variant="text" onPress={close} />
    </Page>
  )
})
