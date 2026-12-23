import { expect, test } from 'vitest'

import type { ProjectListItem, TaskDetails, TaskSpace } from '@steady/task-sync'
import { chosenProjectProblem, projectDeliveryNote, takesTasks } from '@steady/task-sync/project'
import { hasQuickAdd } from '@steady/task-sync/task-list'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'

const day = '2026-12-23'

function projectsWhen(tasks: TaskSpace, expected: (projects: ProjectListItem[]) => boolean) {
  return new Promise<ProjectListItem[]>((resolve, reject) => {
    const stop = tasks.watchProjects(
      {},
      (projects) => {
        if (!expected(projects)) return
        stop()
        resolve(projects)
      },
      reject,
    )
  })
}
const state = (expected: ProjectListItem['delivery']['state']) => (projects: ProjectListItem[]) =>
  projects[0]?.delivery.state === expected

function detailsWhen(
  tasks: TaskSpace,
  occurrence: string,
  expected: (details: TaskDetails) => boolean,
) {
  return new Promise<TaskDetails>((resolve, reject) => {
    const stop = tasks.watchTask(
      occurrence,
      (details) => {
        if (!details || !expected(details)) return
        stop()
        resolve(details)
      },
      reject,
    )
  })
}

test('a project and its task reach the other device of the account', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия', color: 'studio' })
  const task = await mac.createTask({ title: 'Макет', day, project: project.id })
  await projectsWhen(mac, state('pending'))
  await sync(mac, focus)
  await sync(phone, focus)
  await projectsWhen(mac, state('confirmed'))
  expect(focus.received.map(({ table, op }) => [table, op])).toEqual([
    ['projects', 'put'],
    ['tasks', 'put'],
    ['task_occurrences', 'put'],
  ])
  expect(focus.received[0]).toMatchObject({
    row_id: project.id,
    data: { name: 'Студия', color: 'studio', archived: false, created_at: project.createdAt },
  })
  expect(await projectsWhen(phone, state('confirmed'))).toMatchObject([{ ...project, open: 1 }])
  expect((await detailsWhen(phone, task.id, () => true)).project).toEqual(project)
})

test('a rename on one device and the archive on another, both offline, join', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  await sync(phone, focus)
  focus.online = false
  // Renamed twice, the second change follows the first in the queue.
  await mac.renameProject(project.id, 'Студия дизайна')
  await mac.renameProject(project.id, 'Студия света')
  await phone.archiveProject(project.id)
  focus.online = true
  await sync(mac, focus)
  await sync(phone, focus)
  await sync(mac, focus)
  for (const tasks of [mac, phone])
    expect(await projectsWhen(tasks, state('confirmed'))).toMatchObject([
      { id: project.id, name: 'Студия света', archived: true },
    ])
})

test('two names conflict: the local one stays here and is not sent, the archive still is', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  const task = await mac.createTask({ title: 'Макет', day, project: project.id })
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.renameProject(project.id, 'Студия дизайна')
  await sync(mac, focus)
  await phone.renameProject(project.id, 'Мастерская')
  await sync(phone, focus)
  const [shown] = await projectsWhen(phone, state('conflict'))
  expect(shown).toMatchObject({
    name: 'Мастерская',
    delivery: { state: 'conflict', group: 'name' },
  })
  expect(projectDeliveryNote(shown!.delivery)).toBe('Конфликт: на сервере другое название')
  // Its tasks show the same local name.
  expect((await detailsWhen(phone, task.id, () => true)).project?.name).toBe('Мастерская')
  expect(await projectsWhen(mac, () => true)).toMatchObject([{ name: 'Студия дизайна' }])
  // A later name joins the local side; another group is sent as usual.
  await phone.renameProject(project.id, 'Мастерская света')
  await phone.archiveProject(project.id)
  await sync(phone, focus)
  await sync(mac, focus)
  expect(await projectsWhen(phone, state('conflict'))).toMatchObject([
    { name: 'Мастерская света', archived: true },
  ])
  expect(await projectsWhen(mac, state('confirmed'))).toMatchObject([
    { name: 'Студия дизайна', archived: true },
  ])
  // Once the other device takes the same name, nothing is left to choose.
  await mac.renameProject(project.id, 'Мастерская света')
  await sync(mac, focus)
  await sync(phone, focus)
  await projectsWhen(phone, state('confirmed'))
})

