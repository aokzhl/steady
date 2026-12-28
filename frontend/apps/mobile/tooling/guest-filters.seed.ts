import { writeGuestFile } from '../../../packages/task-sync/tooling/guest-file.ts'

await writeGuestFile(async (tasks) => {
  const studio = await tasks.createProject({ name: 'Студия' })
  const design = await tasks.createLabel({ name: 'дизайн' })
  const important = await tasks.createLabel({ name: 'важное' })
  await tasks.createTask({
    title: 'Собрать выводы',
    day: null,
    project: studio.id,
    labels: [design.id, important.id],
  })
  await tasks.createTask({ title: 'Обновить библиотеку', day: null, labels: [design.id] })
  await tasks.saveViewState({ list: { label: design.id } })
})
