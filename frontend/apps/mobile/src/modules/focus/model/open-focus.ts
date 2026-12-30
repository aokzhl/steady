import type { Session } from '@steady/stores'
import { computed, makeObservable, observableRef, reaction, runInAction } from 'mobx'
import type { PhoneStore } from '@/modules/space'

/** What the time tools need of the open space. */
export type FocusSpace = {
  readonly owner: string
  readonly stores: Pick<PhoneStore, 'focus' | 'place' | 'today'>
  /** Counts the openings of its file: what watches it by itself begins anew with each. */
  readonly opening: number
  /** Opens the file anew. */
  readonly retry: () => Promise<void>
  /** Shows an occurrence with its details open, by its id. */
  readonly showOccurrence: (id: string) => Promise<void>
}

/** Where «Фокус» over the whole screen stands, and for which session; null is the one being started. */
type Full = { place: string; session: string | null }
/** Whose «Настроить помодоро…» is open, by the occurrence, and at which place; see `LaunchSheet`. */
type Configuring = { place: string; occurrence: string }

/** The place of the full screen over the modules. */
export const overModules = 'modules'

/** Whether a session is the pomodoro of a task, which has «Фокус» over the whole screen. */
export const isOfTask = (session: Session | null): session is Session =>
  session?.data.tool === 'pomodoro' && session.data.owner !== null

/**
 * The time tools of the open space and what of them is open over its screens. One for the space: it never
 * changes, and what reads it is an `observer`. Without a space, as while the account cannot be read, there is
 * neither a session nor a tool to start.
 */
export class OpenFocus {
  readonly space: FocusSpace | null
  full: Full | null = null
  configuring: Configuring | null = null

  constructor(space: FocusSpace | null) {
    this.space = space
    makeObservable(this, {
      ...{ full: observableRef, configuring: observableRef },
      ...{ session: computed, isKnown: computed, settings: computed },
      areSettingsUnreadable: computed,
    })
  }

  get store() {
    return this.space?.stores.focus ?? null
  }
  /** The only session of the space, also a paused one. */
  get session() {
    return this.store?.session ?? null
  }
  /** Whether it is known if there is a session. */
  get isKnown() {
    return this.store?.isKnown ?? false
  }
  /** What the next pomodoro goes by; null until it is read. */
  get settings() {
    return this.store?.settings ?? null
  }
  get areSettingsUnreadable() {
    return this.store?.areSettingsUnreadable ?? false
  }

  /** Opens the details of the task of a session, by its occurrence. */
  readonly openTask = (occurrence: string) =>
    void this.space
      ?.showOccurrence(occurrence)
      .catch((error: unknown) => console.error('Steady session', error))
  /**
   * Opens «Фокус»: the pomodoro of a task over the whole screen, any other session in the module. Where something
   * covers the modules, `openModule` opens it in the place of that.
   */
  readonly openFocus = (openModule?: () => void) => {
    const { session, space } = this
    if (isOfTask(session)) return this.setFull({ place: overModules, session: session.id })
    if (openModule) return openModule()
    const place = space?.stores.place
    if (place && place.view?.module !== 'focus') place.openModule('focus')
  }

  readonly configure = (place: string, occurrence: string) =>
    this.setConfiguring({ place, occurrence })
  readonly closeConfigure = () => this.setConfiguring(null)

  /** Shows the pomodoro that is being started for a task over the whole screen, at `place`. */
  readonly openFull = (place: string) => {
    const { session } = this
    this.setFull({ place, session: isOfTask(session) ? session.id : null })
  }
  readonly closeFull = () => this.setFull(null)

  /** Follows the session until the returned stop is called: another one does not open by itself. */
  start() {
    return reaction(
      () => this.session,
      (session) => {
        const { full } = this
        if (full?.session === null && isOfTask(session))
          this.setFull({ ...full, session: session.id })
      },
    )
  }

  private setFull(full: Full | null) {
    runInAction(() => (this.full = full))
  }
  private setConfiguring(configuring: Configuring | null) {
    runInAction(() => (this.configuring = configuring))
  }
}
