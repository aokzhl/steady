import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'

import { CalendarPage } from '@/pages/calendar-page'
import { TasksPage } from '@/pages/tasks-page'
import { SteadyWindow } from './steady-window'

const rootRoute = createRootRoute({ component: SteadyWindow })
const tasksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: TasksPage,
})
const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/calendar',
  component: CalendarPage,
})

export const router = createRouter({
  routeTree: rootRoute.addChildren([tasksRoute, calendarRoute]),
  history: createMemoryHistory({ initialEntries: ['/'] }),
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
