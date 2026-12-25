import { useEffect, useLayoutEffect } from 'react'
import { Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import { Activity, BarChart3, CalendarDays, ListChecks, Timer, type LucideIcon } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { AccountMenu, currentAccount, GuestImportDialog } from '@/modules/account'
import { ResultsWaiting, SessionShelf } from '@/modules/focus'
import { TaskSearch } from '@/modules/search'
import { settings, SettingsDialog } from '@/modules/settings'
import {
  NewTaskButton,
  SidebarToggle,
  TaskSidebar,
  TasksProvider,
  TasksWindow,
  useRestoredTasks,
  useSearchPlace,
} from '@/modules/tasks'
import { listKey } from '@steady/task-sync/task-list'
import { onSettingsAsked, type ViewModule } from '@/shared/api'
import { hasOpenLayer } from '@/shared/lib/shortcut'
import { mayLeave } from '@/shared/lib/unsaved-input'
import { Mark, Swap } from '@/shared/ui/motion'

/** The modules with a page, in the order of the rail. */
const modules: readonly {
  module: ViewModule
  path: '/' | '/calendar' | '/focus' | '/report'
  label: string
  Icon: LucideIcon
}[] = [
  { module: 'tasks', path: '/', label: 'Задачи', Icon: ListChecks },
  { module: 'calendar', path: '/calendar', label: 'Календарь', Icon: CalendarDays },
  { module: 'focus', path: '/focus', label: 'Фокус', Icon: Timer },
  { module: 'report', path: '/report', label: 'Отчёт', Icon: BarChart3 },
]

/**
 * The window of variant A around the page of the open module: the title bar with the sidebar toggle, the
 * account and the search, the module rail and the sidebar with the lists. The tasks of the window are
 * open once for all of the pages.
 */
export const SteadyWindow = observer(function SteadyWindow() {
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
            <AccountMenu
              mayLeave={() => mayLeave('space')}
              waiting={<PlacedResults />}
              onSettings={() => settings.show(true)}
            />
            <PlacedSearch />
            <NewTaskButton />
          </div>
        </header>
        <ModuleRail />
        <TaskSidebar />
        <ModulePage />
        <PlacedShelf />
        <PlacedImport />
        <PlacedSettings />
      </TasksWindow>
    </TasksProvider>
  )
})

/**
 * The search of the tasks, which begins where the user is in them. Another account opens its own:
 * nothing found in the previous one stays.
 */
const PlacedSearch = observer(function PlacedSearch() {
  const place = useSearchPlace()
  return <TaskSearch key={place?.scope ?? 'none'} place={place} />
})

/** The results of the open space that wait to be sent, in the dialog of its account. */
const PlacedResults = observer(function PlacedResults() {
  const space = useRestoredTasks()?.space
  // With the sign-in already in the dialog there is nothing to open.
  const signsIn = currentAccount.state.kind === 'signInRequired'
  return (
    space && (
      <ResultsWaiting
        scope={space.scope}
        opening={space.opening}
        onSignIn={signsIn ? null : () => currentAccount.askSignIn(true)}
      />
    )
  )
})

/** The offer to a guest who has signed in. */
const PlacedImport = observer(function PlacedImport() {
  const space = useRestoredTasks()?.space
  return <GuestImportDialog onClosed={() => space?.focusList()} />
})

/** «Настройки» of the open space, which ⌘, opens over anything but another dialog or menu. */
const PlacedSettings = observer(function PlacedSettings() {
  const space = useRestoredTasks()?.space
  useEffect(
    () =>
      onSettingsAsked(() => {
        if (!hasOpenLayer()) settings.show(true)
      }),
    [],
  )
  return <SettingsDialog space={space ? { scope: space.scope, opening: space.opening } : null} />
})

/** The session of the open space, under every module. */
const PlacedShelf = observer(function PlacedShelf() {
  const tasks = useRestoredTasks()
  const space = tasks?.space
  if (!space) return null
  return (
    <SessionShelf
      focus={space.focus}
      onOpen={() => tasks.showModule('focus')}
      onStopped={space.focusList}
    />
  )
})

const ModuleRail = observer(function ModuleRail() {
  const tasks = useRestoredTasks()
  return (
    <nav aria-label="Разделы Steady" className="rail">
      <Mark className="rail-mark" at="[aria-current]" of={tasks?.module ?? ''} />
      {modules.map(({ module, label, Icon }) => (
        <button
          key={module}
          type="button"
          className="module-button"
          aria-label={label}
          title={label}
          aria-current={module === tasks?.module ? 'page' : undefined}
          onClick={() => tasks?.showModule(module)}
        >
          <Icon aria-hidden />
        </button>
      ))}
    </nav>
  )
})

/**
 * The page of the module the user is in. The space keeps the module with the rest of their place, and the
 * router follows it: also as another account opens at its own.
 */
const ModulePage = observer(function ModulePage() {
  const tasks = useRestoredTasks()
  const open = tasks?.module ?? 'tasks'
  const { path } = modules.find(({ module }) => module === open)!
  const shown = useLocation({ select: ({ pathname }) => pathname })
  const navigate = useNavigate()
  useLayoutEffect(() => {
    if (shown !== path) void navigate({ to: path, replace: true })
  }, [shown, path, navigate])
  // The page of before knows nothing of this place.
  return (
    <Swap page of={open === 'tasks' && tasks ? listKey(tasks.list) : open}>
      {shown === path ? <Outlet /> : <main className="workspace" />}
    </Swap>
  )
})