test('a name typed while another device renamed the project conflicts instead of replacing it', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  await sync(phone, focus)
  const [seen] = await projectsWhen(phone, state('confirmed'))
  await mac.renameProject(project.id, 'Студия дизайна')
  await sync(mac, focus)
  await sync(phone, focus)
  await phone.renameProject(project.id, 'Мастерская', seen!.revisions.name)
  await sync(phone, focus)
  expect(await projectsWhen(phone, state('conflict'))).toMatchObject([{ name: 'Мастерская' }])
})

test('the project of a task conflicts apart from its other fields', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const studio = await mac.createProject({ name: 'Студия' })
  const home = await mac.createProject({ name: 'Личное' })
  const task = await mac.createTask({ title: 'Макет', day })
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.setTaskProject(task.taskId, studio.id)
  await mac.renameTask(task.taskId, 'Макет лендинга')
  await sync(mac, focus)
  await phone.setTaskProject(task.taskId, home.id)
  await phone.setPriority(task.taskId, 'high')
  await sync(phone, focus)
  const shown = await detailsWhen(phone, task.id, ({ delivery }) => delivery.state === 'conflict')
  expect(shown).toMatchObject({
    title: 'Макет лендинга',
    priority: 'high',
    project: { id: home.id },
    delivery: { state: 'conflict', group: 'project' },
    deliveries: { project: { state: 'conflict', group: 'project' }, priority: {} },
  })
})

test('a project whose creation Focus refused stays with its name and its reason', async () => {
  const focus = fakeFocus()
  focus.respond = () => 'invalid'
  const mac = device('mac', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  const [shown] = await projectsWhen(mac, state('rejected'))
  expect(shown).toMatchObject({ id: project.id, name: 'Студия', open: 0 })
  expect(projectDeliveryNote(shown!.delivery)).toBe('Не отправлено: сервер не принял данные')
  await expect(mac.renameProject(project.id, 'Другое')).rejects.toThrow('этого проекта')
})

test('a project whose creation Focus refused takes no tasks, which would stay here with it', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const task = await mac.createTask({ title: 'Макет', day })
  await sync(mac, focus)
  focus.respond = () => 'invalid'
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  const [shown] = await projectsWhen(mac, state('rejected'))
  const problem = 'Сервер не принял этот проект. Выберите другой.'
  expect(takesTasks(shown!)).toBe(false)
  expect(hasQuickAdd({ project: project.id }, shown)).toBe(false)
  expect(chosenProjectProblem(project.id, [shown!])).toBe(problem)
  await expect(mac.createTask({ title: 'Анкета', day, project: project.id })).rejects.toThrow(
    problem,
  )
  await expect(mac.setTaskProject(task.taskId, project.id)).rejects.toThrow(problem)
  expect(await mac.unsentChanges()).toBe(0)
})

test('a refused change of a project leaves it open to tasks', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  focus.respond = () => 'invalid'
  await mac.renameProject(project.id, 'Студия дизайна')
  await sync(mac, focus)
  const [shown] = await projectsWhen(mac, state('rejected'))
  expect(shown!.delivery).toMatchObject({ group: 'name' })
  expect(takesTasks(shown!)).toBe(true)
  focus.respond = null
  await mac.createTask({ title: 'Макет', day, project: project.id })
})

test('two colours conflict, and so do an archive and a restoration', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.setProjectColor(project.id, 'violet')
  await sync(mac, focus)
  await phone.setProjectColor(project.id, 'teal')
  await sync(phone, focus)
  const [coloured] = await projectsWhen(phone, state('conflict'))
  expect(coloured).toMatchObject({
    color: 'teal',
    delivery: { state: 'conflict', group: 'color' },
  })
  expect(projectDeliveryNote(coloured!.delivery)).toBe('Конфликт: на сервере другой цвет')
  await mac.setProjectColor(project.id, 'teal')
  await sync(mac, focus)
  await sync(phone, focus)
  await projectsWhen(phone, state('confirmed'))

  // The phone sends the archive to the project the Mac has archived and restored meanwhile.
  await mac.archiveProject(project.id)
  await sync(mac, focus)
  await mac.restoreProject(project.id)
  await sync(mac, focus)
  await phone.archiveProject(project.id)
  await sync(phone, focus)
  const [archived] = await projectsWhen(phone, state('conflict'))
  expect(archived).toMatchObject({
    archived: true,
    delivery: { state: 'conflict', group: 'archived', archived: false },
  })
  expect(projectDeliveryNote(archived!.delivery)).toBe('Конфликт: на сервере проект не в архиве')
  expect(await projectsWhen(mac, state('confirmed'))).toMatchObject([{ archived: false }])
})
