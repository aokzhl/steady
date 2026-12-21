import { observer } from 'mobx-react-lite'
import { Activity, CircleDot, ListChecks } from 'lucide-react'
import { AccountMenu, currentAccount } from '@/modules/account'
import { TodayCount, TodayTasks, TodayTasksProvider } from '@/modules/tasks'

/**
 * The window of variant A with what works today: the title bar with the account, the module
 * rail with «Задачи», the sidebar with «Сегодня» and the list with its details.
 */
export const TodayPage = observer(function TodayPage() {
  const { state } = currentAccount
  const scope = state.kind === 'checking' ? null : state.scope
  return (
    <div className="today-window">
      <header className="titlebar">
        <div className="brand">
          <span className="brand-icon" aria-hidden>
            <Activity />
          </span>
          <span>Steady</span>
        </div>
        <div className="top-actions">
          <AccountMenu />
        </div>
      </header>
      <TodayTasksProvider scope={scope} accountTasks={currentAccount.hasAccountTasks}>
        <nav aria-label="Разделы Steady" className="rail">
          <span className="module-current" aria-current="page" title="Задачи">
            <ListChecks aria-hidden />
            <span className="sr-only">Задачи</span>
          </span>
        </nav>
        <aside aria-label="Списки" className="sidebar">
          <div className="side-link" aria-current="page">
            <CircleDot aria-hidden />
            <span>Сегодня</span>
            <TodayCount />
          </div>
        </aside>
        <TodayTasks />
      </TodayTasksProvider>
    </div>
  )
})
