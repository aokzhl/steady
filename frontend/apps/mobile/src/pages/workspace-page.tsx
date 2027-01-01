import type { ViewModule } from '@steady/task-sync'
import BarChart3 from 'lucide-react-native/icons/bar-chart-3'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import ListChecks from 'lucide-react-native/icons/list-checks'
import Settings from 'lucide-react-native/icons/settings'
import Timer from 'lucide-react-native/icons/timer'
import { observer } from 'mobx-react-lite'
import { router, usePathname } from 'expo-router'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AccountAction, AccountNotice, accountStore, hasReturned } from '@/modules/account'
import { AssistantChatScreen, assistantItem, useAssistant } from '@/modules/assistant'
import { AssistantDeskProvider, TaskOverChat } from '@/modules/assistant-desk'
import { CalendarScreen } from '@/modules/calendar'
import {
  FocusProvider,
  FocusScreen,
  FocusOver,
  overModules,
  SessionIndicator,
  useFocus,
} from '@/modules/focus'
import {
  ListHeading,
  ListsButton,
  moduleNames,
  NewTask,
  SearchButton,
  TaskListView,
  TaskNotice,
  TasksProvider,
  useRestoredTasks,
  type OpenSpace,
} from '@/modules/tasks'
import { guestImports } from '@/modules/guest-import'
import { ProjectSummary, ReportScreen } from '@/modules/report'
import { Action } from '@/shared/ui/action'
import { BottomNav, useBottomNavHeight, type BottomNavItem } from '@/shared/ui/bottom-nav'
import { ScreenContent, ScreenCorner, ScreenFrame } from '@/shared/ui/screen'
import {
  SettingsProvider,
  SettingsScreen,
  settingsTitles,
  useSettingsPlace,
} from '@/modules/settings'
import { Places } from '@/shared/ui/places'
import { PageBar, TopBar } from '@/shared/ui/top-bar'
import { useScreenBack, WindowHost } from '@/shared/ui/window'

/** The modules the phone has, in the order of the bar (M4 (#136)). */
const modules: readonly BottomNavItem<Place>[] = [
  { key: 'tasks', label: moduleNames.tasks, icon: ListChecks },
  { key: 'calendar', label: moduleNames.calendar, icon: CalendarDays },
  { key: 'focus', label: moduleNames.focus, icon: Timer },
]

/** «Настройки» are no module: a restart opens the one they were opened from (M12 (#136)). */
type Place = ViewModule | 'settings'

/** The ones «Ещё» of the bar opens (M4 (#136)). */
const morePlaces: readonly BottomNavItem<Place>[] = [
  { key: 'report', label: moduleNames.report, icon: BarChart3 },
  { key: 'settings', label: 'Настройки', icon: Settings },
]

/** The places in the order of the bar. */
const order: readonly Place[] = [...modules, ...morePlaces].map(({ key }) => key)

const openAccount = () => router.push('/account')

