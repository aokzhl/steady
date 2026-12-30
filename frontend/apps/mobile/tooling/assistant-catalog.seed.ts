import { dayIn, writeAccountFile } from '../../../packages/task-sync/tooling/seed-file.ts'
import { readyAccounts } from './smoke/sso-stub.mjs'

await writeAccountFile(readyAccounts[0]!.id, async (tasks) => {
  const { id: project } = await tasks.createProject({ name: 'Студия', color: 'studio' })
  await tasks.createProject({ name: 'Обучение', color: 'learning' })
  const { id: important } = await tasks.createLabel({ name: 'важное' })
  const { id: reading } = await tasks.createLabel({ name: 'чтение' })
  await tasks.createTask({
    ...{ title: 'Собрать макет', day: dayIn(), project },
    labels: [important, reading],
  })
  await tasks.createTask({ title: 'Дочитать главу', day: dayIn(), project, labels: [reading] })
})
