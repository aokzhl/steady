import { openAccountTasks, openGuestTasks, type TaskSpace } from '@steady/task-sync'
import { randomUUID } from 'expo-crypto'
import { reaction } from 'mobx'
import { accountStore, taskSyncSession } from '@/modules/account'
import { steadyNow } from '@/shared/lib/steady-clock'
import { removeDemoTasks } from '../api/demo-task-storage'
import { openAccountTaskDatabase, openGuestTaskDatabase } from '../api/task-database'

/** Whose tasks the screen shows: the guest's or an account's, by its id. */
type TaskOwner = 'guest' | (string & {})

let followed: TaskOwner | null = null
let current: { owner: TaskOwner; tasks: TaskSpace } | null = null
/** Whose file `reopenTasks` is waiting for; nothing may open it meanwhile. */
let reopening: TaskOwner | null = null

/** Closes the open space; the files stay: an account's with its upload queue for its next sign-in. */
function close() {
  const closing = current
  current = null
  void closing?.tasks.close().catch((error: unknown) => console.error('Steady task space', error))
}

/**
 * Closes the open space as its user leaves it for another one: whoever has its session next finds it on a
 * pause, with the time until now. A pause that cannot be written holds nobody back.
 */
function leave() {
  const left = current
  if (!left) return
  current = null
  void left.tasks
    .suspendSession()
    .catch((error: unknown) => console.error('Steady session', error))
    .then(() => left.tasks.close())
    .catch((error: unknown) => console.error('Steady task space', error))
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
  const tasks =
    owner === 'guest'
      ? openGuestTasks({ database: openGuestTaskDatabase(), newId: randomUUID, ...session })
      : openAccountTasks({
          database: openAccountTaskDatabase(owner),
          owner,
          newId: randomUUID,
          ...session,
          ...taskSyncSession,
        })
  current = { owner, tasks }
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
    await failed.close()
  } finally {
    reopening = null
  }
  tasksFor(owner)
}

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
 */
export function followWorkspaceTasks() {
  void removeDemoTasks().catch((error: unknown) => console.error('Steady demo task', error))
  const stop = reaction(() => accountStore.workspaceOwner, follow, { fireImmediately: true })
  return () => {
    stop()
    followed = null
    close()
  }
}
