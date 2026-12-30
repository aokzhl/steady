import { writeGuestFile } from '../../../packages/task-sync/tooling/seed-file.ts'

await writeGuestFile(async (tasks) => {
  await tasks.createProject({ name: 'Студия' })
  await tasks.createProject({ name: 'Обучение' })
})
