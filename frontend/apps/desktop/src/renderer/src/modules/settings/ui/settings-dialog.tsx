import { useEffect, useId, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { CircleUserRound, UserRound, X } from 'lucide-react'
import type { FocusStore, SpaceStore } from '@steady/stores'
import { planLabel } from '@steady/task-sync/pomodoro'
import {
  longestProfileName,
  profileDeliveryNote,
  profileInitial,
  profileLabel,
} from '@steady/task-sync/profile'
import { currentAccount, PasswordStep, signInMethods, SignInMethods } from '@/modules/account'
import { AssistantSettings } from '@/modules/assistant'
import { GeneralPlanDialog } from '@/modules/focus'
import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  useFocusBack,
} from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'

import { settings } from '../model/settings'
import { ThemeChoice } from './theme-choice'

type SettingsDialogProps = {
  /** The open space; null while there is none, as for an account that cannot be opened. */
  stores: SpaceStore | null
  /** A new opening of the space reads the profile anew. */
  opening: number
}

/** «Настройки»: the profile of the space, the theme of this Mac, the pomodoro, the Assistant and the account. */
export const SettingsDialog = observer(function SettingsDialog(props: SettingsDialogProps) {
  return settings.shown && <OpenedSettings {...props} />
})

const OpenedSettings = observer(function OpenedSettings({ stores, opening }: SettingsDialogProps) {
  const { state } = currentAccount
  const isGuest = state.kind === 'guest'
  const email = 'account' in state ? (state.account?.email ?? null) : null
  const profile = stores?.profile ?? null
  // It is followed for the dialog alone, and what was typed and not saved goes with it.
  useEffect(() => profile?.watch(), [profile, opening])
  useEffect(() => () => profile?.end(), [profile])
  const { name = '', problem = null, delivery = null } = profile ?? {}
  const [saving, setSaving] = useState(false)
  const id = useId()
  const nameField = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLDivElement>(null)
  // A closed session has to be entered again before sso tells of them.
  const hasMethods = email !== null && state.kind !== 'signInRequired'
  const { accountId } = currentAccount
  useEffect(
    () => (hasMethods && accountId !== null ? signInMethods.open() : undefined),
    [hasMethods, accountId],
  )
  const { isSettingPassword } = signInMethods
  const wasSettingPassword = useRef(false)
  useEffect(() => {
    // The focus went with the step.
    if (wasSettingPassword.current && !isSettingPassword) content.current?.focus()
    wasSettingPassword.current = isSettingPassword
  }, [isSettingPassword])
  const focusBack = useFocusBack()
  /** What comes in the place of the settings. */
  const next = useRef<(() => void) | null>(null)

  /** Closes them with the name kept; a name that is not stays with the reason. */
  async function leave(to: (() => void) | null = null) {
    if (saving) return
    setSaving(true)
    const saved = profile === null || (await profile.save(to === null))
    setSaving(false)
    if (!saved) return nameField.current?.focus()
    next.current = to
    settings.show(false)
  }
  const signIn = () => void leave(() => currentAccount.askSignIn(true))

  const label = name.trim() || email
  const note = delivery && profileDeliveryNote(delivery)
  const describedBy = id + (problem ? 'problem' : 'note')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return
        if (isSettingPassword) signInMethods.closePassword()
        else settings.show(false)
      }}
    >
      <DialogContent
        ref={content}
        className="max-h-[calc(100dvh-24px)] w-[min(24rem,calc(100vw-2rem))] gap-4 overflow-auto"
        onOpenAutoFocus={(event) => {
          // The field takes the focus once it is asked for: nothing is typed over a name by accident.
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        onCloseAutoFocus={(event) => {
          focusBack(event)
          next.current?.()
        }}
      >
        {isSettingPassword ? (
          <PasswordStep />
        ) : (
          <>
            <DialogTitle>Настройки</DialogTitle>
            <DialogDescription className="sr-only">
              Профиль, внешний вид, помодоро, Ассистент, аккаунт и способы входа
            </DialogDescription>
            <form
              id={id}
              noValidate
              className="settings-sections"
              onSubmit={(event) => {
                event.preventDefault()
                void leave()
              }}
            >
              <section aria-labelledby={id + 'profile'}>
                <h3 id={id + 'profile'}>Профиль</h3>
                <div className="settings-profile">
                  <span className="settings-avatar" aria-hidden>
                    {label ? profileInitial(label) : <UserRound />}
                  </span>
                  <div className="grid gap-1.5">
                    <label htmlFor={id + 'name'} className="text-sm font-medium">
                      Имя профиля
                    </label>
                    <Input
                      ref={nameField}
                      id={id + 'name'}
                      autoComplete="off"
                      placeholder={isGuest || email ? profileLabel(null, email) : undefined}
                      disabled={!profile?.isRead}
                      readOnly={saving}
                      aria-invalid={problem ? true : undefined}
                      aria-describedby={describedBy}
                      value={name}
                      // Focus counts an emoji as one character, and `maxLength` does not.
                      onChange={({ target }) => {
                        if ([...target.value].length <= longestProfileName)
                          return profile?.type(target.value)
                        // What does not fit is not taken, and the caret stays before it.
                        const added = target.value.length - name.length
                        const at = Math.max(0, (target.selectionStart ?? 0) - added)
                        requestAnimationFrame(() => target.setSelectionRange(at, at))
                      }}
                    />
                    {problem ? (
                      <p id={describedBy} role="alert" className="text-xs text-destructive">
                        {problem}
                      </p>
                    ) : (
                      <p id={describedBy} role="status" className="text-xs text-muted-foreground">
                        {isGuest
                          ? 'Хранится только на этом Mac'
                          : (note ?? 'Синхронизируется с аккаунтом')}
                      </p>
                    )}
                  </div>
                </div>
              </section>
              <section aria-labelledby={id + 'theme'}>
                <h3 id={id + 'theme'}>Внешний вид</h3>
                <ThemeChoice />
              </section>
              <section aria-labelledby={id + 'pomodoro'}>
                <h3 id={id + 'pomodoro'}>Помодоро</h3>
                {stores ? (
                  <PomodoroLine focus={stores.focus} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Параметры будут доступны, когда откроется аккаунт.
                  </p>
                )}
              </section>
              <AssistantSettings isGuest={isGuest} onLeave={(next) => void leave(next)} />
              <section aria-labelledby={id + 'account'}>
                <h3 id={id + 'account'}>Аккаунт</h3>
                <div className="settings-line">
                  {isGuest ? (
                    <span>Гость: данные только на этом Mac</span>
                  ) : state.kind === 'checking' ? null : (
                    <span className="flex items-center gap-2" title={email ?? undefined}>
                      <CircleUserRound
                        className="size-4 flex-none text-muted-foreground"
                        aria-hidden
                      />
                      <span className="truncate">{email ?? 'Аккаунт недоступен'}</span>
                    </span>
                  )}
                  <div className="flex gap-2">
                    {!isGuest && state.kind !== 'checking' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void leave(() => currentAccount.askSignOut(true))}
                      >
                        Выйти
                      </Button>
                    )}
                    {(isGuest || state.kind === 'signInRequired') && (
                      <Button type="button" variant="outline" size="sm" onClick={signIn}>
                        Войти
                      </Button>
                    )}
                  </div>
                </div>
              </section>
              {email !== null && (
                <section aria-labelledby={id + 'methods'}>
                  <h3 id={id + 'methods'}>Способы входа</h3>
                  {hasMethods ? (
                    <SignInMethods />
                  ) : (
                    <p className="sign-in-note">
                      Сессия завершилась. Войдите снова, чтобы изменить способы входа.
                    </p>
                  )}
                </section>
              )}
            </form>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Отмена
                </Button>
              </DialogClose>
              <Button type="submit" form={id} aria-disabled={saving || undefined}>
                Сохранить
              </Button>
            </div>
          </>
        )}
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

/** The general settings of the pomodoro in short, with their dialog. */
const PomodoroLine = observer(function PomodoroLine({ focus }: { focus: FocusStore }) {
  const { settings: read } = focus
  const [configuring, setConfiguring] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <>
      <div className="settings-line">
        <span>{read ? planLabel(read.plan) : '\u00a0'}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          // They are being read.
          aria-disabled={read ? undefined : true}
          onClick={() => {
            setProblem(null)
            if (read) setConfiguring(true)
          }}
        >
          Параметры помодоро…
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {configuring && read && (
        <GeneralPlanDialog
          focus={focus}
          settings={read}
          onProblem={setProblem}
          onClose={() => setConfiguring(false)}
        />
      )}
    </>
  )
})
