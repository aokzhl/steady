import { lastMethodNote } from '@steady/stores'
import { observer } from 'mobx-react-lite'
import { useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { Keyboard, Text, View } from 'react-native'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { AskDialog } from '@/shared/ui/ask-dialog'
import { spacing, surfaceRadius, touchTarget, typography, useColors } from '@/shared/ui/theme'
import type { AccountInput } from '../model/account-page'
import { signInMethods as store } from '../model/google-sign-in'
import { CodeField, ErrorNote, NewPasswordField, PasswordOwner, Strong } from './account-fields'
import { CodeNote, Resend, useNewCode } from './letter-code'

/** One way in: its name, how it stands, and what can be done with it. */
const Method = ({
  name,
  state,
  children,
}: {
  name: string
  state: string
  children?: ReactNode
}) => {
  const colors = useColors()
  return (
    <View
      style={{
        minHeight: touchTarget + 13,
        flexDirection: 'row',
        flexWrap: 'wrap',
        // The one line stands in the middle of a row that is higher than it.
        alignContent: 'center',
        alignItems: 'center',
        justifyContent: 'space-between',
        columnGap: 10,
        paddingVertical: 7,
        paddingHorizontal: 14,
      }}
    >
      <View style={{ flexShrink: 1 }}>
        <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: '500' }}>{name}</Text>
        <Text style={{ color: colors['muted-foreground'], fontSize: 12 }}>{state}</Text>
      </View>
      {children}
    </View>
  )
}

/** «Способы входа»: Google and the password of the account. Google allows its «G» on its own button only. */
export const SignInMethods = observer(function SignInMethods() {
  const colors = useColors()
  const { methods, problem, isWaiting, isUnread, isLastGoogle, isBusy } = store
  const [unlinking, setUnlinking] = useState(false)
  const google = methods?.google
  const googleState = isWaiting
    ? 'Продолжите в браузере'
    : !methods
      ? ' '
      : google
        ? (google.email ?? 'Привязан')
        : 'Не привязан'
  const act = (label: string, testID: string, onPress: () => void, isOff = false) => (
    <Action
      label={label}
      variant="link"
      centered
      testID={testID}
      disabled={isOff || isBusy}
      onPress={onPress}
    />
  )
  return (
    <View style={{ gap: spacing['space-2'] }}>
      <Text
        accessibilityRole="header"
        style={{
          paddingHorizontal: 6,
          color: colors['muted-foreground'],
          fontSize: typography.label.size,
          fontWeight: '600',
        }}
      >
        Способы входа
      </Text>
      <View
        style={{
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: surfaceRadius,
          backgroundColor: colors.card,
        }}
      >
        <Method name="Google" state={googleState}>
          {isWaiting
            ? act('Отмена', 'cancel-link', () => void store.cancelLink())
            : methods &&
              (google
                ? act('Отвязать…', 'unlink-google', () => setUnlinking(true), isLastGoogle)
                : act('Привязать', 'link-google', () => void store.link()))}
        </Method>
        <View style={{ height: 1, backgroundColor: colors.border }} />
        <Method name="Пароль" state={methods ? (methods.password ? 'Задан' : 'Не задан') : ' '}>
          {methods &&
            act(
              methods.password ? 'Сменить…' : 'Задать…',
              'set-password',
              () => void store.startPassword(),
            )}
        </Method>
      </View>
      {isLastGoogle && (
        <Text
          style={{ paddingHorizontal: 6, color: colors['muted-foreground'], fontSize: 12 }}
          testID="last-method"
        >
          {lastMethodNote}
        </Text>
      )}
      {problem && (
        <View style={{ paddingHorizontal: 6 }}>
          <ErrorNote message={problem} />
        </View>
      )}
      {isUnread && act('Повторить', 'read-methods', () => void store.read())}
      {unlinking && <UnlinkDialog onClose={() => setUnlinking(false)} />}
    </View>
  )
})

const UnlinkDialog = observer(function UnlinkDialog({ onClose }: { onClose: () => void }) {
  const { methods, comesBack } = store
  const email = methods?.google?.email
  return (
    <AskDialog
      title="Отвязать Google?"
      text={
        <>
          {comesBack ? (
            'Если снова войти через этот Google, он привяжется опять.'
          ) : email ? (
            <>
              Войти через Google <Strong>{email}</Strong> больше не получится.
            </>
          ) : (
            'Войти через этот Google больше не получится.'
          )}{' '}
          Все устройства, кроме этого, выйдут из аккаунта.
        </>
      }
      verb="Отвязать"
      cancel="Отмена"
      isDangerous={false}
      onConfirm={() => {
        onClose()
        void store.unlink()
      }}
      onClose={onClose}
    />
  )
})

export const passwordTitle = () => (store.methods?.password ? 'Сменить пароль' : 'Задать пароль')

/** «Задать пароль» and «Сменить пароль» by the code from a letter. */
export const PasswordStep = observer(function PasswordStep() {
  const { methods, code: letter, isBusy } = store
  const form = useForm<AccountInput>({
    defaultValues: { email: '', password: '', code: '' },
    reValidateMode: 'onSubmit',
  })
  const newCode = useNewCode(form, async () => {
    await store.resendCode()
    return letter.sent
  })
  const { problem, sent, resendAt } = letter
  const email = methods?.email ?? ''
  // Apart from a request for one more code, which leaves the focus where it is.
  const save = useCommand((entry: AccountInput) => store.setPassword(entry.code, entry.password))
  const submit = form.handleSubmit((entry) => {
    Keyboard.dismiss()
    void save.run(entry)
  })
  return (
    <>
      <PasswordOwner email={email} />
      <CodeNote
        email={email}
        sent={sent}
        after=" С новым паролем остальные устройства выйдут из аккаунта."
      />
      <CodeField
        key={newCode.key}
        form={form}
        testID="method-code"
        autoFocus
        editable={!save.isRunning}
        error={problem?.field === 'code' ? problem.text : undefined}
        onChangeText={() => letter.forgetProblem()}
      />
      <NewPasswordField
        form={form}
        testID="method-password"
        editable={!save.isRunning}
        onSubmitEditing={() => void submit()}
      />
      <ErrorNote message={problem?.field === 'form' ? problem.text : ''} />
      <Resend
        key={resendAt}
        until={resendAt}
        disabled={isBusy}
        onPress={() => void newCode.resend()}
      />
      <Action
        wide
        label={passwordTitle()}
        testID="save-password"
        disabled={isBusy}
        onPress={() => void submit()}
      />
    </>
  )
})
