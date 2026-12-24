import type { ReportPlace, ViewModule } from '@steady/task-sync'
import { noReportFilter } from '@steady/task-sync/time-report'
import BarChart3 from 'lucide-react-native/icons/bar-chart-3'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import ListChecks from 'lucide-react-native/icons/list-checks'
import Settings from 'lucide-react-native/icons/settings'
import Timer from 'lucide-react-native/icons/timer'
import { observer } from 'mobx-react-lite'
import { router, usePathname } from 'expo-router'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BackHandler, View } from 'react-native'
import { AccountAction, accountStore } from '@/modules/account'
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
  NewTask,
  SearchButton,
  TaskListView,
  TaskNotice,
  TasksProvider,
  useRestoredTasks,
} from '@/modules/tasks'
import { ProjectSummary, ReportScreen } from '@/modules/report'
import { Action } from '@/shared/ui/action'
import { BottomNav, useBottomNavHeight, type BottomNavItem } from '@/shared/ui/bottom-nav'
import { ScreenContent, ScreenFrame } from '@/shared/ui/screen'
import { SettingsScreen, settingsTitles, type SettingsPage } from '@/modules/settings'
import { Place as ScreenPlace } from '@/shared/ui/places'
import { PageBar, TopBar } from '@/shared/ui/top-bar'
import { WindowHost } from '@/shared/ui/window'

/** The modules the phone has, in the order of the bar (M4 (#136)). */
const modules: readonly BottomNavItem<Place>[] = [
  { key: 'tasks', label: 'Задачи', icon: ListChecks },
  { key: 'calendar', label: 'Календарь', icon: CalendarDays },
  { key: 'focus', label: 'Фокус', icon: Timer },
]

/** «Настройки» are no module: a restart opens the one they were opened from (M12 (#136)). */
type Place = ViewModule | 'settings'

/** The ones «Ещё» of the bar opens (M4 (#136)). */
const morePlaces: readonly BottomNavItem<Place>[] = [
  { key: 'report', label: 'Отчёт', icon: BarChart3 },
  { key: 'settings', label: 'Настройки', icon: Settings },
]

/** The places in the order of the bar. */
const order: readonly Place[] = [...modules, ...morePlaces].map(({ key }) => key)

