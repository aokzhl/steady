import type { ThemePort } from '@steady/task-sync'
import { makeObservable, observable, runInAction } from 'mobx'
import { Appearance } from 'react-native'
import { keepTheme, readKeptTheme } from '../api/theme-storage'

export const themes = [
  { value: 'light', name: 'Светлая' },
  { value: 'dark', name: 'Тёмная' },
  { value: 'system', name: 'Как в системе' },
] as const
export type Theme = (typeof themes)[number]['value']

/**
 * The theme of the app on this phone, one for the guest and every account. The system draws its own sheets
 * and dialogs in it as well.
 */
class ThemeChoice {
  chosen: Theme = 'system'
  /** The choice holds until the app ends, and could not be kept for the next start. */
  notKept = false

  constructor() {
    makeObservable(this, { chosen: observable, notKept: observable })
  }

  /** Brings the kept theme back, before the first frame. */
  restore() {
    let kept: string | undefined
    try {
      kept = readKeptTheme()
    } catch (error) {
      console.error('Steady theme', error)
    }
    const theme = themes.find(({ value }) => value === kept)?.value
    // The system one needs nothing.
    if (theme && theme !== 'system') this.apply(theme)
  }

  choose(theme: Theme) {
    this.apply(theme)
    let notKept = false
    try {
      keepTheme(theme)
    } catch (error) {
      console.error('Steady theme', error)
      notKept = true
    }
    runInAction(() => {
      this.notKept = notKept
    })
  }

  /** The theme for a Proposal of the Assistant: unlike `choose`, one that cannot be kept changes nothing. */
  readonly port: ThemePort = {
    read: () => this.chosen,
    choose: async (theme) => {
      keepTheme(theme)
      runInAction(() => (this.notKept = false))
      this.apply(theme)
    },
  }

  private apply(theme: Theme) {
    runInAction(() => {
      this.chosen = theme
    })
    Appearance.setColorScheme(theme === 'system' ? 'auto' : theme)
  }
}

export const themeChoice = new ThemeChoice()
