import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { ProjectListItem } from '../../index.ts'
import { schemaBeforeProjects } from '../legacy-client.ts'
import type { Devices } from './devices.ts'
import { powerSyncMoment, waitFor, listed, projectsOf, delivered } from './shown.ts'
import { accountA, accountB, day, focusSql } from './stand.ts'

/**
 * A project with its task travels while B gets neither, a client from before projects renames that task and
 * adds its own, a new name joins the archive of another device, two names conflict.
 */
export async function projects(at: Devices) {
  const { link, macA, phoneA, taskB } = at

  // A project and its task from the Mac are on the iPhone with the moment of the creation; B gets
  // neither, and cannot rename the project or take it for a task.
  const studio = await macA.createProject({ name: 'Студия', color: 'studio' })
  const layout = await macA.createTask({ title: 'Собрать макет', day, project: studio.id })
  const settled = (name: string) => (projects: ProjectListItem[]) =>
    projects.some((project) => project.name === name && project.delivery.state === 'confirmed')
  const [onPhone] = await projectsOf(phoneA, settled('Студия'))
  assert.deepEqual([onPhone?.id, onPhone?.color, onPhone?.archived], [studio.id, 'studio', false])
  assert.match(onPhone?.createdAt ?? '', powerSyncMoment)
  await listed(phoneA, { project: studio.id }, (items) =>
    items.some((task) => task.id === layout.id && task.project?.name === 'Студия'),
  )
  await projectsOf(phoneA, ([project]) => project?.open === 1)
  const macB = at.device('mac-b')
  assert.equal((await macB.session.signIn(accountB))?.id, accountB.id)
  const tasksB = macB.open(accountB.id)
  await tasksB.until((list) => list.some((task) => task.id === taskB.id))
  assert.deepEqual(await projectsOf(tasksB, () => true), [])
  const byB = await macB.applyTaskChanges([
    {
      id: randomUUID(),
      table: 'projects',
      op: 'patch',
      row_id: studio.id,
      data: { name: 'Чужое' },
      expected: { name: 1 },
    },
    {
      id: randomUUID(),
      table: 'tasks',
      op: 'patch',
      row_id: taskB.taskId,
      data: { project_id: studio.id },
      expected: { project: 1 },
    },
  ])
  assert.ok(Array.isArray(byB))
  assert.deepEqual(
    byB.map((outcome) => outcome.status),
    ['rejected', 'rejected'],
  )
  await tasksB.close()

  // A client from before projects lists the task as any other, archived or not, renames it without
  // a change of its project, and its own task has none.
  const beforeDevice = at.device('before-projects')
  assert.equal((await beforeDevice.session.signIn(accountA))?.id, accountA.id)
  const before = beforeDevice.openEarlier(schemaBeforeProjects, { deleted_tasks: '1' })
  await waitFor(async () => (await before.list(day)).some((task) => task.id === layout.id))
  await before.rename(layout.taskId, 'Собрать макет лендинга')
  const ofBefore = await before.create(accountA.id, 'С прежней версии', day)
  await waitFor(async () => (await before.unsent()) === 0)
  await listed(macA, 'inbox', (items) =>
    items.some((task) => task.taskId === ofBefore && task.project === null),
  )

  // Renamed on the iPhone and archived on the Mac before either heard of the other: both stay, and
  // the task leaves the shared lists of both devices.
  await link.offline()
  await phoneA.renameProject(studio.id, 'Студия дизайна')
  await macA.archiveProject(studio.id)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) {
    const [joined] = await projectsOf(tasks, settled('Студия дизайна'))
    assert.equal(joined?.archived, true)
    await tasks.until((list) => !list.some((task) => task.id === layout.id))
  }
  await waitFor(async () =>
    (await before.list(day)).some((task) => task.title === 'Собрать макет лендинга'),
  )
  await before.close()
  await macA.restoreProject(studio.id)
  await phoneA.until((list) => list.some((task) => task.id === layout.id))

  // Two names conflict: the iPhone keeps its own, Focus the one of the Mac.
  await link.offline()
  await phoneA.renameProject(studio.id, 'Мастерская')
  await macA.renameProject(studio.id, 'Студия света')
  await delivered(macA)
  await link.online()
  const [disputed] = await projectsOf(phoneA, ([project]) => project?.delivery.state === 'conflict')
  assert.deepEqual(
    [disputed?.name, disputed?.delivery],
    ['Мастерская', { state: 'conflict', group: 'name' }],
  )
  assert.equal(
    focusSql(`SELECT name || ' ' || archived FROM projects WHERE id = '${studio.id}'`),
    'Студия света false',
  )
}
