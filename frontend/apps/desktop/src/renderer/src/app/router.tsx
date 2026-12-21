import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'

import { TasksPage } from '@/pages/tasks-page'

const rootRoute = createRootRoute()
const todayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: TasksPage,
})

export const router = createRouter({
  routeTree: rootRoute.addChildren([todayRoute]),
  history: createMemoryHistory({ initialEntries: ['/'] }),
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
