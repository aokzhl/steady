import type { PhoneStore } from '@/modules/space'
import { useEffect } from 'react'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/** What the settings need of the open space. */
export type SettingsSpace = {
  readonly stores: Pick<PhoneStore, 'profile'>
  /** Counts the openings of its file: the profile is read anew with each. */
  readonly opening: number
}

/**
 * The profile of `space` while the settings are on screen; null without a space. It is followed for them
 * alone. What is typed is saved with «Сохранить» or before the space is left, and else goes with them.
 */
export function useProfile(space: SettingsSpace | null) {
  const profile = space?.stores.profile ?? null
  const opening = space?.opening ?? 0
  useEffect(() => profile?.watch(), [profile, opening])
  useEffect(() => () => profile?.end(), [profile])
  const isTyped = profile?.isTyped ?? false
  useEffect(() => {
    if (profile === null || !isTyped) return
    return holdUnsavedInput({
      save: () => profile.save(false),
      loss: 'Имя профиля не сохранено. Если сменить аккаунт, оно пропадёт.',
    })
  }, [profile, isTyped])
  return profile
}
