import type { Credentials } from '@steady/native-session'
import { signOutWarning, switchesAccount } from '@steady/task-sync/delivery-note'
import { observer } from 'mobx-react-lite'
import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { Keyboard, Text } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { TextField } from '@/shared/ui/text-field'
import { useColors } from '@/shared/ui/theme'
import { accountStore as store } from '../model/account-store'

const SignInForm = observer(function SignInForm({
  close,
  signIn,
  checking,
}: {
  close: () => void
  signIn: (credentials: Credentials) => Promise<void>
  /** Set while the unsent changes of a closed session decide whether to warn first. */
  checking: boolean
}) {
  const { control, handleSubmit } = useForm<Credentials>({
    defaultValues: { email: '', password: '' },
  })
  const colors = useColors()
  const submit = handleSubmit(async ({ email, password }) => {
    Keyboard.dismiss()
    await signIn({ email: email.trim(), password })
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
      {store.error ? (
        <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
          {store.error}
        </Text>
      ) : null}
      <Action
        label="Войти"
        testID="submit-sign-in"
        onPress={submit}
        disabled={store.busy || checking}
      />
      <Action label="Отмена" variant="text" onPress={close} disabled={store.busy} />
    </>
  )
})

export const AccountMenu = observer(function AccountMenu({
  close,
  unsentChanges,
}: {
  close: () => void
  /** Task changes of the account that sign-out would leave on the device. */
  unsentChanges: (owner: string) => Promise<number>
}) {
  const colors = useColors()
  // While confirming: the account whose unsent task changes leaving it would leave behind, the
  // note, and the sign-in to another account that leaves it, if not a sign-out.
  const [warning, setWarning] = useState<{
    owner: string
    note: string
    signIn?: Credentials
  } | null>(null)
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
  async function requestSignOut() {
    if (!leaving || checking) return
    setChecking(true)
    const unsent = await unsentChanges(leaving.id).catch(() => null)
    setChecking(false)
    const note = signOutWarning(unsent, leaving.email)
    if (note) setWarning({ owner: leaving.id, note })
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
      setChecking(true)
      const unsent = await unsentChanges(lapsed.id).catch(() => null)
      setChecking(false)
      const note = signOutWarning(unsent, lapsed.email)
      if (note) return setWarning({ owner: lapsed.id, note, signIn: credentials })
    }
    await signIn(credentials)
  }
  if (warning?.signIn && warning.owner === store.lapsed?.id && !store.account) {
    const credentials = warning.signIn
    return (
      <Screen title="Войти в другой аккаунт?">
        <Text style={{ color: colors.foreground }}>{warning.note}</Text>
        <Action
          label="Войти"
          testID="confirm-sign-in"
          disabled={store.busy}
          onPress={() => void signIn(credentials)}
        />
        <Action
          label="Отмена"
          testID="cancel-sign-in"
          variant="text"
          disabled={store.busy}
          onPress={() => setWarning(null)}
        />
      </Screen>
    )
  }
  if (warning && !warning.signIn && warning.owner === leaving?.id)
    return (
      <Screen title="Выйти из аккаунта?">
        <Text style={{ color: colors.foreground }}>{warning.note}</Text>
        {store.error ? (
          <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
            {store.error}
          </Text>
        ) : null}
        <Action
          label="Выйти"
          testID="confirm-sign-out"
          disabled={store.busy}
          onPress={() => void signOut()}
        />
        <Action
          label="Отмена"
          testID="cancel-sign-out"
          variant="text"
          disabled={store.busy}
          onPress={() => setWarning(null)}
        />
      </Screen>
    )
  if (!store.account)
    return (
      <Screen title="Вход в Steady">
        {store.lapsed && (
          <Text style={{ color: colors.foreground }}>
            Сессия {store.lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
          </Text>
        )}
        <SignInForm close={close} signIn={requestSignIn} checking={checking} />
        {store.lapsed && (
          <Action
            label="Выйти"
            testID="sign-out"
            variant="text"
            disabled={store.busy || checking}
            onPress={() => void requestSignOut()}
          />
        )}
      </Screen>
    )
  return (
    <Screen title="Аккаунт Steady">
      <Text style={{ color: colors.foreground }}>{store.account.email}</Text>
      {store.confirmed && (
        <Text selectable style={{ color: colors['muted-foreground'] }}>
          {store.account.id}
        </Text>
      )}
      {store.error ? (
        <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
          {store.error}
        </Text>
      ) : null}
      <Action
        label="Выйти"
        testID="sign-out"
        disabled={store.busy || checking}
        onPress={() => void requestSignOut()}
      />
      <Action label="Назад" testID="close-account" variant="text" onPress={close} />
    </Screen>
  )
})
