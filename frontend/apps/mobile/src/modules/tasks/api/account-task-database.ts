import { PowerSyncDatabase } from '@powersync/react-native'
import { taskSchema } from '@steady/task-sync'
import { z } from 'zod'

const accountId = z.uuid()

/** The account's own SQLite file under the app's Library directory, with its upload queue. */
export function openAccountTaskDatabase(owner: string) {
  if (!accountId.safeParse(owner).success)
    throw new Error('Задачи аккаунта открываются только по его UUID.')
  return new PowerSyncDatabase({
    schema: taskSchema,
    database: { dbFilename: 'tasks.sqlite', dbLocation: 'accounts/' + owner },
  })
}
