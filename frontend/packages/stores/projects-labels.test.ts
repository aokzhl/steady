import type { LabelListItem, ProjectListItem } from '@steady/task-sync'
import { autorun } from 'mobx'
import { expect, test } from 'vitest'
import { createFakeSpace, label, project, snapshot } from './tooling/fake-space.ts'

/** A space whose lists the test sends itself. */
function openSpace(projects = [project('home', 'Дом'), project('work', 'Работа')]) {
  const fake = createFakeSpace()
  const stop = fake.space.watch()
  let told = snapshot({ projects, labels: [label('urgent', 'срочно')] })
  const send = (more: Partial<typeof told>) => fake.send((told = { ...told, ...more }))
  send({})
  return {
    ...fake,
    stop,
    listProjects: (next: ProjectListItem[]) => send({ projects: next }),
    listLabels: (next: LabelListItem[]) => send({ labels: next }),
  }
}

/** What `read` gives, each time it changes. */
function seen<T>(read: () => T) {
  const all: T[] = []
  autorun(() => void all.push(read()))
  return { take: () => all.splice(0) }
}

test('only what shows a changed project hears of it', () => {
  const { space, listProjects } = openSpace()
  const { projects } = space
  const home = seen(() => projects.find('home')?.name)
  const work = seen(() => projects.find('work')?.name)
  const list = seen(() => projects.all?.map(({ id }) => id))
  for (const each of [home, work, list]) each.take()

  // The same list again, and a field nobody here shows.
  listProjects([project('home', 'Дом'), project('work', 'Работа')])
  listProjects([project('home', 'Дом', { open: 3 }), project('work', 'Работа')])
  expect([home.take(), work.take(), list.take()]).toEqual([[], [], []])

  listProjects([project('home', 'Быт'), project('work', 'Работа')])
  expect([home.take(), work.take(), list.take()]).toEqual([['Быт'], [], []])

  listProjects([project('work', 'Работа')])
  expect([home.take(), work.take(), list.take()]).toEqual([[undefined], [], [['work']]])
})

test('a list that cannot be read leaves the projects as they were', () => {
  const { space, send } = openSpace()
  send(null)
  expect(space.isUnreadable).toBe(true)
  expect(space.projects.all?.map(({ name }) => name)).toEqual(['Дом', 'Работа'])
})

test('nothing is known before the first list, nor followed after the stop', () => {
  const { space, stop, listProjects } = openSpace([])
  expect(space.projects.all).toEqual([])
  stop()
  listProjects([project('home', 'Дом')])
  expect(space.projects.all).toEqual([])
  const { projects } = createFakeSpace().space
  expect([projects.all, projects.active]).toEqual([null, []])
})

test('a colour shows at once and stays until the list has it', async () => {
  const { space, api, listProjects } = openSpace()
  const home = space.projects.find('home')!
  const done = home.setColor('teal')
  expect(home.color).toBe('teal')
  // The list of before the change was on its way.
  listProjects([project('home', 'Дом'), project('work', 'Работа')])
  expect(home.color).toBe('teal')
  expect(await done).toBe(true)
  expect(api.projects.setColor).toHaveBeenCalledWith('home', 'teal')
  listProjects([project('home', 'Дом', { color: 'teal' }), project('work', 'Работа')])
  // From now on another device changes it as before.
  listProjects([project('home', 'Дом', { color: 'rose' }), project('work', 'Работа')])
  expect(home.color).toBe('rose')
})

test('a colour that is not saved goes back and tells it until the next command', async () => {
  const { space, api } = openSpace([project('home', 'Дом', { color: 'rose' })])
  const home = space.projects.find('home')!
  api.projects.setColor.mockRejectedValueOnce(new Error('disk'))
  expect(await home.setColor('teal')).toBe(false)
  expect(home.color).toBe('rose')
  expect(space.projects.problem).toEqual({
    id: 'home',
    text: 'Не удалось изменить цвет проекта. Повторите попытку.',
    refused: false,
  })
  await home.setColor('amber')
  expect(space.projects.problem).toBeNull()
})

