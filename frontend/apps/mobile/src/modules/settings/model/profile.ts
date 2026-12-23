import type { Profile } from '@steady/task-sync'
import { longestProfileName, profileNameProblem } from '@steady/task-sync/profile'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/**
 * The profile of the space of `owner`, live; null without a space and until it is read. `failed` tells that it
 * cannot be.
 */
export function useProfile(
  owner: string | null,
  opening: number,
): { profile: Profile | null; failed: boolean } {
  const [read, setRead] = useState<{ owner: string; profile: Profile } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchProfile((profile) => {
          setRead({ owner, profile })
          setFailed(false)
        }, onError),
      () => setFailed(true),
    )
  }, [owner, opening])
  return { profile: read !== null && read.owner === owner ? read.profile : null, failed }
}

/**
 * The name the user types over the one of `profile`. It stays while the settings are open, and is saved with
 * «Сохранить» or before the space is left.
 */
export function useNameEdit(owner: string | null, profile: Profile | null) {
  /** What is typed and the revision it began on; null until the field is touched. */
  const [typed, setTyped] = useState<{ text: string; basedOn: number } | null>(null)
  const { mutateAsync, isPending, isError, reset } = useMutation({
    mutationFn: async ({ text, basedOn }: { text: string; basedOn: number }) =>
      tasksFor(owner ?? '').setProfileName(text, basedOn),
    ...command,
  })
  const problem = typed && profileNameProblem(typed.text)
  /** Focus did not take the last name: «Сохранить» sends the one on screen again, touched or not. */
  const wrong = profile?.delivery.state === 'conflict' || profile?.delivery.state === 'rejected'
  /** Keeps what is typed, and with `again` a name Focus did not take; false if it could not be. */
  async function save({ again = false } = {}): Promise<boolean> {
    const shown = profile && { text: profile.name ?? '', basedOn: profile.revision }
    const name = typed ?? (again && wrong ? shown : null)
    if (name === null) return true
    if (problem !== null) return false
    try {
      await mutateAsync(name)
    } catch (error) {
      console.error('Steady profile', error)
      return false
    }
    // Typed on meanwhile it is not kept yet.
    setTyped((now) => (now === typed ? null : now))
    return true
  }
  const latest = useRef(save)
  useEffect(() => {
    latest.current = save
  })
  const touched = typed !== null
  useEffect(() => {
    if (!touched) return
    return holdUnsavedInput({
      save: () => latest.current(),
      loss: 'Имя профиля не сохранено. Если сменить аккаунт, оно пропадёт.',
    })
  }, [touched])
  return {
    text: typed?.text ?? profile?.name ?? '',
    /** Something is typed and not kept. */
    touched,
    wrong,
    /** Whether there is something to save. */
    ready: (typed !== null || wrong) && problem === null && !isPending,
    problem,
    failed: isError,
    type(text: string) {
      // Longer than fits it is not taken at all: cut off, a paste in the middle would take the end away.
      if ([...text].length > longestProfileName) return
      reset()
      setTyped({ text, basedOn: typed?.basedOn ?? profile?.revision ?? 1 })
    },
    save,
  }
}
