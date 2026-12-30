import { makeAutoObservable } from 'mobx'

export type SettingsPage = 'main' | 'profile' | 'appearance'

/** Which page of «Настройки» is open over the module; none of them after a restart (M12 (#136)). */
export class SettingsPlace {
  page: SettingsPage | null = null

  constructor() {
    makeAutoObservable(this, {}, { autoBind: true })
  }

  show(page: SettingsPage | null) {
    this.page = page
  }
  /** «←» and the system back: to the first page, then to the module. */
  leave() {
    this.page = this.page === 'main' ? null : 'main'
  }
  /** The name was kept: its page is over, unless the user has left it. */
  leaveProfile() {
    if (this.page === 'profile') this.page = 'main'
  }
}
