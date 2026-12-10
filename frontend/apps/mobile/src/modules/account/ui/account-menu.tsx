import type { Credentials } from '@steady/native-session'
import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { Keyboard, Text } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { TextField } from '@/shared/ui/text-field'
import { useColors } from '@/shared/ui/theme'
import { accountStore as store } from '../model/account-store'

const SignInForm = observer(function SignInForm({ close }: { close: () => void }) {
  const { control, handleSubmit } = useForm<Credentials>({
    defaultValues: { email: '', password: '' },
  })
  const colors = useColors()
  const submit = handleSubmit(async ({ email, password }) => {
    Keyboard.dismiss()
    if (await store.signIn({ email: email.trim(), password })) close()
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
      <Action label="Войти" testID="submit-sign-in" onPress={submit} disabled={store.busy} />
      <Action label="Отмена" variant="text" onPress={close} disabled={store.busy} />
    </>
  )
})

export const AccountMenu = observer(function AccountMenu({ close }: { close: () => void }) {
  const colors = useColors()
  useEffect(() => {
    void store.restore()
    return () => store.dismissSignIn()
  }, [])
  if (!store.account)
    return (
      <Screen title="Вход в Steady">
        {store.lapsed && (
          <Text style={{ color: colors.foreground }}>
            Сессия {store.lapsed.email} завершилась. Войдите снова, чтобы отправить изменения задач.
          </Text>
        )}
        <SignInForm close={close} />
        {store.lapsed && (
          <Action
            label="Выйти"
            variant="text"
            disabled={store.busy}
            onPress={async () => {
              await store.signOut()
              if (!store.lapsed) close()
            }}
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
        disabled={store.busy}
        onPress={async () => {
          await store.signOut()
          if (!store.account) close()
        }}
      />
      <Action label="Назад" testID="close-account" variant="text" onPress={close} />
    </Screen>
  )
})
