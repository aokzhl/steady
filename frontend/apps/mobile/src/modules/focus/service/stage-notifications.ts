import AsyncStorage from '@react-native-async-storage/async-storage'
import type { StageEnd } from '@steady/task-sync'
import * as Notifications from 'expo-notifications'
import { AppState, Platform } from 'react-native'
import { steadyNow } from '@/shared/lib/steady-clock'

// The local notifications of the ends of the stages of a pomodoro (M2 (#136)). The system keeps and shows
// them without the app, also after the phone restarts; nothing is sent anywhere. While the app is on
// screen the system shows none: the screen tells the end itself.
//
// Android gives an inexact alarm minutes after its time, too late for a break of five. So app.json asks
// for exact ones: `USE_EXACT_ALARM`, which timers get without a question, and `SCHEDULE_EXACT_ALARM` for
// Android 12, which does not know it. Neither a service that runs all the time nor an alarm clock in the
// status bar is needed. If exact alarms are refused all the same, the notification comes inexactly.

/** How many ends are planned ahead: iOS keeps 64 notifications of an app at most. */
export const plannedEnds = 32

/** The end of a stage `after` ms from now. */
export type ComingEnd = Omit<StageEnd, 'at'> & { after: number }

const channel = 'pomodoro'

function textOf({ stage, next, goesOn }: ComingEnd) {
  const title = stage === 'work' ? 'Интервал закончен' : 'Отдых закончен'
  if (next === null) return { title, body: 'Помодоро закончено.' }
  if (next === 'work')
    return { title, body: goesOn ? 'Начался рабочий интервал.' : 'Пора вернуться к работе.' }
  const kind = next === 'longBreak' ? 'длинный' : 'короткий'
  return { title, body: goesOn ? `Начался ${kind} отдых.` : `Пора начать ${kind} отдых.` }
}

/** What the system has to show, with its moments by `steadyNow`; null for what an earlier start left. */
let planned: { id: string; at: number }[] | null = null
let turns: Promise<void> = Promise.resolve()
/** What was asked for last. */
let last: { ends: readonly ComingEnd[]; asked: number } = { ends: [], asked: 0 }

/**
 * Plans the notifications of `ends` in place of all the earlier ones; without any it takes them back. Plans
 * follow one another, and one that a newer one waits behind is left unfinished.
 *
 * The user may lock the phone right after the start, and an answer of the system about the permission has
 * taken longer than the app then goes on. So a plan never waits for it: what is not allowed yet is refused, and
 * is planned again once the user agrees.
 */
export function planNotifications(ends: readonly ComingEnd[], asked = steadyNow()): Promise<void> {
  const plan = { ends, asked }
  last = plan
  turns = turns
    .then(async () => {
      // The app may still run for a moment in the background as a stage ends: the system is about to tell
      // of that end, so it stays. On screen it is known already.
      const away = AppState.currentState === 'background'
      const now = steadyNow()
      if (!away) await Notifications.dismissAllNotificationsAsync()
      if (planned === null) await Notifications.cancelAllScheduledNotificationsAsync()
      const left = planned ?? []
      planned = away ? left.filter(({ at }) => at <= now) : []
      for (const { id, at } of left)
        if (!away || at > now) await Notifications.cancelScheduledNotificationAsync(id)
      if (ends.length === 0) return
      let problem: unknown = null
      try {
        await schedule(plan, planned)
      } catch (error) {
        problem = error
      }
      if (!away) void askToNotify(problem)
    })
    .catch((error: unknown) => {
      // What was left is not known any more, so the next plan takes back everything.
      planned = null
      report(error)
    })
  return turns
}

const report = (error: unknown) => console.error('Steady notifications', error)

async function schedule(plan: typeof last, done: { id: string; at: number }[]) {
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync(channel, {
      name: 'Помодоро',
      importance: Notifications.AndroidImportance.HIGH,
    })
  for (const end of plan.ends) {
    const at = plan.asked + end.after
    const after = at - steadyNow()
    if (plan !== last) return
    if (after <= 0) continue
    const id = await Notifications.scheduleNotificationAsync({
      content: { ...textOf(end), sound: 'default' },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: Date.now() + after,
        channelId: channel,
      },
    })
    done.push({ id, at })
  }
}

let asking = false
/** Kept once the user refused: Android would let the app ask again at the next pomodoro. */
const refusedKey = 'steady.notifications-refused'

/**
 * Asks the user once whether the notifications may show, the first time there is one, and plans the last ones
 * again if so. `problem` is why they were refused, null if they were not.
 */
async function askToNotify(problem: unknown) {
  if (asking) return
  asking = true
  try {
    const known = await Notifications.getPermissionsAsync()
    if (known.granted && problem !== null) report(problem)
    // Android says «denied» also before it was ever asked, so whether it may be asked tells.
    if (known.granted || !known.canAskAgain || (await AsyncStorage.getItem(refusedKey))) return
    const answer = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    })
    if (answer.granted) void planNotifications(last.ends, last.asked)
    else await AsyncStorage.setItem(refusedKey, 'yes')
  } catch (error) {
    report(error)
  } finally {
    asking = false
  }
}
