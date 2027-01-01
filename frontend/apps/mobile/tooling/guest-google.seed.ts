import { dayIn, writeGuestFile } from '../../../packages/task-sync/tooling/seed-file.ts'

await writeGuestFile(async (tasks) => {
  await tasks.createTask({ title: 'Гостевое письмо', day: dayIn() })
})
