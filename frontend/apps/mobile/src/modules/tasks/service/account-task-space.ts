import { openAccountTasks, type AccountTasks } from '@steady/task-sync'
import { randomUUID } from 'expo-crypto'
import { taskSyncSession } from '@/modules/account'
import { openAccountTaskDatabase } from '../api/account-task-database'

let signedIn: string | null = null
let current: { owner: string; tasks: AccountTasks } | null = null

function close() {
  const closing = current
  current = null
  // The file and its upload queue stay on the device for the next sign-in of the same account.
  void closing?.tasks.close().catch((error: unknown) => console.error('Steady task space', error))
}

/** The space of the signed-in account; a late request for an account that left is refused. */
export function accountTasksFor(owner: string) {
  if (owner !== signedIn) throw new Error('Пространство задач аккаунта закрыто.')
  if (current?.owner === owner) return current.tasks
  close()
  const tasks = openAccountTasks({
    database: openAccountTaskDatabase(owner),
    owner,
    newId: randomUUID,
    ...taskSyncSession,
  })
  current = { owner, tasks }
  return tasks
}

/** Changes of the signed-in or lapsed account that Focus has not accepted yet. */
export function unsentAccountChanges(owner: string) {
  return accountTasksFor(owner).unsentChanges()
}

/** Keeps the space of the signed-in account open and syncing; a guest or another account closes it. */
export function followAccountTasks(owner: string | null) {
  signedIn = owner === 'guest' ? null : owner
  if (signedIn) accountTasksFor(signedIn)
  else close()
}
