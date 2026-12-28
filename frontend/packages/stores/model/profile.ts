import type { Profile } from '@steady/task-sync'
import { normalProfileName, profileNameProblem } from '@steady/task-sync/profile'
import { makeAutoObservable, observableRef, observableStruct, runInAction } from 'mobx'

export type ProfileApi = {
  /** Null tells that it cannot be read. */
  watch(listener: (profile: Profile | null) => void): () => void
  setName(name: string, basedOn: number | undefined): Promise<void>
}

/**
 * The profile of the space with its name as it is typed. Only `save` writes it, not leaving the app: a name
 * typed in part is not one, and it goes with its form, see `end`.
 */
export class ProfileStore {
  private profile: Profile | null = null
  /** Null while the user has not changed it: then it follows the other devices. */
  private typed: { name: string; basedOn: number | undefined } | null = null
  /** What is wrong with the name, or why it was not saved; null until it is typed anew. */
  wrong: string | null = null
  /** Whether the profile could not be read the last time; the one read before stays. */
  isUnreadable = false
  /** The form on screen; what was being saved for another one tells nothing here. */
  private form: object = {}
  private readonly api: ProfileApi

  constructor(api: ProfileApi) {
    this.api = api
    makeAutoObservable<this, 'api' | 'form' | 'profile' | 'typed'>(
      this,
      { api: false, form: false, profile: observableStruct, typed: observableRef },
      { autoBind: true },
    )
  }

  get isRead() {
    return this.profile !== null
  }
  get name() {
    return this.typed?.name ?? this.profile?.name ?? ''
  }
  /** The name the space has, without what is typed; null without one. */
  get savedName() {
    return this.profile?.name ?? null
  }
  /** Whether something is typed and not saved. */
  get isTyped() {
    return this.typed !== null
  }
  /** Focus did not take the last name: `save(true)` sends the one that is shown again. */
  get isUnaccepted() {
    const state = this.profile?.delivery.state
    return state === 'conflict' || state === 'rejected'
  }
  get delivery() {
    return this.profile?.delivery ?? null
  }
  /** What is wrong with the name, or why it was not saved or read. */
  get problem() {
    return this.wrong ?? (this.isUnreadable ? 'Не удалось прочитать имя профиля.' : null)
  }

  watch() {
    return this.api.watch(this.receive)
  }
  receive(profile: Profile | null) {
    this.isUnreadable = profile === null
    if (profile) this.profile = profile
  }

  /** The form is gone: the next one reads the profile anew and has nothing of this one. */
  end() {
    this.profile = null
    this.typed = null
    this.wrong = null
    this.isUnreadable = false
    this.form = {}
  }

  type(name: string) {
    this.wrong = null
    this.typed = { name, basedOn: this.typed ? this.typed.basedOn : this.profile?.revision }
  }

  /**
   * Writes the typed name; false when it stays with `problem`. With `again` it also sends the one that is
   * shown after a conflict or a refusal, which the user keeps so.
   */
  async save(again: boolean) {
    const { profile, typed, form, isUnaccepted } = this
    const kept =
      profile && isUnaccepted && again ? { name: profile.name ?? '', basedOn: undefined } : null
    const chosen = typed ?? kept
    if (!chosen) return true
    this.wrong = profileNameProblem(chosen.name)
    if (this.wrong !== null) return false
    try {
      if (isUnaccepted || normalProfileName(chosen.name) !== profile?.name)
        await this.api.setName(chosen.name, chosen.basedOn)
      runInAction(() => {
        // What the user has typed on meanwhile is not saved yet.
        if (this.typed === typed) this.typed = null
      })
      return true
    } catch {
      runInAction(() => {
        if (this.form === form) this.wrong = 'Не удалось сохранить имя. Повторите попытку.'
      })
      return false
    }
  }
}
