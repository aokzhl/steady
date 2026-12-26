import { FocusStore, type FocusApi } from '@steady/stores'
import { makeObservable, observable, runInAction } from 'mobx'
import type { PanelApi } from '@/shared/panel-api'

type SessionApi = Pick<PanelApi, 'watchSession' | 'start' | 'change' | 'adjust' | 'save'>

const notHere = () => Promise.reject(new Error('The panel has no settings'))

/** The commands of the session through main; the panel has nothing else of the space. */
const focusApi = (api: SessionApi): FocusApi => ({
  watchSession: (listener) => api.watchSession((read) => listener(read ?? { session: null })),
  watchSettings: () => () => {},
  startSession: (tool) =>
    api.start(tool).catch(() => {
      // Why main refused it is said in Steady: here the tool only did not start.
      throw new Error('The tool did not start')
    }),
  changeSession: api.change,
  adjustSession: api.adjust,
  saveSession: api.save,
  ...{ savePlan: notHere, saveTaskPlan: notHere, resetCycle: notHere },
})

/** The session of the space that is open in Steady, live from main, with its commands. */
export class OpenSession {
  readonly focus: FocusStore
  /** Whether there is a space at all; null until it is known. */
  isOpen: boolean | null = null

  constructor(api: SessionApi) {
    const watchSession: SessionApi['watchSession'] = (listener) =>
      api.watchSession((read) =>
        runInAction(() => {
          this.isOpen = read !== null
          listener(read)
        }),
      )
    this.focus = new FocusStore(focusApi({ ...api, watchSession }), {
      monotonic: () => performance.now(),
    })
    makeObservable(this, { isOpen: observable })
  }

  watch() {
    return this.focus.watch()
  }
}
