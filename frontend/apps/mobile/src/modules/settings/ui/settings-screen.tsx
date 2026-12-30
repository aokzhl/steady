import type { Command, ProfileStore } from '@steady/stores'
import {
  longestProfileName,
  profileDeliveryNote,
  profileInitial,
  profileLabel,
  profileNameProblem,
} from '@steady/task-sync/profile'
import type { LucideIcon } from 'lucide-react-native'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import CircleUserRound from 'lucide-react-native/icons/circle-user-round'
import LogIn from 'lucide-react-native/icons/log-in'
import LogOut from 'lucide-react-native/icons/log-out'
import Monitor from 'lucide-react-native/icons/monitor'
import Moon from 'lucide-react-native/icons/moon'
import Paintbrush from 'lucide-react-native/icons/paintbrush'
import Sun from 'lucide-react-native/icons/sun'
import Timer from 'lucide-react-native/icons/timer'
import UserRound from 'lucide-react-native/icons/user-round'
import { observer } from 'mobx-react-lite'
import { Children, Fragment, useState, type PropsWithChildren, type ReactNode } from 'react'
import { Keyboard, Pressable, Text, View } from 'react-native'
import { accountStore } from '@/modules/account'
import { AssistantSettings, useAssistant } from '@/modules/assistant'
import { GeneralPlanSheet, useFocus } from '@/modules/focus'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { ScreenContent } from '@/shared/ui/screen'
import { TextField } from '@/shared/ui/text-field'
import { spacing, surfaceRadius, touchTarget, typography, useColors } from '@/shared/ui/theme'
import { useProfile, type SettingsSpace } from '../model/profile'
import type { SettingsPage } from '../model/settings-place'
import { themeChoice, themes, type Theme } from '../model/theme'

export const settingsTitles: Record<SettingsPage, string> = {
  main: 'Настройки',
  profile: 'Профиль',
  appearance: 'Внешний вид',
}

const themeIcons: Record<Theme, LucideIcon> = { light: Sun, dark: Moon, system: Monitor }

/**
 * «Настройки»: the profile, the theme, the general settings of the pomodoro, the account and the Assistant.
 * `onPage` goes to a page of them, `onAccount` to the page of the account.
 */
export const SettingsScreen = observer(function SettingsScreen({
  space,
  page,
  covered,
  onPage,
  onSaved,
  onAccount,
}: {
  /** Null while there are no tasks to show. */
  space: SettingsSpace | null
  page: SettingsPage
  covered: number
  onPage: (page: SettingsPage) => void
  /** The name was kept, maybe after its page was left. */
  onSaved: () => void
  onAccount: () => void
}) {
  const profile = useProfile(space)
  // It goes on while the user looks at another page of the settings.
  const save = useCommand(async () => profile?.save(true) ?? false, {
    onDone: (isSaved) => isSaved && onSaved(),
  })
  const account = accountStore.account ?? accountStore.lapsed
  const label = profileLabel(profile?.savedName ?? null, account?.email ?? null)
  const note = profile?.delivery ? profileDeliveryNote(profile.delivery) : null
  return (
    <ScreenContent key={page} covered={covered}>
      {page === 'main' ? (
        <Main
          label={label}
          note={
            profile?.isUnreadable
              ? 'Не удалось прочитать имя профиля'
              : profile?.isTyped
                ? 'Имя не сохранено'
                : note
          }
          readable={profile?.isRead ?? false}
          email={account?.email ?? null}
          onPage={onPage}
          onAccount={onAccount}
        />
      ) : page === 'profile' && profile ? (
        <ProfileForm
          label={label}
          profile={profile}
          save={save}
          note={
            note ?? (account ? 'Синхронизируется с аккаунтом' : 'Хранится только на этом телефоне')
          }
          placeholder={account?.email ?? 'Гость'}
        />
      ) : (
        page === 'appearance' && <Appearance />
      )}
    </ScreenContent>
  )
})

