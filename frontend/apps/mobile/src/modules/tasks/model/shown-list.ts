import type { TaskList } from '@steady/task-sync'

/**
 * The lists the phone shows. The package may already know more: «Все задачи» and «Выполненные»
 * join here with #199.
 */
export type ShownList = Extract<TaskList, 'today' | 'tomorrow' | 'next7' | 'inbox'>
