import { dayIn, writeAccountFile } from '../../../packages/task-sync/tooling/seed-file.ts'
import { readyAccounts } from './smoke/sso-stub.mjs'

await writeAccountFile(readyAccounts[0]!.id, async (tasks) => {
  await tasks.createTask({ title: 'Подготовить первый экран лендинга', day: dayIn() })
})