const Avatar = ({ label }: { label: string }) => {
  const colors = useColors()
  return (
    <View
      style={{
        width: 57,
        height: 57,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 29,
        backgroundColor: colors.active,
      }}
    >
      {label === 'Гость' ? (
        <UserRound size={24} color={colors.primary} />
      ) : (
        <Text
          allowFontScaling={false}
          style={{ color: colors.primary, fontSize: 21, fontWeight: '600' }}
        >
          {profileInitial(label)}
        </Text>
      )}
    </View>
  )
}

/** A part of the settings under its name. */
const Section = ({ title, children }: PropsWithChildren<{ title: string }>) => (
  <View style={{ gap: spacing['space-2'] }}>
    <Text
      accessibilityRole="header"
      style={{
        paddingHorizontal: 6,
        color: useColors()['muted-foreground'],
        fontSize: typography.label.size,
        fontWeight: '600',
      }}
    >
      {title}
    </Text>
    {children}
  </View>
)

/** Rows on one surface, with a line between them. */
const Card = ({ children }: PropsWithChildren) => {
  const colors = useColors()
  return (
    <View
      style={{
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: surfaceRadius,
        backgroundColor: colors.card,
      }}
    >
      {Children.toArray(children).map((row, index) => (
        // The rows of a card stay in their order.
        <Fragment key={index}>
          {index > 0 && <View style={{ height: 1, backgroundColor: colors.border }} />}
          {row}
        </Fragment>
      ))}
    </View>
  )
}

const Row = ({
  icon: Icon,
  label,
  value,
  role = 'button',
  checked,
  leads = false,
  disabled = false,
  end,
  testID,
  onPress,
}: {
  icon: LucideIcon
  label: string
  value?: string
  role?: 'button' | 'radio'
  checked?: boolean
  /** Whether it opens a page of its own. */
  leads?: boolean
  disabled?: boolean
  end?: ReactNode
  testID: string
  onPress: () => void
}) => {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={value === undefined ? label : `${label}: ${value}`}
      accessibilityState={{ disabled, ...(checked === undefined ? {} : { checked }) }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget + 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        paddingVertical: spacing['space-2'],
        paddingHorizontal: 13,
        backgroundColor: pressed ? colors.accent : 'transparent',
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Icon size={18} color={colors.primary} />
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          columnGap: 10,
        }}
      >
        <Text style={{ flexShrink: 1, color: colors.foreground, fontSize: 15 }}>{label}</Text>
        {value !== undefined && (
          <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
            {value}
          </Text>
        )}
      </View>
      {end}
      {leads && <ChevronRight size={16} color={colors['muted-foreground']} />}
    </Pressable>
  )
}

const Main = observer(function Main({
  label,
  note,
  readable,
  email,
  onPage,
  onAccount,
}: {
  label: string
  note: string | null
  /** Whether the profile is read, so that it can be changed. */
  readable: boolean
  email: string | null
  onPage: (page: SettingsPage) => void
  onAccount: () => void
}) {
  const colors = useColors()
  const { settings } = useFocus()
  const { isAvailable } = useAssistant()
  const [planning, setPlanning] = useState(false)
  const theme = themes.find(({ value }) => value === themeChoice.chosen)!.name
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={['Профиль: ' + label, note].filter(Boolean).join(', ')}
        accessibilityState={{ disabled: !readable }}
        disabled={!readable}
        testID="settings-profile"
        onPress={() => onPage('profile')}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 13,
          paddingVertical: 10,
          paddingHorizontal: spacing['space-2'],
          borderRadius: surfaceRadius,
          backgroundColor: pressed ? colors.accent : 'transparent',
        })}
      >
        <Avatar label={label} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text
            numberOfLines={2}
            style={{ color: colors.foreground, fontSize: 19, fontWeight: '600' }}
          >
            {label}
          </Text>
          <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
            {note ?? 'Профиль Steady'}
          </Text>
        </View>
        <ChevronRight size={16} color={colors['muted-foreground']} />
      </Pressable>
      <Card>
        <Row
          icon={Paintbrush}
          label="Внешний вид"
          value={theme}
          leads
          testID="settings-appearance"
          onPress={() => onPage('appearance')}
        />
        <Row
          icon={Timer}
          label="Параметры помодоро"
          {...(settings
            ? { value: `${settings.plan.intervals} × ${settings.plan.work} мин` }
            : { disabled: true })}
          leads
          testID="settings-pomodoro"
          onPress={() => setPlanning(true)}
        />
      </Card>
      <Section title="Аккаунт">
        {!accountStore.ready ? null : email === null ? (
          <Card>
            <Row
              icon={LogIn}
              label="Войти"
              value="Гость"
              leads
              testID="settings-sign-in"
              onPress={onAccount}
            />
          </Card>
        ) : (
          <Card>
            <Row
              icon={CircleUserRound}
              label={email}
              {...(accountStore.account ? {} : { value: 'Сессия завершилась' })}
              leads
              testID="settings-account"
              onPress={onAccount}
            />
            <Row
              icon={LogOut}
              label="Выйти"
              testID="settings-sign-out"
              onPress={() => {
                accountStore.askSignOut()
                onAccount()
              }}
            />
          </Card>
        )}
      </Section>
      {isAvailable && accountStore.ready && (
        <Section title="Ассистент">
          <Card>
            <AssistantSettings isGuest={email === null} />
          </Card>
        </Section>
      )}
      {planning && <GeneralPlanSheet onClose={() => setPlanning(false)} />}
    </>
  )
})

