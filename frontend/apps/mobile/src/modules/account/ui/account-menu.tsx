import type { Credentials } from '@steady/native-session'
import { signOutWarning, switchesAccount } from '@steady/task-sync/delivery-note'
import { observer } from 'mobx-react-lite'
import { useEffect, useState, type PropsWithChildren } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { Keyboard, Text } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { TextField } from '@/shared/ui/text-field'
import { typography, useColors } from '@/shared/ui/theme'
import { PageBar } from '@/shared/ui/top-bar'
import { accountStore as store } from '../model/account-store'

/** A step of the account screen: a sub-page whose «←» leaves the step. */
function Page({
  title,
  onBack,
  children,
}: PropsWithChildren<{ title: string; onBack: () => void }>) {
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

function ErrorNote({ message }: { message: string }) {
  const colors = useColors()
  return message ? (
    <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
      {message}
    </Text>
  ) : null
}

const SignInForm = observer(function SignInForm({
  close,
  requestSignIn,
  checking,
}: {
  close: () => void
  /** Signs in, or first asks to confirm leaving the account of a closed session. */
  requestSignIn: (credentials: Credentials) => Promise<void>
  /** Set while the unsent changes of a closed session decide whether to warn first. */
  checking: boolean
}) {
  const { control, handleSubmit } = useForm<Credentials>({
    defaultValues: { email: '', password: '' },
  })
  const submit = handleSubmit(async ({ email, password }) => {
    Keyboard.dismiss()
    await requestSignIn({ email: email.trim(), password })
  })
  return (
    <>
      <Controller
        control={control}
        name="email"
        rules={{ required: 'Введите email' }}
        render={({ field, fieldState }) => (
          <TextField
            label="Email"
            testID="sign-in-email"
            value={field.value}
            onChangeText={field.onChange}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            editable={!store.busy}
            error={fieldState.error?.message}
          />
        )}
      />
      <Controller
        control={control}
        name="password"
        rules={{ required: 'Введите пароль' }}
        render={({ field, fieldState }) => (
          <TextField
            label="Пароль"
            testID="sign-in-password"
            value={field.value}
            onChangeText={field.onChange}
            autoCapitalize="none"
            secureTextEntry
            autoComplete="current-password"
            editable={!store.busy}
            returnKeyType="done"
            onSubmitEditing={() => void submit()}
            error={fieldState.error?.message}
          />
        )}
      />
      <ErrorNote message={store.error || store.checkError} />
      <Action
        wide
        label="Войти"
        testID="submit-sign-in"
        onPress={submit}
        disabled={store.busy || checking}
      />
      <Action wide label="Отмена" variant="text" onPress={close} disabled={store.busy} />
    </>
  )
})

export const AccountMenu = observer(function AccountMenu({
  close,
  unsentChanges,
}: {
  close: () => void
  /** Task changes of the account that leaving it would leave unsent on the device. */
  unsentChanges: (owner: string) => Promise<number>
}) {
  // While confirming: the account whose unsent task changes leaving it would leave behind, the
  // note, and how it is left: by signing out, or by signing in to another account.
  const [warning, setWarning] = useState<
    | { owner: string; note: string; leaveBy: 'signOut' }
    | { owner: string; note: string; leaveBy: 'signIn'; credentials: Credentials }
    | null
  >(null)
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    void store.restore()
    return () => store.dismissSignIn()
  }, [])
  const leaving = store.account ?? store.lapsed
  async function signOut() {
    await store.signOut()
    if (!store.account && !store.lapsed) close()
  }
  /** What leaving the account tells first; an unknown count of its unsent changes warns too. */
  async function leaveWarning(account: { id: string; email: string }) {
    setChecking(true)
    const unsent = await unsentChanges(account.id).catch(() => null)
    setChecking(false)
    return signOutWarning(unsent, account.email)
  }
  async function requestSignOut() {
    if (!leaving || checking) return
    const note = await leaveWarning(leaving)
    if (note) setWarning({ owner: leaving.id, note, leaveBy: 'signOut' })
    else await signOut()
  }
  async function signIn(credentials: Credentials) {
    const signedIn = await store.signIn(credentials)
    setWarning(null)
    if (signedIn) close()
  }
  /** From a closed session, signing in to another account leaves its unsent changes behind. */
  async function requestSignIn(credentials: Credentials) {
    const lapsed = store.lapsed
    if (checking) return
    if (lapsed && switchesAccount(lapsed.email, credentials.email)) {
      const note = await leaveWarning(lapsed)
      if (note) return setWarning({ owner: lapsed.id, note, leaveBy: 'signIn', credentials })
    }
    await signIn(credentials)
  }
  if (warning?.leaveBy === 'signIn' && warning.owner === store.lapsed?.id && !store.account) {
    const { credentials } = warning
    return (
      <Page title="Войти в другой аккаунт?" onBack={() => setWarning(null)}>
        <Note>{warning.note}</Note>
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
          onPress={() => setWarning(null)}
        />
      </Page>
    )
  }
  if (warning?.leaveBy === 'signOut' && warning.owner === leaving?.id)
    return (
      <Page title="Выйти из аккаунта?" onBack={() => setWarning(null)}>
        <Note>{warning.note}</Note>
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
  if (!store.account)
    return (
      <Page title="Вход в Steady" onBack={close}>
        {store.lapsed && (
          <Note>
            Сессия {store.lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
          </Note>
        )}
        <SignInForm close={close} requestSignIn={requestSignIn} checking={checking} />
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
    <Page title="Аккаунт Steady" onBack={close}>
      <Note>{store.account.email}</Note>
      {store.confirmed && <Note muted>{store.account.id}</Note>}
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
