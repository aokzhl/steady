import { useEffect, useLayoutEffect, type ReactNode } from 'react'
import { Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import { Activity, BarChart3, CalendarDays, ListChecks, Timer, type LucideIcon } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { AccountMenu, currentAccount, GuestImportDialog } from '@/modules/account'
import { AssistantButton, AssistantPanel, AssistantProvider } from '@/modules/assistant'
import { ResultsWaiting, SessionShelf } from '@/modules/focus'
import { TaskSearch } from '@/modules/search'
import { settings, SettingsDialog } from '@/modules/settings'
import {
  NewTaskButton,
  SidebarToggle,
  TaskSidebar,
  useOpenSpace,
  useRestoredPlace,
  WindowProvider,
} from '@/modules/tasks'
import { listKey } from '@steady/task-sync/task-list'
import { onSettingsAsked, type ViewModule } from '@/shared/api'
import { hasOpenLayer } from '@/shared/lib/shortcut'
import { mayLeave } from '@/shared/lib/unsaved-input'
import { Mark, Swap } from '@/shared/ui/motion'
import { LeaveDialog } from './leave-dialog'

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
    <WindowProvider scope={checking ? null : state.scope} checking={checking}>
      <WindowFrame>
        <header className="titlebar">
          <div className="brand">
            <span className="brand-icon" aria-hidden>
              <Activity />
            </span>
            <span>Steady</span>
          </div>
          <div className="top-actions">
            <SidebarToggle />
            <PlacedAssistantButton />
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
        <PlacedSidebar />
        <ModulePage />
        <PlacedAssistant />
        <PlacedShelf />
        <PlacedImport />
        <PlacedSettings />
      </WindowFrame>
    </WindowProvider>
  )
})

/**
 * The sidebar column goes away while the sidebar is hidden, and leaving the window waits for input that
 * is not saved.
 */
const WindowFrame = observer(function WindowFrame({ children }: { children: ReactNode }) {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  const { state } = currentAccount
  const isAccount = state.kind !== 'checking' && state.kind !== 'guest'
  const panel = space?.panel
  return (
    <div
      className="today-window"
      data-window=""
      data-assistant={
        panel?.isAssistantOpen ? (panel.isAssistantShown ? 'shown' : 'behind') : undefined
      }
      data-sidebar-hidden={place?.sidebarHidden || undefined}
    >
      <AssistantProvider
        account={
          space && isAccount ? { scope: space.opening.scope, place: space.stores.place } : null
        }
      >
        {children}
      </AssistantProvider>
      <LeaveDialog />
    </div>
  )
})

const PlacedSidebar = observer(function PlacedSidebar() {
  return <TaskSidebar space={useOpenSpace()} />
})

/**
 * The search of the tasks, which begins where the user is in them. Another account opens its own:
 * nothing found in the previous one stays.
 */
const PlacedSearch = observer(function PlacedSearch() {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  if (!place || !space) return <TaskSearch key="none" place={null} />
  const { list, filter, today, module } = place
  const { scope } = space.opening
  return (
    <TaskSearch
      key={scope}
      place={{
        ...{ scope, list, filter, today, everywhere: module !== 'tasks' },
        storageEmpty: space.stores.tasks.empty,
        ...{ open: space.openFound, focusList: space.focusList },
      }}
    />
  )
})

const PlacedAssistantButton = observer(function PlacedAssistantButton() {
  return <AssistantButton panel={useOpenSpace()?.panel ?? null} />
})

/** The Assistant of the open account, over every module. */
const PlacedAssistant = observer(function PlacedAssistant() {
  const space = useOpenSpace()
  return (
    <AssistantPanel
      panel={space?.panel ?? null}
      onSignIn={() => currentAccount.askSignIn(true)}
      focusBack={() => space?.focusList()}
    />
  )
})

/** The results of the open space that wait to be sent, in the dialog of its account. */
const PlacedResults = observer(function PlacedResults() {
  const space = useOpenSpace()
  // With the sign-in already in the dialog there is nothing to open.
  const signsIn = currentAccount.state.kind === 'signInRequired'
  return (
    space && (
      <ResultsWaiting
        scope={space.opening.scope}
        opening={space.opening.count}
        onSignIn={signsIn ? null : () => currentAccount.askSignIn(true)}
      />
    )
  )
})

/** The offer to a guest who has signed in. */
const PlacedImport = observer(function PlacedImport() {
  const space = useOpenSpace()
  return <GuestImportDialog onClosed={() => space?.focusList()} />
})

/** «Настройки» of the open space, which ⌘, opens over anything but another dialog or menu. */
const PlacedSettings = observer(function PlacedSettings() {
  const space = useOpenSpace()
  useEffect(
    () =>
      onSettingsAsked(() => {
        if (!hasOpenLayer()) settings.show(true)
      }),
    [],
  )
  return <SettingsDialog stores={space?.stores ?? null} opening={space?.opening.count ?? 0} />
})

/** The session of the open space, under every module. */
const PlacedShelf = observer(function PlacedShelf() {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  if (!place || !space) return null
  return (
    <SessionShelf
      focus={space.stores.focus}
      onOpen={() => place.showModule('focus')}
      onStopped={space.focusList}
    />
  )
})

const ModuleRail = observer(function ModuleRail() {
  const place = useRestoredPlace()
  return (
    <nav aria-label="Разделы Steady" className="rail">
      <Mark className="rail-mark" at="[aria-current]" of={place?.module ?? ''} />
      {modules.map(({ module, label, Icon }) => (
        <button
          key={module}
          type="button"
          className="module-button"
          aria-label={label}
          title={label}
          aria-current={module === place?.module ? 'page' : undefined}
          onClick={() => place?.showModule(module)}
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
  const place = useRestoredPlace()
  const open = place?.module ?? 'tasks'
  const { path } = modules.find(({ module }) => module === open)!
  const shown = useLocation({ select: ({ pathname }) => pathname })
  const navigate = useNavigate()
  useLayoutEffect(() => {
    if (shown !== path) void navigate({ to: path, replace: true })
  }, [shown, path, navigate])
  // The page of before knows nothing of this place.
  return (
    <Swap page of={open === 'tasks' && place ? listKey(place.list) : open}>
      {shown === path ? <Outlet /> : <main className="workspace" />}
    </Swap>
  )
})
