import { makeObservable, observable, runInAction } from 'mobx'

/** Whether «Настройки» are open: the account dialog and the app menu open them. */
class Settings {
  shown = false

  constructor() {
    makeObservable(this, { shown: observable })
  }

  show(shown: boolean) {
    runInAction(() => {
      this.shown = shown
    })
  }
}

export const settings = new Settings()
