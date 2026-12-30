import { dayIn, writeAccountFile } from '../../../packages/task-sync/tooling/seed-file.ts'
import { readyAccounts } from './smoke/sso-stub.mjs'

await writeAccountFile(readyAccounts[0]!.id, async (tasks, clock) => {
  const project = async (name: string, color: 'studio' | 'learning') =>
    (await tasks.createProject({ name, color })).id
  const [studio, courses] = [await project('Студия', 'studio'), await project('Учёба', 'learning')]
  const day = dayIn()
  const layout = await tasks.createTask({
    title: 'Подготовить первый экран лендинга',
    ...{ day, project: studio },
  })
  const ideas = await tasks.createTask({
    title: 'Записать идеи для следующей недели',
    ...{ day, project: studio },
  })
  const note = 'Купить стикеры\nПроверить полис ОСАГО: заканчивается 12 декабря.'
  await tasks.setNote(ideas.taskId, note)
  const answers = await tasks.createTask({
    title: 'Разобрать ответы анкеты',
    ...{ day: dayIn(-4), project: studio },
  })
  const lecture = { title: 'Посмотреть лекцию', day: dayIn(-3), project: courses }
  await tasks.createTask(lecture)
  const letter = await tasks.createTask({
    title: 'Отправить прототип команде',
    ...{ day: dayIn(-2), project: studio },
  })
  // What «Отчёт» has of today.
  let moment = new Date().setHours(0, 1, 0, 0)
  for (const [{ id: occurrence }, minutes] of [
    [layout, 75],
    [letter, 50],
    [answers, 15],
  ] as const) {
    clock.goTo(new Date(moment))
    await tasks.startSession({ tool: 'stopwatch', occurrence })
    const session = await new Promise<string>((resolve, reject) => {
      const stop = tasks.watchSession((shown) => {
        if (!shown) return
        resolve(shown.id)
        queueMicrotask(() => stop())
      }, reject)
    })
    clock.goTo(new Date((moment += minutes * 60_000)))
    await tasks.stopSession(session)
  }
})
