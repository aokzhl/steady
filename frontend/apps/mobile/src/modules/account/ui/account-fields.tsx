import { newPasswordProblem } from '@steady/native-session'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type PropsWithChildren,
} from 'react'
import { Controller, type RegisterOptions, type UseFormReturn } from 'react-hook-form'
import {
  Keyboard,
  Text,
  TextInput,
  View,
  type HostInstance,
  type TextInputInstance,
} from 'react-native'
import { announce } from '@/shared/lib/announcement'
import { useReveal } from '@/shared/lib/reveal'
import { showKeyboard } from '@/shared/lib/show-keyboard'
import { TextField } from '@/shared/ui/text-field'
import { typography, useColors } from '@/shared/ui/theme'
import type { AccountInput } from '../model/account-page'

export type AccountForm = UseFormReturn<AccountInput>

/** The muted text of a step: what it does, or a hint under it. */
export function Lead({ children }: PropsWithChildren) {
  const colors = useColors()
  return (
    <Text
      style={{
        color: colors['muted-foreground'],
        fontSize: typography.body.size,
        lineHeight: typography.body.lineHeight,
      }}
    >
      {children}
    </Text>
  )
}

/** An address in the muted text of a step. */
export const Strong = ({ children }: PropsWithChildren) => (
  <Text style={{ color: useColors().foreground, fontWeight: '600' }}>{children}</Text>
)

export function ErrorNote({ message }: { message: string }) {
  const colors = useColors()
  useEffect(() => {
    if (message) announce(message)
  }, [message])
  return message ? (
    <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
      {message}
    </Text>
  ) : null
}

type AccountFieldProps = Omit<
  ComponentProps<typeof TextField>,
  'value' | 'defaultValue' | 'ref' | 'onBlur'
> & {
  form: AccountForm
  name: keyof AccountInput
  rules: RegisterOptions<AccountInput>
  /** What is kept of the typed text. */
  clean?: (text: string) => string
}

/**
 * A field of the account screen, which stays clear of the keyboard while it has the focus. Nothing
 * writes back into it: that could move the cursor while the user types on a slow Android phone, and
 * nobody sees such a mistake in a password.
 */
function AccountField({
  form,
  name,
  rules,
  clean = (text) => text,
  error,
  autoFocus,
  onChangeText,
  onFocus,
  ...props
}: AccountFieldProps) {
  const part = useRef<HostInstance>(null)
  const input = useRef<TextInputInstance>(null)
  const focused = useRef(false)
  const [initial] = useState(() => form.getValues(name))
  const reveal = useReveal()
  const show = useCallback(() => {
    if (focused.current && Keyboard.isVisible()) reveal(part)
  }, [reveal])
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', show)
    return () => shown.remove()
  }, [show])
  useEffect(() => {
    if (autoFocus) showKeyboard(input)
  }, [autoFocus])
  return (
    <Controller
      control={form.control}
      name={name}
      rules={rules}
      render={({ field, fieldState }) => (
        <View ref={part} onLayout={show}>
          <TextField
            autoCapitalize="none"
            autoCorrect={false}
            {...props}
            autoFocus={autoFocus}
            ref={(instance) => {
              input.current = instance
              field.ref(instance)
            }}
            defaultValue={initial}
            error={fieldState.error?.message ?? error}
            onChangeText={(text) => {
              field.onChange(clean(text))
              if (fieldState.error) form.clearErrors(name)
              onChangeText?.(text)
            }}
            onFocus={(event) => {
              focused.current = true
              show()
              onFocus?.(event)
            }}
            onBlur={() => {
              focused.current = false
              field.onBlur()
            }}
          />
        </View>
      )}
    />
  )
}

type FieldProps = Omit<AccountFieldProps, 'name' | 'rules' | 'label' | 'clean'>

export function EmailField(props: FieldProps) {
  return (
    <AccountField
      {...props}
      name="email"
      label="Email"
      rules={{ validate: (email) => email.trim() !== '' || 'Введите email' }}
      keyboardType="email-address"
      autoComplete="email"
    />
  )
}

export function PasswordField(props: FieldProps) {
  return (
    <AccountField
      {...props}
      name="password"
      label="Пароль"
      rules={{ required: 'Введите пароль' }}
      secureTextEntry
      autoComplete="current-password"
      returnKeyType="done"
    />
  )
}

const newPasswordErrors = {
  short: 'Пароль короче 8 символов.',
  long: 'Пароль длиннее 1024 символов.',
}

/** sso takes a new password, also the one of a registration, by its length alone. */
export function NewPasswordField({
  label = 'Новый пароль',
  ...props
}: FieldProps & { label?: string }) {
  return (
    <AccountField
      {...props}
      name="password"
      label={label}
      hint="Не короче 8 символов"
      rules={{
        validate(password) {
          const problem = newPasswordProblem(password)
          return problem ? newPasswordErrors[problem] : true
        },
      }}
      secureTextEntry
      autoComplete="new-password"
      // Not `newPassword`, which `autoComplete` would give on iPhone: iOS 27 then dropped what was
      // typed here. The price is that it offers no strong password of its own (#234).
      textContentType="password"
      returnKeyType="done"
    />
  )
}

/** Tells the system whose the new password is, so that it saves both together. */
export function PasswordOwner({ email }: { email: string }) {
  return (
    <TextInput
      value={email}
      editable={false}
      autoComplete="username"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0.02 }}
    />
  )
}

export function CodeField(props: FieldProps) {
  return (
    <AccountField
      {...props}
      name="code"
      label="Код"
      // A tap puts the cursor in the middle of a wrong code; the next one has to take its place whole.
      selectTextOnFocus
      rules={{ validate: (code) => code.length === 6 || 'Введите код из 6 цифр' }}
      // A code pasted from the letter may come with spaces, which stay in the field alone.
      clean={(text) => text.replace(/\D/g, '')}
      keyboardType="number-pad"
      autoComplete="one-time-code"
      // Six digits of the largest text would not fit the narrowest screen.
      maxFontSizeMultiplier={1.8}
      style={{
        fontSize: 17,
        fontWeight: '600',
        letterSpacing: 8.5,
        fontVariant: ['tabular-nums'],
        textAlign: 'center',
      }}
    />
  )
}
