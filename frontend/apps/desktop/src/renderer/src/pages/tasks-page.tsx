import { observer } from 'mobx-react-lite'
import { Activity, ListChecks } from 'lucide-react'
import { AccountMenu, currentAccount } from '@/modules/account'
import {
  SidebarToggle,
  TaskSidebar,
  TasksProvider,
  TasksWindow,
  TaskWorkspace,
} from '@/modules/tasks'
import { mayLeave } from '@/shared/lib/unsaved-input'

/**
 * The window of variant A with what works today: the title bar with the sidebar toggle and the
 * account, the module rail with «Задачи», the sidebar with the lists and the current list with
 * its details.
 */
export const TasksPage = observer(function TasksPage() {
  const { state } = currentAccount
  const checking = state.kind === 'checking'
  return (
    <TasksProvider scope={checking ? null : state.scope} checking={checking}>
      <TasksWindow>
        <header className="titlebar">
          <div className="brand">
            <span className="brand-icon" aria-hidden>
              <Activity />
            </span>
            <span>Steady</span>
          </div>
          <div className="top-actions">
            <SidebarToggle />
            <AccountMenu mayLeave={() => mayLeave('space')} />
          </div>
        </header>
        <nav aria-label="Разделы Steady" className="rail">
          <span className="module-current" aria-current="page" title="Задачи">
            <ListChecks aria-hidden />
            <span className="sr-only">Задачи</span>
          </span>
        </nav>
        <TaskSidebar />
        <TaskWorkspace />
      </TasksWindow>
    </TasksProvider>
  )
})
