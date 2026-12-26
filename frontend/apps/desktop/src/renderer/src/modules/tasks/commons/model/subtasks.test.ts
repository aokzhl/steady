import { expect, test, vi } from 'vitest'

vi.mock('@/shared/api', () => ({ addChild: vi.fn(), setUnsavedInput: vi.fn() }))

import { createSubtasks } from './subtasks'

test('a command on a task takes the subtasks added since it was read', async () => {
  let created = 0
  const subtasks = createSubtasks(
    async (task, title) => ({
      id: 'occurrence',
      taskId: `${task}-${(created += 1)}`,
      title,
      completed: false,
      delivery: { state: 'local' },
    }),
    () => () => {},
  )
  const child = {
    id: 'o',
    taskId: 'first',
    title: 'Шаг',
    completed: false,
    delivery: { state: 'local' } as const,
  }
  expect(subtasks.familyOf({ taskId: 'a', children: [child] })).toEqual(['a', 'first'])
  subtasks.typed.change('a', 'Шаг 2')
  await subtasks.typed.add('a')
  expect(subtasks.familyOf({ taskId: 'a', children: [child] })).toEqual(['a', 'first', 'a-1'])
  expect(subtasks.familyOf({ taskId: 'b' })).toEqual(['b'])
})
