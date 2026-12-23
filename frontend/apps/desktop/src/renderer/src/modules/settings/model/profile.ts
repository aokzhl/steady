import { useEffect, useState } from 'react'
import { normalProfileName, profileNameProblem } from '@steady/task-sync/profile'
import { setProfileName, watchProfile, type Profile } from '@/shared/api'

/** The space whose profile it is; a new opening reads it anew. */
export type ProfileSpace = { scope: string; opening: number }

/**
 * The name of the profile of `space` as it is typed. Only `save` writes it, not leaving the app: a name typed in
 * part is not one. It is false when the name stays with `problem`.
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

  /**
   * Writes the typed name. With `again` it also sends the one that is shown after a conflict or a refusal, which
   * the user keeps so.
   */
  async function save(again: boolean) {
    const state = profile?.delivery.state
    const isKept = state !== 'conflict' && state !== 'rejected'
    const kept =
      profile && !isKept && again ? { name: profile.name ?? '', basedOn: undefined } : null
    const chosen = typed ?? kept
    if (!chosen || scope === undefined) return true
    const wrong = profileNameProblem(chosen.name)
    setProblem(wrong)
    if (wrong) return false
    try {
      if (!isKept || normalProfileName(chosen.name) !== profile?.name)
        await setProfileName(scope, chosen.name, chosen.basedOn)
      setTyped(null)
      return true
    } catch {
      setProblem('Не удалось сохранить имя. Повторите попытку.')
      return false
    }
  }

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