/** The modules over the bar that switches them. */
function Modules({ bar, problem }: { bar: ReactNode; problem: ReactNode }) {
  const tasks = useRestoredTasks()
  const covered = useBottomNavHeight()
  const pathname = usePathname()
  const [settings, setSettings] = useState<SettingsPage | null>(null)
  const last = tasks?.module ?? null
  const showModule = tasks?.showModule
  /** What of the report another module asked for last. */
  const [requested, setRequested] = useState<Partial<ReportPlace> | null>(null)
  const forgetRequested = useCallback(() => setRequested(null), [])
  function openReport(place: Partial<ReportPlace>) {
    setRequested({ day: null, ...noReportFilter, ...place })
    showModule?.('report')
  }
  const space = tasks?.space ?? null
  /** «←» of the settings and the system back in them: to their first page, then to the module. */
  const leaveSettings = useCallback(
    () => setSettings((page) => (page === null || page === 'main' ? null : 'main')),
    [],
  )
  const here: Place | null = settings === null ? last : 'settings'
  const place = (key: Place) => {
    const side = here === null ? 0 : Math.sign(order.indexOf(key) - order.indexOf(here))
    return { open: key === here, side: side as -1 | 0 | 1 }
  }
  const leaves = (settings !== null || (last !== null && last !== 'tasks')) && pathname === '/'
  // The system back leaves another module for the tasks and only then the app, as Android advises.
  useEffect(() => {
    if (!leaves) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settings !== null) leaveSettings()
      else showModule?.('tasks')
      return true
    })
    return () => back.remove()
  }, [leaves, settings, leaveSettings, showModule])
  return (
    <ScreenFrame
      bar={
        settings === null ? (
          bar
        ) : (
          <PageBar title={settingsTitles[settings]} onBack={leaveSettings} />
        )
      }
      nav={
        <BottomNav
          label="Разделы Steady"
          items={modules}
          more={morePlaces}
          current={here}
          active={pathname === '/'}
          onChange={(next: Place) => {
            setSettings(next === 'settings' ? 'main' : null)
            if (next !== 'settings') showModule?.(next)
          }}
        />
      }
    >
      <View style={{ flex: 1 }}>
        <ScreenPlace {...place('tasks')}>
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
                      openReport({
                        period: 'week',
                        view: 'summary',
                        group: 'tasks',
                        project: space.project!.id,
                      })
                    }
                  />
                )
              }
            />
            {problem}
            <TaskListView />
          </ScreenContent>
        </ScreenPlace>
        <ScreenPlace {...place('calendar')}>
          <CalendarScreen covered={covered}>{problem}</CalendarScreen>
        </ScreenPlace>
        <ScreenPlace {...place('focus')}>
          {tasks && (
            <FocusScreen
              space={tasks.space}
              today={tasks.today}
              covered={covered}
              onTimeline={() => openReport({ period: 'day', view: 'timeline' })}
            >
              {problem}
            </FocusScreen>
          )}
        </ScreenPlace>
        <ScreenPlace {...place('report')}>
          {tasks && (
            <ReportScreen
              space={tasks.space}
              requested={requested}
              onFollowed={forgetRequested}
              today={tasks.today}
              covered={covered}
              onSignIn={() => router.push('/account')}
            >
              {problem}
            </ReportScreen>
          )}
        </ScreenPlace>
        <ScreenPlace {...place('settings')} forgotten>
          {settings !== null && (
            <SettingsScreen
              space={tasks?.space ?? null}
              page={settings}
              covered={covered}
              onPage={setSettings}
              onSaved={() => setSettings((page) => (page === 'profile' ? 'main' : page))}
              onAccount={() => router.push('/account')}
            />
          )}
        </ScreenPlace>
      </View>
      <FocusOver place={overModules} />
    </ScreenFrame>
  )
}

/** The session of the open tasks, which every module shows; «К текущей задаче» leads to its task. */
function FocusOfTasks({ children }: { children: ReactNode }) {
  const tasks = useRestoredTasks()
  const space = tasks?.space ?? null
  return (
    <FocusProvider
      owner={space?.owner ?? null}
      opening={space?.opening ?? 0}
      onOpenModule={() => tasks?.showModule('focus')}
      onOpenTask={(occurrence) =>
        void space
          ?.showOccurrence(occurrence)
          .catch((error: unknown) => console.error('Steady session', error))
      }
    >
      {children}
    </FocusProvider>
  )
}

/** The top bar with the session in the place of the logo while there is one. */
function WorkspaceBar({ needsSignIn }: { needsSignIn: boolean }) {
  const { session } = useFocus()
  return (
    <TopBar
      // The sign-in page would open under the drawer, so a closed session closes it.
      menu={<ListsButton key={String(needsSignIn)} />}
      centre={session && { id: session.id, content: <SessionIndicator session={session} /> }}
      action={
        <>
          <SearchButton key={String(needsSignIn)} />
          <AccountAction onOpen={() => router.push('/account')} />
        </>
      }
    />
  )
}

/** The tasks of the guest or the account in the module the user left them at. */
export const WorkspacePage = observer(function WorkspacePage() {
  const owner = accountStore.workspaceOwner
  const pathname = usePathname()
  const needsSignIn = accountStore.needsSignIn
  const checkFailed = !accountStore.ready && accountStore.checkError !== ''
  useEffect(() => {
    if (needsSignIn && pathname === '/') router.push('/account')
  }, [needsSignIn, pathname])
  return (
    <TasksProvider owner={owner} checking={!checkFailed}>
      <FocusOfTasks>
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
      </FocusOfTasks>
    </TasksProvider>
  )
})
