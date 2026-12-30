import { dayIn, writeAccountFile } from '../../../packages/task-sync/tooling/seed-file.ts'
import { readyAccounts } from './smoke/sso-stub.mjs'

await writeAccountFile(readyAccounts[0]!.id, async (tasks) => {
  const { id: project } = await tasks.createProject({ name: 'Личное', color: 'personal' })
  const walk = await tasks.createTask({ title: 'Прогулка перед работой', day: dayIn(), project })
  await tasks.setTaskSchedule(walk.id, {
    ...{ day: dayIn(), plannedTime: null, repeat: { kind: 'daily' } },
  })
  await tasks.createTask({ title: 'Составить список покупок', day: dayIn(), project })
})