test('a failed colour leaves the one chosen after it', async () => {
  const { space, api } = openSpace()
  const home = space.projects.find('home')!
  let fail = () => {}
  api.projects.setColor.mockImplementationOnce(
    () => new Promise<void>((_, reject) => (fail = () => reject(new Error('disk')))),
  )
  const first = home.setColor('teal')
  const second = home.setColor('amber')
  fail()
  expect([await first, await second]).toEqual([false, true])
  expect(home.color).toBe('amber')
  // The command after it went well.
  expect(space.projects.problem).toBeNull()
})

test('the archive waits for the list, and a session tells what to finish first', async () => {
  const { space, api, listProjects } = openSpace()
  const { projects } = space
  const home = projects.find('home')!
  // As Electron passes on an error of main.
  api.projects.archive.mockRejectedValueOnce(
    new Error(
      "Error invoking remote method 'projects:archive': Error: В проекте идёт сессия. Сначала закончите её.",
    ),
  )
  expect(await home.archive()).toBe(false)
  expect(projects.problem?.text).toBe('В проекте идёт сессия. Сначала закончите её.')
  api.projects.archive.mockRejectedValueOnce(new Error('database is locked'))
  await home.archive()
  expect(projects.problem?.text).toBe('Не удалось отправить проект в архив. Повторите попытку.')

  expect(await home.archive()).toBe(true)
  expect(home.archived).toBe(false)
  listProjects([project('home', 'Дом', { archived: true }), project('work', 'Работа')])
  expect(projects.archived).toEqual([home])
  expect(projects.offered.map(({ id }) => id)).toEqual(['work'])
})

test('a project is plain data for whoever serialises it', () => {
  const { space } = openSpace([project('home', 'Дом')])
  expect(JSON.parse(JSON.stringify(space.projects.all))).toEqual([project('home', 'Дом')])
})

test('a renamed project closes its field once the list has the new name', async () => {
  const { space, api, listProjects } = openSpace()
  const { names } = space.projects
  await names.start({ id: 'home', name: 'Дом', revision: 1 }, 'sidebar')
  names.change('Быт')
  expect(await names.save(true)).toBe(true)
  expect(api.projects.rename).toHaveBeenCalledWith('home', 'Быт', 1)
  expect(names.state()?.name).toBe('Быт')
  listProjects([project('home', 'Быт'), project('work', 'Работа')])
  expect(names.state()).toBeNull()
})

test('a label is renamed under a name no other one has', async () => {
  const { space, listLabels } = openSpace()
  const refused = { state: 'rejected', reason: 'refused' } as const
  listLabels([
    label('urgent', 'срочно'),
    label('home', 'дом'),
    label('lost', 'потеряно', { delivery: refused }),
  ])
  const { names, offered } = space.labels
  expect(offered.map(({ id }) => id)).toEqual(['urgent', 'home'])
  await names.start({ id: 'home', name: 'дом', revision: 1 }, 'sidebar')
  names.change('Срочно')
  expect(await names.save(true)).toBe(false)
  expect(names.state()?.problem).toBe('Метка «срочно» уже есть.')
  // The server refused that one: it takes its name from nobody.
  names.change('потеряно')
  expect(await names.save(true)).toBe(true)
})

test('a new name gives its label once', async () => {
  const { space } = openSpace()
  await space.labels.names.start(null, 'sidebar')
  space.labels.names.change('срочно')
  await space.labels.names.save(true)
  expect([space.labels.takeNamed(), space.labels.takeNamed()]).toEqual(['urgent', null])
})

test('a deleted label is given back, and one that stays tells why', async () => {
  const { space, api } = openSpace()
  const urgent = space.labels.find('urgent')!
  const undo = await urgent.remove()
  await undo?.()
  expect(api.labels.undoRemove).toHaveBeenCalledWith({ label: 'urgent', tasks: ['task'] })
  api.labels.remove.mockRejectedValueOnce(new Error('disk'))
  expect(await urgent.remove()).toBeNull()
  expect(space.labels.problem?.text).toBe('Не удалось удалить метку. Повторите попытку.')
})

test('a name that is typed is held as the one of a project or of a label', async () => {
  const held: string[] = []
  const { space } = createFakeSpace({
    hold(_save, of) {
      held.push(of)
      return () => {}
    },
  })
  await space.projects.names.start(null, 'drawer')
  space.projects.names.change('Дом')
  await space.labels.names.start(null, 'drawer')
  space.labels.names.change('срочно')
  expect(held).toEqual(['project', 'label'])
})
