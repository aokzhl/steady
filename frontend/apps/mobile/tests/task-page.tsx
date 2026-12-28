import type { Recurrence, TaskLabel, TaskOccurrence, TaskProject } from '@steady/task-sync'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { followWorkspaceTasks } from '@/modules/task-space'
import { WorkspacePage } from '@/pages/workspace-page'
import { CountRenders } from './count-renders'
import { goBack } from './fake-phone'
import { device } from './fake-task-space'

// How the tests of the tasks page start the app and use it. A test file brings the mocks of the
// device itself.

let stopFollowing = () => {}

/** A project of a file, with its name as its id. */
export const aProject = (name: string, more: Partial<TaskProject> = {}): TaskProject => ({
  id: name,
  name,
  color: null,
  archived: false,
  createdAt: null,
  ...more,
})

/** A label of a file, with its name as its id. */
export const aLabel = (name: string): TaskLabel => ({
  id: name,
  name,
  color: null,
  createdAt: null,
})

/**
 * The page of a guest whose file holds `tasks`, `projects` and `labels`, in the order they were
 * created. The `taskId` of the first task is `task-0`, which a subtask of it has as `parentId`.
 */
export async function openLists(
  tasks: (Partial<TaskOccurrence> & {
    title: string
    note?: string
    parentId?: string
    rule?: Recurrence
  })[] = [],
  projects: TaskProject[] = [],
  labels: TaskLabel[] = [],
) {
  device.labels.set(
    'guest',
    labels.map((label, index) => ({ ...label, createdAt: String(index) })),
  )
  device.projects.set(
    'guest',
    projects.map((project, index) => ({ ...project, createdAt: String(index) })),
  )
  device.files.set(
    'guest',
    tasks.map((task, index) => ({
      id: 'occurrence-' + index,
      taskId: 'task-' + index,
      completed: false,
      delivery: { state: 'local' },
      scheduledOn: null,
      plannedTime: null,
      completedAt: null,
      ...task,
    })),
  )
  await startApp()
}

/** The app starts with what the files on the device hold. */
export async function startApp() {
  stopFollowing = followWorkspaceTasks()
  const client = new QueryClient()
  await render(<WorkspacePage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <CountRenders>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </CountRenders>
    ),
  })
  await act(async () => {})
}

/** The app is gone, as when the system unloads it. */
export const stopApp = () => stopFollowing()

export async function restartApp() {
  await screen.unmount()
  stopApp()
  await startApp()
}

export const press = (name: string | RegExp) =>
  act(() => fireEvent.press(screen.getByRole('button', { name })))

/** The system back while the sheet or the drawer with the heading `name` is open. */
export const systemBack = (name: string) =>
  act(() => {
    screen.getByRole('header', { name })
    goBack()
  })

/** ☰ opens the drawer and its item `name` shows that list. */
export async function showList(name: string | RegExp) {
  await press('Списки и проекты')
  // The drawer comes before the list it covers, where a group may have the same name.
  await act(() => fireEvent.press(screen.getAllByRole('button', { name })[0]!))
}

/** The choices of the open menu, by their names, without the settings of the pomodoro in the details behind. */
export const menuChoices = () =>
  screen
    .queryAllByRole('radio')
    .map((choice) => choice.props.accessibilityLabel as string)
    .filter((name) => !['Общие', 'Свои'].includes(name))

/** The day and the project «＋» adds a task to, as the row under its title tells them. */
export function expectPlace(project: string, day: string) {
  expect(screen.getByRole('button', { name: 'Проект: ' + project })).toBeVisible()
  expect(screen.getByRole('button', { name: 'День: ' + day })).toBeVisible()
}

/** What is on screen, also under an open sheet, where no user could reach it. */
export const underSheets = { includeHiddenElements: true }

/** The system back over whatever is open, as a sheet without a header. */
export const pressBack = () => act(() => void goBack())
