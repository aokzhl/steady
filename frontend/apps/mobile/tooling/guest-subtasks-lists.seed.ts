import { dayIn, writeGuestFile } from '../../../packages/task-sync/tooling/guest-file.ts'

await writeGuestFile(async (tasks) => {
  const important = await tasks.createLabel({ name: 'важное' })
  // As guest-subtasks leaves it: done, with two open subtasks.
  const landing = await tasks.createTask({
    title: 'Подготовить первый экран лендинга',
    day: dayIn(),
  })
  const references = await tasks.addChild(landing.taskId, { title: 'Подобрать референсы' })
  const draft = await tasks.addChild(landing.taskId, { title: 'Собрать черновик' })
  await tasks.addChild(landing.taskId, { title: 'Отправить на ревью' })
  await tasks.setTaskLabel(draft.taskId, important.id, true)
  await tasks.setNote(draft.taskId, 'Две версии лендинга: светлая и тёмная.')
  await tasks.setCompleted(references.id, true)
  await tasks.setCompleted(landing.id, true)
  const prototype = await tasks.createTask({ title: 'Отправить прототип команде', day: dayIn() })
  await tasks.addChild(prototype.taskId, { title: 'Собрать ссылки на макеты' })
  await tasks.saveViewState({ expanded: [landing.taskId, prototype.taskId] })
})
