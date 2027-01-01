import { AppState, type AppStateStatus } from 'react-native'

type Scheduled = {
  id: string
  title: string
  body: string
  /** The moment it shows at, by the clock of the phone. */
  at: number
}

/** What the phone itself keeps for the app. */
export const phone = {
  /** What the app keeps for the phone itself, and whether there is no room for more. */
  kept: new Map<string, string>(),
  full: false,
  /** By how much the user moved the clock, in ms. */
  clockMoved: 0,
  /** What the user answers, or answered, to the question about notifications. */
  answer: 'granted' as 'granted' | 'denied',
  permission: 'undetermined' as 'undetermined' | 'granted' | 'denied',
  /** Android calls the permission denied before anyone was asked. */
  deniedAtFirst: false,
  /** The system answers about the permission after it. */
  answering: Promise.resolve(),
  /** The user answers after it. */
  deciding: Promise.resolve(),
  /** How many times the user was asked. */
  asked: 0,
  /** The notifications the system has to show, also without the app. */
  scheduled: [] as Scheduled[],
  /** Whether the ones shown were taken away. */
  dismissed: 0,
  /** Whether the phone has a network; `goOnline` changes it. */
  isConnected: true,
  reset() {
    phone.kept = new Map()
    phone.full = false
    phone.clockMoved = 0
    phone.answer = 'granted'
    phone.permission = 'undetermined'
    phone.deniedAtFirst = false
    phone.answering = Promise.resolve()
    phone.deciding = Promise.resolve()
    phone.asked = 0
    phone.scheduled = []
    phone.dismissed = 0
    phone.isConnected = true
  },
}

/** The user sets the clock of the phone forward, or back with a negative `ms`. */
export function moveClock(ms: number) {
  jest.setSystemTime(Date.now() + ms)
  phone.clockMoved += ms
}

/**
 * Stands in for the states of the app. The result tells the app that the phone takes it to the background
 * or back.
 */
export function fakeAppState() {
  const listeners = new Set<(state: AppStateStatus) => void>()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.add(listener as never)
    return { remove: () => listeners.delete(listener as never) } as never
  })
  AppState.currentState = 'active'
  return (state: 'active' | 'inactive' | 'background') => {
    AppState.currentState = state
    listeners.forEach((listener) => listener(state))
  }
}

type BrowserEnd = { type: 'success'; url: string } | { type: 'cancel' | 'dismiss' }

/** The browser of the system over the app, as far as `expo-web-browser` tells of it. */
export const browser = {
  /** The pages that were opened in it, the last one last. */
  pages: [] as string[],
  /** Whether the system has none. */
  isMissing: false,
  end: null as ((end: BrowserEnd) => void) | null,
}
export const webBrowser = {
  WebBrowserResultType: { CANCEL: 'cancel', DISMISS: 'dismiss', OPENED: 'opened' },
  openAuthSessionAsync(page: string) {
    if (browser.isMissing) return Promise.reject(new Error('No browser'))
    browser.pages.push(page)
    return new Promise<BrowserEnd>((resolve) => (browser.end = resolve))
  },
  dismissAuthSession() {
    browser.end?.({ type: 'dismiss' })
    browser.end = null
  },
}

const networkListeners = new Set<(state: { isConnected: boolean }) => void>()

/** `expo-network` as far as the app uses it. */
export const network = {
  getNetworkStateAsync: async () => ({ isConnected: phone.isConnected }),
  addNetworkStateListener(listener: (state: { isConnected: boolean }) => void) {
    networkListeners.add(listener)
    return { remove: () => networkListeners.delete(listener) }
  },
}

/** The phone loses its network or finds one. */
export function goOnline(isConnected: boolean) {
  phone.isConnected = isConnected
  networkListeners.forEach((listener) => listener({ isConnected }))
}

let ids = 0
const permission = () => ({
  status: phone.deniedAtFirst && phone.permission === 'undetermined' ? 'denied' : phone.permission,
  granted: phone.permission === 'granted',
  canAskAgain: phone.permission !== 'denied',
})

/** `expo-notifications` as far as the app uses it. */
export const notifications = {
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationChannelAsync: async () => null,
  async getPermissionsAsync() {
    await phone.answering
    return permission()
  },
  async requestPermissionsAsync() {
    phone.asked++
    await phone.deciding
    phone.permission = phone.answer
    return permission()
  },
  async scheduleNotificationAsync({
    content,
    trigger,
  }: {
    content: { title: string; body: string }
    trigger: { date: number }
  }) {
    if (phone.permission !== 'granted') throw new Error('Notifications are not allowed')
    const id = 'notification-' + ++ids
    phone.scheduled.push({ id, title: content.title, body: content.body, at: trigger.date })
    return id
  },
  async cancelScheduledNotificationAsync(id: string) {
    phone.scheduled = phone.scheduled.filter((each) => each.id !== id)
  },
  async cancelAllScheduledNotificationsAsync() {
    phone.scheduled = []
  },
  async dismissAllNotificationsAsync() {
    phone.dismissed++
  },
}

/** `AsyncStorage` as far as the app uses it. */
export const storage = {
  getAllKeys: async () => [...phone.kept.keys()],
  getItem: async (key: string) => phone.kept.get(key) ?? null,
  setItem: async (key: string, value: string) => void phone.kept.set(key, value),
  removeItem: async (key: string) => void phone.kept.delete(key),
  multiRemove: async (keys: string[]) => keys.forEach((key) => phone.kept.delete(key)),
}

const backs: (() => boolean | null | undefined)[] = []

/** `BackHandler` of Android, which the one of iPhone is not. */
export const backHandler = {
  exitApp() {},
  addEventListener(_event: string, listener: (typeof backs)[number]) {
    backs.push(listener)
    return { remove: () => void backs.splice(backs.indexOf(listener), 1) }
  },
}

/** The system back: the last listener that takes it ends it. */
export const goBack = () => backs.toReversed().some((listener) => listener())