const ProfileForm = observer(function ProfileForm({
  label,
  profile,
  save,
  note,
  placeholder,
}: {
  label: string
  profile: ProfileStore
  /** Keeps the name on screen, touched or not if Focus did not take it. */
  save: Command<void, boolean>
  note: string
  /** Who the profile is of without a name. */
  placeholder: string
}) {
  const colors = useColors()
  const { name, isTyped, isUnaccepted } = profile
  const invalid = isTyped ? profileNameProblem(name) : null
  const isReady = (isTyped || isUnaccepted) && invalid === null && !save.isRunning
  function press() {
    Keyboard.dismiss()
    void save.run()
  }
  return (
    <>
      <View style={{ alignItems: 'center', paddingVertical: spacing['space-2'] }}>
        <Avatar label={label} />
      </View>
      <TextField
        label="Имя профиля"
        placeholder={placeholder}
        value={name}
        error={invalid ?? undefined}
        autoComplete="nickname"
        returnKeyType="done"
        testID="profile-name"
        onChangeText={(text) => {
          // Longer than fits it is not taken at all: cut off, a paste in the middle would take the end away.
          if ([...text].length <= longestProfileName) profile.type(text)
        }}
        onSubmitEditing={() => isReady && press()}
      />
      <Text
        testID="profile-note"
        style={{
          color: colors[isUnaccepted ? 'destructive' : 'muted-foreground'],
          fontSize: typography.label.size,
        }}
      >
        {note}
      </Text>
      {invalid === null && profile.wrong && <Alert>{profile.wrong}</Alert>}
      <Action wide label="Сохранить" testID="save-profile" disabled={!isReady} onPress={press} />
    </>
  )
})

const Appearance = observer(function Appearance() {
  const colors = useColors()
  return (
    <>
      <View accessibilityRole="radiogroup" accessibilityLabel="Тема">
        <Card>
          {themes.map(({ value, name }) => {
            const chosen = value === themeChoice.chosen
            return (
              <Row
                key={value}
                icon={themeIcons[value]}
                label={name}
                role="radio"
                checked={chosen}
                testID={'theme-' + value}
                onPress={() => themeChoice.choose(value)}
                end={
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderWidth: 1.5,
                      borderRadius: 10,
                      borderColor: colors[chosen ? 'primary' : 'control-outline'],
                    }}
                  >
                    {chosen && (
                      <View
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 5,
                          backgroundColor: colors.primary,
                        }}
                      />
                    )}
                  </View>
                }
              />
            )
          })}
        </Card>
      </View>
      <Text
        style={{
          paddingHorizontal: 6,
          color: colors['muted-foreground'],
          fontSize: typography.label.size,
        }}
      >
        Тема хранится на этом телефоне.
      </Text>
      {themeChoice.notKept && (
        <Alert>Не удалось запомнить тему: после перезапуска она будет прежней.</Alert>
      )}
    </>
  )
})