/** The modules over the bar that switches them. */
const Modules = observer(function Modules({
  bar,
  problem,
}: {
  bar: ReactNode
  problem: ReactNode
}) {
  const tasks = useRestoredTasks()
  const { assistant, show: showAssistant } = useAssistant()
  const hasAssistant = assistant?.isThere ?? false
  const covered = useBottomNavHeight()
  const pathname = usePathname()
  const settings = useSettingsPlace()
  const { page } = settings
  const last = tasks?.module ?? null
  const showModule = tasks?.showModule
  /** Another module has just led to the report. */
  const [isReportRequested, setReportRequested] = useState(false)
  const forgetRequest = useCallback(() => setReportRequested(false), [])
  const space = tasks?.space ?? null
  function openReport(open: (place: OpenSpace['stores']['place']) => void) {
    if (!space) return
    setReportRequested(true)
    open(space.stores.place)
  }
  const here: Place | null = page === null ? last : 'settings'
  const leaves = (page !== null || (last !== null && last !== 'tasks')) && pathname === '/'
  // The system back leaves another module for the tasks and only then the app, as Android advises.
  useScreenBack(leaves, () => {
    if (page !== null) settings.leave()
    else showModule?.('tasks')
  })
  return (
    <ScreenFrame
      bar={page === null ? bar : <PageBar title={settingsTitles[page]} onBack={settings.leave} />}
    >
      <Places
        order={order}
        here={here}
        forgotten="settings"
        onGo={(next) => {
          settings.show(next === 'settings' ? 'main' : null)
          if (next !== 'settings') showModule?.(next)
        }}
        nav={(current, onChange) => (
          <BottomNav
            label="Разделы Steady"
            items={modules}
            action={hasAssistant ? { ...assistantItem, onPress: showAssistant } : null}
            more={morePlaces}
            current={current}
            active={pathname === '/'}
            onChange={onChange}
          />
        )}
        screens={{
          tasks: (
            <ScreenContent covered={covered} floating={<NewTask />} notice={<TaskNotice />}>
              <ListHeading
                projectSummary={
                  space?.project && (
                    <ProjectSummary
                      key={space.project.id}
                      owner={space.owner}
                      opening={space.opening}
                      project={space.project.id}
                      today={tasks!.today}
                      onOpen={() =>
                        openReport((place) => place.openProjectReport(space.project!.id))
                      }
                    />
                  )
                }
              />
              {problem}
              <TaskListView />
            </ScreenContent>
          ),
          calendar: <CalendarScreen covered={covered}>{problem}</CalendarScreen>,
          focus: tasks && (
            <FocusScreen
              covered={covered}
              onTimeline={() => openReport((place) => place.openTimeline())}
            >
              {problem}
            </FocusScreen>
          ),
          report: tasks && (
            <ReportScreen
              space={space}
              isRequested={isReportRequested}
              onFollowed={forgetRequest}
              covered={covered}
              onSignIn={openAccount}
            >
              {problem}
            </ReportScreen>
          ),
          settings: page !== null && (
            <SettingsScreen
              space={space}
              page={page}
              covered={covered}
              onPage={settings.show}
              onSaved={settings.leaveProfile}
              onAccount={openAccount}
            />
          ),
        }}
      />
      <ScreenCorner covered={covered}>
        <AccountNotice waits={pathname !== '/' || guestImports.isAsking} />
      </ScreenCorner>
      <FocusOver place={overModules} />
      <AssistantChatScreen onSignIn={() => void signInAgain()} />
      <TaskOverChat />
    </ScreenFrame>
  )
})

/**
 * The Assistant knows of a closed session before the app does. Once the account is checked the page of a session
 * that is over opens by itself.
 */
async function signInAgain() {
  await accountStore.restore()
  if (!accountStore.needsSignIn) router.push('/account')
}

/** The session of the open tasks, which every module shows; «К текущей задаче» leads to its task. */
const FocusOfTasks = observer(function FocusOfTasks({ children }: { children: ReactNode }) {
  const space = useRestoredTasks()?.space ?? null
  return <FocusProvider space={space}>{children}</FocusProvider>
})

/** The top bar with the session in the place of the logo while there is one. */
const WorkspaceBar = observer(function WorkspaceBar({ needsSignIn }: { needsSignIn: boolean }) {
  const { session } = useFocus()
  return (
    <TopBar
      // The sign-in page would open under the drawer, so a closed session closes it.
      menu={<ListsButton key={String(needsSignIn)} />}
      centre={session && { id: session.id, content: <SessionIndicator session={session} /> }}
      action={
        <>
          <SearchButton key={String(needsSignIn)} />
          <AccountAction onOpen={openAccount} />
        </>
      }
    />
  )
})

/** The tasks of the guest or the account in the module the user left them at. */
export const WorkspacePage = observer(function WorkspacePage() {
  const owner = accountStore.workspaceOwner
  const pathname = usePathname()
  const needsSignIn = accountStore.needsSignIn
  const checkFailed = !accountStore.ready && accountStore.checkError !== ''
  const isCalled = needsSignIn || hasReturned()
  useEffect(() => {
    if (isCalled && pathname === '/') router.push('/account')
  }, [isCalled, pathname])
  return (
    <TasksProvider owner={owner} checking={!checkFailed}>
      <SettingsProvider>
        <FocusOfTasks>
          <AssistantDeskProvider onAccount={openAccount}>
            <WindowHost active={pathname === '/'}>
              <Modules
                bar={<WorkspaceBar needsSignIn={needsSignIn} />}
                problem={
                  checkFailed ? (
                    <Action
                      label="Повторить проверку аккаунта"
                      testID="retry-account-check"
                      onPress={() => void accountStore.restore()}
                    />
                  ) : null
                }
              />
            </WindowHost>
          </AssistantDeskProvider>
        </FocusOfTasks>
      </SettingsProvider>
    </TasksProvider>
  )
})
