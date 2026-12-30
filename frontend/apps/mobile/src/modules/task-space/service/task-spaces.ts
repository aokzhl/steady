import type { PowerSyncDatabase } from '@powersync/react-native'
import {
  finishGuestImport,
  guestImportStatus,
  importGuest,
  openAccountTasks,
  openGuestTasks,
  readGuestImport,
  settleGuestImport,
  untilFirstLoad,
  type AccountFile,
  type GuestImportStatus,
  type TaskSpace,
  type ThemePort,
} from '@steady/task-sync'
import { randomUUID } from 'expo-crypto'
import { reaction } from 'mobx'
import { accountStore, taskSyncSession } from '@/modules/account'
import { steadyNow } from '@/shared/lib/steady-clock'
import { removeDemoTasks } from '../api/demo-task-storage'
import { openAccountTaskDatabase, openGuestTaskDatabase } from '../api/task-database'

/** Whose tasks the screen shows: the guest's or an account's, by its id. */
type TaskOwner = 'guest' | (string & {})

let followed: TaskOwner | null = null
let current: { owner: TaskOwner; tasks: TaskSpace; database: PowerSyncDatabase } | null = null
/** See `followWorkspaceTasks`. */
let theme: ThemePort | undefined
/** Whose file `reopenTasks` is waiting for; nothing may open it meanwhile. */
let reopening: TaskOwner | null = null

/** The spaces that close and the work on the file of the guest without its space, one after another. */
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.catch(() => {}).then(work)
  last = next.catch(() => {})
  return next
}

/** Closes the open space; the files stay: an account's with its upload queue for its next sign-in. */
function close() {
  const closing = current
  current = null
  if (!closing) return
  void inTurn(() => closing.tasks.close()).catch((error: unknown) =>
    console.error('Steady task space', error),
  )
}

/**
 * Closes the open space as its user leaves it for another one, once a move of the guest into it has ended:
 * whoever has its session next finds it on a
 * pause, with the time until now. A pause that cannot be written holds nobody back.
 */
function leave() {
  const left = current
  if (!left) return
  current = null
  // The pause is at this moment, however long the closing waits.
  const paused = left.tasks
    .suspendSession()
    .catch((error: unknown) => console.error('Steady session', error))
  void inTurn(async () => {
    await paused
    await left.tasks.close()
  }).catch((error: unknown) => console.error('Steady task space', error))
}

/** Opens the file of an account for a moment, without its space; one that was not there is empty. */
async function accountFile(account: string): Promise<AccountFile> {
  const database = openAccountTaskDatabase(account)
  return { database, close: () => database.close() }
}

/**
 * How the session of a space goes on the phone: the system ends the app in the background by itself, and
 * the session goes on (M2 (#136)); a clock moved meanwhile changes nothing of its time.
 */
const session = { overRestart: 'goOn', monotonic: steadyNow } as const

/**
 * One open task space at a time: the guest's file `guest/tasks.sqlite`, never connected, or an
 * account's `accounts/<id>/tasks.sqlite`, synced through PowerSync. Opening one closes the other.
 */
function open(owner: TaskOwner) {
  if (current?.owner === owner) return current.tasks
  leave()
  const before = last
  const database = owner === 'guest' ? openGuestTaskDatabase() : openAccountTaskDatabase(owner)
  const tasks =
    owner === 'guest'
      ? openGuestTasks({
          database,
          newId: randomUUID,
          // The space of the account may still be closing.
          accountFile: (account) => before.then(() => accountFile(account)),
          ...session,
        })
      : openAccountTasks({
          database,
          owner,
          newId: randomUUID,
          ...(theme && { theme }),
          ...session,
          ...taskSyncSession,
        })
  current = { owner, tasks, database }
  return tasks
}

/** The task space of the owner on screen; a late request for an owner that left is refused. */
export function tasksFor(owner: TaskOwner) {
  if (owner !== followed || owner === reopening) throw new Error('Пространство задач закрыто.')
  return open(owner)
}

/**
 * Opens the space of the owner on screen anew: a file that could not be opened does not recover
 * by itself.
 */
export async function reopenTasks(owner: TaskOwner) {
  const failed = tasksFor(owner)
  current = null
  // The new space opens the file only after the old one has let it go.
  reopening = owner
  try {
    await inTurn(() => failed.close())
  } finally {
    reopening = null
  }
  tasksFor(owner)
}

/**
 * Works with the file of the guest while the space of the account `owner` is open. A move into another
 * account that was interrupted is settled first: this one gets nothing of it.
 */
function withGuest<T>(
  owner: string,
  work: (files: { guest: PowerSyncDatabase; account: PowerSyncDatabase }) => Promise<T>,
): Promise<T> {
  tasksFor(owner)
  const account = current!.database
  return inTurn(async () => {
    const guest = openGuestTaskDatabase()
    try {
      const mark = await readGuestImport(guest)
      if (mark && mark.account !== owner) await settleGuestImport(guest, accountFile)
      return await work({ guest, account })
    } finally {
      await guest.close()
    }
  })
}

/** What the guest could bring into the account `owner`, and whether a move into it has not ended. */
export const readGuestMove = async (owner: string): Promise<GuestImportStatus> =>
  withGuest(owner, guestImportStatus)

/** Moves what the guest has into the account `owner`, which the user agreed to, or goes on with that. */
export async function moveGuest(owner: string): Promise<void> {
  const tasks = tasksFor(owner)
  await withGuest(owner, (files) =>
    importGuest({ ...files, owner, newId: randomUUID, ready: () => untilFirstLoad(tasks) }),
  )
}

/** Takes the consent back after a failure; what the account already has goes from the guest all the same. */
export const leaveGuestData = async (owner: string): Promise<void> =>
  withGuest(owner, finishGuestImport)

/** Settles once nothing works with the file of the guest: an account is not left in the middle of a move. */
export const guestMoveEnds = (): Promise<unknown> => last

/** Changes of the signed-in or lapsed account that Focus has not accepted yet. */
export function unsentAccountChanges(owner: string) {
  return tasksFor(owner).unsentChanges()
}

function follow(owner: TaskOwner | null) {
  followed = owner
  if (owner) open(owner)
  else leave()
}

/**
 * Keeps the space of the workspace owner open on every screen, so a signed-in account keeps
 * syncing; signing in, out or to another account switches it. The demo task of earlier versions
 * is removed on the way. Returns the stop, which closes the space: the app goes, as with the system back on
 * Android, and not its user, so the session goes on.
 *
 * `themeOfPhone` is what the Assistant may propose to change; an account that was in the middle of that puts it right
 * as its file opens.
 */
export function followWorkspaceTasks(themeOfPhone?: ThemePort) {
  theme = themeOfPhone
  void removeDemoTasks().catch((error: unknown) => console.error('Steady demo task', error))
  const stop = reaction(() => accountStore.workspaceOwner, follow, { fireImmediately: true })
  return () => {
    stop()
    followed = null
    close()
  }
}
