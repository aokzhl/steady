import { dayIn, writeGuestFile } from '../../../packages/task-sync/tooling/guest-file.ts'

await writeGuestFile(async (tasks) => {
  const landing = await tasks.createTask({
    title: 'Подготовить первый экран лендинга',
    day: dayIn(),
  })
  await tasks.addChild(landing.taskId, { title: 'Черновик лендинга' })
  const bank = await tasks.createTask({ title: 'Позвонить в банк', day: null })
  await tasks.setNote(bank.taskId, 'Ask about the card limit')
})
