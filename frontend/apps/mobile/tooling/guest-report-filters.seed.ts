import { writeGuestFile } from '../../../packages/task-sync/tooling/guest-file.ts'

await writeGuestFile(async (tasks) => {
  const studio = await tasks.createProject({ name: 'Студия' })
  const design = await tasks.createLabel({ name: 'дизайн' })
  const layout = await tasks.createTask({
    title: 'Собрать макет',
    day: null,
    project: studio.id,
    labels: [design.id],
  })
  await tasks.addChild(layout.taskId, { title: 'Черновик' })
  await tasks.saveViewState({ list: { project: studio.id } })
})
