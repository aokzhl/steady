import { useId, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { CircleUserRound, UserRound, X } from 'lucide-react'
import { planLabel } from '@steady/task-sync/pomodoro'
import {
  longestProfileName,
  profileDeliveryNote,
  profileInitial,
  profileLabel,
} from '@steady/task-sync/profile'
import { currentAccount } from '@/modules/account'
import { GeneralPlanDialog, usePomodoroSettings } from '@/modules/focus'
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

import { useProfileName, type ProfileSpace } from '../model/profile'
import { settings } from '../model/settings'
import { ThemeChoice } from './theme-choice'

type SettingsDialogProps = {
  /** The open space; null while there is none, as for an account that cannot be opened. */
  space: ProfileSpace | null
}

/** «Настройки»: the profile of the space, the theme of this Mac, the pomodoro and the account. */
export const SettingsDialog = observer(function SettingsDialog({ space }: SettingsDialogProps) {
  return settings.shown && <OpenedSettings space={space} />
})

const OpenedSettings = observer(function OpenedSettings({ space }: SettingsDialogProps) {
  const { state } = currentAccount
  const isGuest = state.kind === 'guest'
  const email = 'account' in state ? (state.account?.email ?? null) : null
  const profile = useProfileName(space)
  const [saving, setSaving] = useState(false)
  const id = useId()
  const nameField = useRef<HTMLInputElement>(null)
  const focusBack = useFocusBack()
  /** What comes in the place of the settings. */
  const next = useRef<(() => void) | null>(null)

  /** Closes them with the name kept; a name that is not stays with the reason. */
  async function leave(to: (() => void) | null = null) {
    if (saving) return
    setSaving(true)
    const saved = await profile.save(to === null)
    setSaving(false)
    if (!saved) return nameField.current?.focus()
    next.current = to
    settings.show(false)
  }
  const signIn = () => void leave(() => currentAccount.askSignIn(true))

  const label = profile.name.trim() || email
  const note = profile.delivery && profileDeliveryNote(profile.delivery)
  const describedBy = id + (profile.problem ? 'problem' : 'note')
  return (
    <Dialog open onOpenChange={(open) => open || settings.show(false)}>
      <DialogContent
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
        <DialogTitle>Настройки</DialogTitle>
        <DialogDescription className="sr-only">
          Профиль, внешний вид, помодоро и аккаунт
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
                  disabled={!profile.isRead}
                  readOnly={saving}
                  aria-invalid={profile.problem ? true : undefined}
                  aria-describedby={describedBy}
                  value={profile.name}
                  // Focus counts an emoji as one character, and `maxLength` does not.
                  onChange={({ target }) => {
                    if ([...target.value].length <= longestProfileName)
                      return profile.change(target.value)
                    // What does not fit is not taken, and the caret stays before it.
                    const added = target.value.length - profile.name.length
                    const at = Math.max(0, (target.selectionStart ?? 0) - added)
                    requestAnimationFrame(() => target.setSelectionRange(at, at))
                  }}
                />
                {profile.problem ? (
                  <p id={describedBy} role="alert" className="text-xs text-destructive">
                    {profile.problem}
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
            <PomodoroLine space={space} />
          </section>
          <section aria-labelledby={id + 'account'}>
            <h3 id={id + 'account'}>Аккаунт</h3>
            <div className="settings-line">
              {isGuest ? (
                <span>Гость: данные только на этом Mac</span>
              ) : state.kind === 'checking' ? null : (
                <span className="flex items-center gap-2" title={email ?? undefined}>
                  <CircleUserRound className="size-4 flex-none text-muted-foreground" aria-hidden />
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
function PomodoroLine({ space }: SettingsDialogProps) {
  return space ? (
    <OpenedPomodoroLine {...space} />
  ) : (
    <p className="text-xs text-muted-foreground">
      Параметры будут доступны, когда откроется аккаунт.
    </p>
  )
}

function OpenedPomodoroLine({ scope, opening }: ProfileSpace) {
  const read = usePomodoroSettings({ scope, opening })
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
          scope={scope}
          settings={read}
          onProblem={setProblem}
          onClose={() => setConfiguring(false)}
        />
      )}
    </>
  )
}
