import { useEffect, useRef, useState } from 'react'
import { normalProfileName, profileNameProblem } from '@steady/task-sync/profile'
import { setProfileName, watchProfile, type Profile } from '@/shared/api'
import { useUnsavedInput } from '@/shared/lib/unsaved-input'

/** The space whose profile it is; a new opening reads it anew. */
export type ProfileSpace = { scope: string; opening: number }

/**
 * The name of the profile of `space` as it is typed. `save` writes what the user has changed; it is false when
 * the name stays with `problem`.
 */
export function useProfileName(space: ProfileSpace | null) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [failed, setFailed] = useState(false)
  // Null while the user has not changed it: then it follows the other devices.
  const [typed, setTyped] = useState<{ name: string; basedOn: number | undefined } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const { scope, opening } = space ?? {}
  useEffect(() => {
    if (scope === undefined) return
    return watchProfile(scope, (read) => {
      setFailed(read === null)
      if (read) setProfile(read)
    })
  }, [scope, opening])

  async function save() {
    if (!typed || scope === undefined) return true
    const wrong = profileNameProblem(typed.name)
    setProblem(wrong)
    if (wrong) return false
    // After a conflict the same name is a choice between the two.
    const isSame = normalProfileName(typed.name) === profile?.name
    try {
      if (!isSame || profile?.delivery.state === 'conflict')
        await setProfileName(scope, typed.name, typed.basedOn)
      setTyped(null)
      return true
    } catch {
      setProblem('Не удалось сохранить имя. Повторите попытку.')
      return false
    }
  }
  const latest = useRef(save)
  useEffect(() => {
    latest.current = save
  })
  const [saveTyped] = useState(() => () => latest.current())
  useUnsavedInput(typed !== null, saveTyped)

  return {
    name: typed?.name ?? profile?.name ?? '',
    delivery: profile?.delivery ?? null,
    isRead: profile !== null,
    problem: problem ?? (failed ? 'Не удалось прочитать имя профиля.' : null),
    change(name: string) {
      setProblem(null)
      setTyped({ name, basedOn: typed ? typed.basedOn : profile?.revision })
    },
    save,
  }
}
