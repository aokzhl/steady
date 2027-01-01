import { readFileSync } from 'node:fs'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  powerMonitor,
  shell,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'
import { createAssistant, references } from '@steady/assistant-client'
import { productionOrigins } from '@steady/native-session'

import { createAppLinks } from './app-links'
import { outliveOutput } from './closed-output'
import {
  createDesktopSession,
  createGoogleSignIn,
  handleGoogleChannels,
  returnAddress,
} from './modules/account'
import { handleAssistantChannels } from './modules/assistant'
import { closeBeforeQuit, pauseWhenAway } from './modules/focus'
import { applicationMenu, createThemeSetting } from './modules/settings'
import {
  createSessionSurfaces,
  createWindowLife,
  handlePanelChannels,
} from './modules/session-surfaces'
import { createTrustedSenders } from './trusted-senders'
import { createTaskSpaces, removeDemoTask } from './modules/tasks'
import { labelMatches, mainPeriods, morePeriods } from '@steady/task-sync/list-filter'
import { isTaskList } from '@steady/task-sync/task-list'
import { isPlan } from '@steady/task-sync/pomodoro'
import { projectColors } from '@steady/task-sync/project'
import {
  inboxProject,
  reportGroups,
  reportPeriods,
  reportViews,
} from '@steady/task-sync/time-report'
import { noteLink } from '@steady/task-sync/task-note'
import { isAdjustment, sessionActionLabels } from '@steady/task-sync/time-session'
import { taskPriorities } from '@steady/task-sync/task-priority'
import type {
  BasedOn,
  CalendarGroup,
  CalendarView,
  DeletedLabel,
  ListFilter,
  DraftChild,
  TaskDraft,
  TaskSearch,
  MovedOccurrence,
  PomodoroPlan,
  ReportPlace,
  ReportRequest,
  SpaceRequest,
  SessionAction,
  SessionTool,
  TaskSchedule,
  ViewModule,
  ViewState,
} from '@steady/task-sync'
import { z } from 'zod'
import {
  accountContextChannel,
  signInChannel,
  registerChannel,
  resendConfirmationCodeChannel,
  confirmEmailChannel,
  requestPasswordResetChannel,
  resetPasswordChannel,
  signOutChannel,
  flushRevocationsChannel,
  newPasswordProblem,
  watchSpaceChannel,
  searchTasksChannel,
  watchSearchedChannel,
  watchFirstLoadChannel,
  systemResumedChannel,
  watchSessionChannel,
  startSessionChannel,
  changeSessionChannel,
  adjustSessionChannel,
  saveSessionChannel,
  savePomodoroPlanChannel,
  setPomodoroPlanChannel,
  watchPomodoroSettingsChannel,
  resetCycleChannel,
  watchTimeResultsChannel,
  watchReportChannel,
  watchResultsQueueChannel,
  sendNowChannel,
  unwatchTasksChannel,
  tasksChangedChannel,
  createTaskChannel,
  setTaskCompletedChannel,
  setTaskSkippedChannel,
  addChildChannel,
  undoTaskCreationChannel,
  discardRefusedTaskChannel,
  deleteTaskChannel,
  restoreTaskChannel,
  setTaskScheduleChannel,
  moveTaskChannel,
  undoTaskMoveChannel,
  watchReferredChannel,
  watchTaskChannel,
  renameTaskChannel,
  setTaskPriorityChannel,
  setTaskNoteChannel,
  setTaskProjectChannel,
  createProjectChannel,
  renameProjectChannel,
  setProjectColorChannel,
  archiveProjectChannel,
  restoreProjectChannel,
  setTaskLabelChannel,
  createLabelChannel,
  renameLabelChannel,
  deleteLabelChannel,
  undoDeleteLabelChannel,
  readDraftChannel,
  saveDraftChannel,
  deleteDraftChannel,
  createTaskFromDraftChannel,
  unsavedInputChannel,
  leaveRequestedChannel,
  answerLeaveChannel,
  leaveAskedChannel,
  openLinkChannel,
  reopenTasksChannel,
  readViewStateChannel,
  saveViewStateChannel,
  unsentTaskChangesChannel,
  readThemeChannel,
  chooseThemeChannel,
  settingsAskedChannel,
  takeSettingsAskChannel,
  watchProfileChannel,
  setProfileNameChannel,
  themes,
  guestImportChannel,
  leaveGuestChannel,
  importGuestChannel,
  googleChannels,
  type GoogleReturn,
} from '../ipc'

// A packaged app goes to production, a development run to the services on this machine. The checks name
// the addresses of their stand.
const known = app.isPackaged
  ? productionOrigins
  : {
      sso: 'http://127.0.0.1:8001',
      focus: 'http://127.0.0.1:8002',
      sync: 'http://127.0.0.1:8003',
      assistant: 'http://127.0.0.1:8004',
    }
const origins = {
  sso: process.env.STEADY_SSO_ORIGIN ?? known.sso,
  focus: process.env.STEADY_FOCUS_ORIGIN ?? known.focus,
}
// An empty one leaves the app without the Assistant.
const assistantOrigin = (process.env.STEADY_ASSISTANT_ORIGIN ?? known.assistant) || null
const syncOrigin = process.env.STEADY_SYNC_ORIGIN ?? known.sync
// Stand checks run the packaged app while the developer works in other apps: it must not take
// the focus, switch screens or show up in the Dock.
const background = process.env.STEADY_BACKGROUND === '1'
if (background && process.platform === 'darwin') app.setActivationPolicy('accessory')
// A check that was killed leaves its app behind, and nobody would ever close it.
outliveOutput([process.stdout, process.stderr], () => {
  if (background) app.exit()
})
// A window behind other apps' windows keeps rendering at full speed for the checks.
if (background) app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// The interface is Russian only: native controls such as the time field follow it, in 24 hours.
app.commandLine.appendSwitch('lang', 'ru')
// A development run is the unsigned Electron binary, which the macOS Keychain does not recognise
// from launch to launch and asks the password for every time. Like the checks, it encrypts the
// session with Electron's test Keychain instead; the packaged app keeps the system Keychain.
if (!app.isPackaged) app.commandLine.appendSwitch('use-mock-keychain')

const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const rendererUrl = devUrl
  ? new URL(devUrl).href
  : pathToFileURL(join(__dirname, '../renderer/index.html')).href
const panelUrl = devUrl
  ? new URL('panel.html', devUrl).href
  : pathToFileURL(join(__dirname, '../renderer/panel.html')).href
const rendererOrigin = devUrl ? new URL(devUrl).origin : 'file://'

let mainWindow: BrowserWindow | null = null
/** Ends the watches of a page that is gone: the window closed or loaded another one. */
let endPageWatches = () => {}
/** Whether the page holds input that is not saved, such as a draft after a failed write. */
let unsavedInput = false
const life = createWindowLife({
  window: () => mainWindow,
  start: startWindow,
  askPage: () => mainWindow?.webContents.send(leaveRequestedChannel),
  pageAnswers: async () => mainWindow?.webContents.executeJavaScript('0'),
  askUser: askWithoutPage,
  isUnsaved: () => unsavedInput && mainWindow !== null,
  quit: () => app.quit(),
  background,
})

/** Asks what the page cannot, for it hangs: whether to quit without what was typed. */
async function askWithoutPage(signal: AbortSignal) {
  if (!mainWindow) return true
  if (background) {
    console.error('Steady asks in place of its page')
    // On a Mac it would stand over the apps the developer works in.
    if (process.platform === 'darwin')
      return new Promise<boolean>((resolve) =>
        signal.addEventListener('abort', () => resolve(false)),
      )
  }
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    message: 'Ввод не сохранён. Закрыть Steady?',
    detail: 'Окно не отвечает, поэтому последние изменения сохранить не удалось.',
    buttons: ['Остаться', 'Не сохранять'],
    defaultId: 0,
    cancelId: 0,
    signal,
  })
  return response === 1
}

// --background of the design tokens in the system appearance, shown before the page paints.
// Keep in step with design/steady-focus/shadcn-prototype/src/design-tokens.json.
function windowBackground() {
  return nativeTheme.shouldUseDarkColors ? '#191a1e' : '#f7f8fc'
}

async function openWindow() {
  // The renderer draws its own 54 px title bar under the inset traffic lights and drags by it.
  const window = new BrowserWindow({
    title: 'Steady',
    width: 1280,
    height: 820,
    minWidth: 480,
    minHeight: 560,
    titleBarStyle: 'hiddenInset',
    show: !background,
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !background,
    },
  })

  mainWindow = window
  if (background) {
    // showInactive still orders the window in front of other apps' windows on macOS. The checks
    // drive the page over CDP, so the window stays invisible and lets clicks through instead.
    window.setOpacity(0)
    window.setIgnoreMouseEvents(true)
    window.showInactive()
    // A page without throttling is `visible` to itself also in a hidden window.
    window.on('hide', () => console.error('Steady window is hidden'))
    window.on('show', () => console.error('Steady window is shown'))
  }
  window.on('close', life.close)
  window.on('closed', () => {
    mainWindow = null
    unsavedInput = false
    endPageWatches()
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  // A reload replaces the page without its unsubscribing; the new page watches after this.
  window.webContents.on('did-navigate', () => {
    unsavedInput = false
    endPageWatches()
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    console.error('Steady renderer stopped', details)
    dialog.showErrorBox('Steady', 'Окно приложения закрылось. Запустите Steady снова.')
    app.exit(1)
  })

  await window.loadURL(rendererUrl)
}

function startWindow() {
  void openWindow().catch((error: unknown) => {
    console.error(error)
    app.exit(1)
  })
}

/** Opens an address in the app of the system for it. */
async function openOutside(address: string) {
  // The browser would come to the front of the apps the developer works in: the checks read the address here.
  if (background) console.error('Steady opens ' + address)
  else await shell.openExternal(address)
}

/** The page of the panel of the session, once it is made. */
let panelContents: () => WebContents | null = () => null
const assertSender = createTrustedSenders({
  window: {
    contents: () => mainWindow?.webContents ?? null,
    url: rendererUrl,
    origin: rendererOrigin,
  },
  panel: { contents: () => panelContents(), url: panelUrl, origin: rendererOrigin },
})
/** Lets only the window to the tasks and the account. */
const assertTrustedSender = (event: IpcMainInvokeEvent) => assertSender(event, 'window')

function startApplication() {
  const caFile = process.env.STEADY_API_CA_FILE
  if (caFile)
    setDefaultCACertificates([...getCACertificates('default'), readFileSync(caFile, 'utf8')])
  const account = createDesktopSession(origins)
  const profile = app.getPath('userData')
  removeDemoTask(profile)
  const theme = createThemeSetting(profile, nativeTheme)
  const spaces = createTaskSpaces({ profile, endpoint: syncOrigin, session: account, theme })
  const endReplies = handleAssistantChannels(ipcMain, {
    assistant: createAssistant({
      ...{ origin: assistantOrigin, session: account, space: spaces.ofAssistant },
      fetch: (request) => fetch(request),
    }),
    assertWindow: assertTrustedSender,
  })
  endPageWatches = () => {
    spaces.unwatchAll()
    endReplies()
  }
  const surfaces = createSessionSurfaces({
    session: spaces.session,
    url: panelUrl,
    preload: join(__dirname, '../preload/panel.js'),
    background,
    screens: process.env.STEADY_SCREENS_FILE,
    isQuitting: life.isQuitting,
  })
  panelContents = surfaces.contents
  handlePanelChannels(ipcMain, {
    session: spaces.session,
    surfaces,
    openSteady: life.show,
    assertPanel: (event) => assertSender(event, 'panel'),
  })
  closeBeforeQuit(app, async () => {
    await Promise.all([spaces.close(), google.close()])
  })
  pauseWhenAway(powerMonitor, spaces.suspendSession)
  let retry: NodeJS.Timeout | undefined
  function flushRevocations() {
    clearTimeout(retry)
    const flushed = account.flushRevocations()
    void flushed.catch(() => {
      // The service can recover without a change in network connectivity.
      clearTimeout(retry)
      retry = setTimeout(flushRevocations, 60_000)
    })
    return flushed
  }
  void flushRevocations()
  const email = z.string().min(1).max(320)
  const credentials = z.object({ email, password: z.string().min(1).max(1024) })
  const newCredentials = z.object({
    email,
    password: z.string().refine((password) => newPasswordProblem(password) === null),
  })
  const codeEntry = newCredentials.extend({ code: z.string().regex(/^\d{6}$/) })
  ipcMain.handle(accountContextChannel, (event) => {
    assertTrustedSender(event)
    return account.getAccountContext()
  })
  const listContext = z.union([
    z.string().refine(isTaskList),
    z.strictObject({ project: z.uuid() }),
    z.strictObject({ label: z.uuid() }),
  ])
  const labelIds = z.array(z.uuid()).readonly()
  const listFilter = z.strictObject({
    period: z.literal([...mainPeriods, ...morePeriods]),
    labels: labelIds,
    match: z.literal(labelMatches),
  } satisfies Record<keyof ListFilter, z.ZodType>)
  const spaceRequest = z.tuple([
    z.strictObject({
      today: z.iso.date(),
      list: z
        .strictObject({
          list: listContext,
          filter: listFilter,
          most: z.int().positive().exactOptional(),
        } satisfies Record<keyof NonNullable<SpaceRequest['list']>, z.ZodType>)
        .nullable(),
      period: z.strictObject({ from: z.iso.date(), through: z.iso.date() }).nullable(),
      occurrence: z.uuid().nullable(),
    } satisfies Record<keyof SpaceRequest, z.ZodType>),
    z.uuid(),
  ])
  ipcMain.handle(watchSpaceChannel, (event, scope: unknown, request: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const [shown, watch] = spaceRequest.parse([request, id])
    const sender = event.sender
    spaces.watchSpace(owner, shown, watch, (snapshot) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, snapshot)
    })
  })
  const taskSearch = z.strictObject({
    query: z.string(),
    list: listContext,
    filter: listFilter,
    today: z.iso.date(),
    everywhere: z.boolean(),
  } satisfies Record<keyof TaskSearch, z.ZodType>)
  ipcMain.handle(searchTasksChannel, (event, scope: unknown, search: unknown) => {
    assertTrustedSender(event)
    return spaces.searchTasks(account.taskOwner(scope), taskSearch.parse(search))
  })
  ipcMain.handle(watchSearchedChannel, (event, scope: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const watch = z.uuid().parse(id)
    const sender = event.sender
    spaces.watchSearched(owner, watch, (changed) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, changed)
    })
  })
  ipcMain.handle(watchFirstLoadChannel, (event, scope: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const watch = z.uuid().parse(id)
    const sender = event.sender
    spaces.watchFirstLoad(owner, watch, (load) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, load)
    })
  })
  ipcMain.handle(watchTaskChannel, (event, scope: unknown, occurrence: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const [shown, watch] = z.tuple([z.uuid(), z.uuid()]).parse([occurrence, id])
    const sender = event.sender
    spaces.watchTask(owner, shown, watch, (details) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, details)
    })
  })
  ipcMain.handle(watchReferredChannel, (event, scope: unknown, asked: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const [shown, watch] = z.tuple([references, z.uuid()]).parse([asked, id])
    const sender = event.sender
    spaces.watchReferred(owner, shown, watch, (tasks) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, tasks)
    })
  })
  ipcMain.handle(watchSessionChannel, (event, scope: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const watch = z.uuid().parse(id)
    const sender = event.sender
    spaces.watchSession(owner, watch, (read) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, read)
    })
  })
  const sessionTool = z.enum(['pomodoro', 'stopwatch'] satisfies SessionTool[])
  const pomodoroPlan = z.custom<PomodoroPlan>(isPlan)
  const sessionStart = z.tuple([
    sessionTool,
    z.uuid().nullable(),
    z
      .strictObject({
        plan: pomodoroPlan,
        remember: z.boolean(),
        basedOn: z.int().positive(),
      })
      .nullable(),
  ])
  ipcMain.handle(
    startSessionChannel,
    (event, scope: unknown, tool: unknown, occurrence: unknown, launch: unknown) => {
      assertTrustedSender(event)
      const start = sessionStart.parse([tool, occurrence, launch])
      return spaces.startSession(account.taskOwner(scope), ...start)
    },
  )
  const sessionAction = z.enum(Object.keys(sessionActionLabels) as SessionAction[])
  ipcMain.handle(
    changeSessionChannel,
    (event, scope: unknown, session: unknown, action: unknown) => {
      assertTrustedSender(event)
      const change = z.tuple([z.uuid(), sessionAction]).parse([session, action])
      return spaces.changeSession(account.taskOwner(scope), ...change)
    },
  )
  const adjustment = z.tuple([z.uuid(), z.number().refine(isAdjustment)])
  ipcMain.handle(
    adjustSessionChannel,
    (event, scope: unknown, session: unknown, minutes: unknown) => {
      assertTrustedSender(event)
      const change = adjustment.parse([session, minutes])
      return spaces.adjustSession(account.taskOwner(scope), ...change)
    },
  )
  ipcMain.handle(savePomodoroPlanChannel, (event, scope: unknown, plan: unknown) => {
    assertTrustedSender(event)
    return spaces.savePomodoroPlan(account.taskOwner(scope), pomodoroPlan.parse(plan))
  })
  ipcMain.handle(saveSessionChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.saveSession(account.taskOwner(scope))
  })
  ipcMain.handle(watchProfileChannel, (event, scope: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const watch = z.uuid().parse(id)
    const sender = event.sender
    spaces.watchProfile(owner, watch, (read) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, read)
    })
  })
  ipcMain.handle(readThemeChannel, (event) => {
    assertTrustedSender(event)
    return theme.read()
  })
  ipcMain.handle(chooseThemeChannel, (event, chosen: unknown) => {
    assertTrustedSender(event)
    return theme.choose(z.literal(themes).parse(chosen))
  })
  let settingsAsked = false
  ipcMain.handle(takeSettingsAskChannel, (event) => {
    assertTrustedSender(event)
    const asked = settingsAsked
    settingsAsked = false
    return asked
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      applicationMenu(() => {
        if (!mainWindow) {
          settingsAsked = true
          return startWindow()
        }
        life.show()
        // The page asks for it once it is there.
        if (mainWindow.webContents.isLoading()) settingsAsked = true
        else mainWindow.webContents.send(settingsAskedChannel)
      }),
    ),
  )
  ipcMain.handle(watchPomodoroSettingsChannel, (event, scope: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const watch = z.uuid().parse(id)
    const sender = event.sender
    spaces.watchPomodoroSettings(owner, watch, (settings) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, settings)
    })
  })
  ipcMain.handle(resetCycleChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.resetCycle(account.taskOwner(scope))
  })
  const resultsFilter = z.strictObject({
    task: z.uuid().optional(),
    from: z.iso.datetime().optional(),
    until: z.iso.datetime().optional(),
    limit: z.int().min(1).max(1000).optional(),
  })
  ipcMain.handle(watchTimeResultsChannel, (event, scope: unknown, filter: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const [shown, watch] = z.tuple([resultsFilter, z.uuid()]).parse([filter, id])
    const sender = event.sender
    spaces.watchTimeResults(owner, shown, watch, (results) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, results)
    })
  })
  const reportFilter = {
    project: z.union([z.uuid(), z.literal(inboxProject)]).nullable(),
    labels: labelIds,
    match: z.literal(labelMatches),
  }
  const reportRequest = z.strictObject({
    period: z.enum(reportPeriods),
    day: z.iso.date(),
    tool: sessionTool.nullable(),
    project: reportFilter.project.exactOptional(),
    labels: reportFilter.labels.exactOptional(),
    match: reportFilter.match.exactOptional(),
    strict: z.boolean().exactOptional(),
  } satisfies Record<keyof ReportRequest, z.ZodType>)
  ipcMain.handle(watchReportChannel, (event, scope: unknown, request: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const [shown, watch] = z.tuple([reportRequest, z.uuid()]).parse([request, id])
    const sender = event.sender
    spaces.watchReport(owner, shown, watch, (report) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, report)
    })
  })
  ipcMain.handle(watchResultsQueueChannel, (event, scope: unknown, id: unknown) => {
    assertTrustedSender(event)
    const owner = account.taskOwner(scope)
    const watch = z.uuid().parse(id)
    const sender = event.sender
    spaces.watchResultsQueue(owner, watch, (queue) => {
      if (!sender.isDestroyed()) sender.send(tasksChangedChannel, watch, queue)
    })
  })
  ipcMain.handle(sendNowChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    spaces.sendNow(account.taskOwner(scope))
  })
  ipcMain.handle(reopenTasksChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    // The next command of the scope opens the file anew; a stale scope closes nothing.
    account.taskOwner(scope)
    return spaces.close()
  })
  ipcMain.handle(readViewStateChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.readViewState(account.taskOwner(scope))
  })
  // A new part of the place does not compile without its check here.
  const viewChange = z.strictObject({
    module: z.enum(['tasks', 'calendar', 'focus', 'report'] satisfies ViewModule[]).exactOptional(),
    list: listContext.exactOptional(),
    filter: listFilter.exactOptional(),
    occurrence: z.uuid().nullable().exactOptional(),
    sidebarHidden: z.boolean().exactOptional(),
    detailsHidden: z.boolean().exactOptional(),
    expanded: z.array(z.uuid()).readonly().exactOptional(),
    // The package tells whether the month is one.
    calendar: z
      .strictObject({
        month: z.string().max(7).nullable(),
        day: z.iso.date().nullable(),
        completed: z.boolean(),
        folded: z.array(z.enum(['undated', 'week'] satisfies CalendarGroup[])).readonly(),
      } satisfies Record<keyof CalendarView, z.ZodType>)
      .exactOptional(),
    focusTool: sessionTool.exactOptional(),
    report: z
      .strictObject({
        period: z.enum(reportPeriods),
        day: z.iso.date().nullable(),
        view: z.enum(reportViews),
        group: z.enum(reportGroups),
        tool: sessionTool.nullable(),
        ...reportFilter,
      } satisfies Record<keyof ReportPlace, z.ZodType>)
      .exactOptional(),
    chat: z.uuid().nullable().exactOptional(),
    assistant: z.enum(['on', 'off']).nullable().exactOptional(),
  } satisfies Record<keyof ViewState, z.ZodType>)
  ipcMain.handle(saveViewStateChannel, (event, scope: unknown, change: unknown) => {
    assertTrustedSender(event)
    return spaces.saveViewState(account.taskOwner(scope), viewChange.parse(change))
  })
  // The package tells what to correct in a title, here and in a change of it.
  const newTask = z.strictObject({
    title: z.string(),
    day: z.iso.date().nullable(),
    project: z.uuid().nullable().default(null),
    labels: labelIds.default([]),
  })
  ipcMain.handle(createTaskChannel, (event, scope: unknown, input: unknown) => {
    assertTrustedSender(event)
    return spaces.createTask(account.taskOwner(scope), newTask.parse(input))
  })
  // The package tells what to correct in a title.
  const newChild = z.tuple([z.uuid(), z.string()])
  ipcMain.handle(addChildChannel, (event, scope: unknown, parent: unknown, title: unknown) => {
    assertTrustedSender(event)
    return spaces.addChild(account.taskOwner(scope), ...newChild.parse([parent, title]))
  })
  ipcMain.handle(undoTaskCreationChannel, (event, scope: unknown, task: unknown) => {
    assertTrustedSender(event)
    return spaces.undoCreation(account.taskOwner(scope), z.uuid().parse(task))
  })
  ipcMain.handle(discardRefusedTaskChannel, (event, scope: unknown, task: unknown) => {
    assertTrustedSender(event)
    return spaces.discardRefused(account.taskOwner(scope), z.uuid().parse(task))
  })
  const deletion = z.tuple([z.uuid(), z.boolean()])
  ipcMain.handle(deleteTaskChannel, (event, scope: unknown, task: unknown, stop: unknown) => {
    assertTrustedSender(event)
    return spaces.deleteTask(account.taskOwner(scope), ...deletion.parse([task, stop]))
  })
  ipcMain.handle(restoreTaskChannel, (event, scope: unknown, task: unknown) => {
    assertTrustedSender(event)
    return spaces.restoreTask(account.taskOwner(scope), z.uuid().parse(task))
  })
  const mark = z.tuple([z.uuid(), z.boolean()])
  ipcMain.handle(
    setTaskCompletedChannel,
    (event, scope: unknown, occurrence: unknown, completed: unknown) => {
      assertTrustedSender(event)
      const owner = account.taskOwner(scope)
      return spaces.setCompleted(owner, ...mark.parse([occurrence, completed]))
    },
  )
  ipcMain.handle(
    setTaskSkippedChannel,
    (event, scope: unknown, occurrence: unknown, skipped: unknown) => {
      assertTrustedSender(event)
      const owner = account.taskOwner(scope)
      return spaces.setSkipped(owner, ...mark.parse([occurrence, skipped]))
    },
  )
  // The package tells whether the day and the time make sense together.
  const day = z.iso.date().nullable()
  const plannedTime = z.number().int().min(0).max(1439).nullable()
  // The package tells whether a repeat has its days.
  const repeat = z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.enum(['daily', 'weekdays', 'weekly']) }),
      z.strictObject({
        kind: z.literal('days'),
        days: z.array(z.number().int().min(1).max(7)).max(7).readonly(),
      }),
    ])
    .nullable()
  const revision = z.number().int().positive().optional()
  const scheduleChange = z.tuple([
    z.uuid(),
    z.strictObject({ day, plannedTime, repeat: repeat.optional() } satisfies Record<
      keyof TaskSchedule,
      z.ZodType
    >),
    // Left out by a caller that does not follow another device.
    z
      .strictObject({ schedule: revision, recurrence: revision } satisfies Record<
        keyof BasedOn,
        z.ZodType
      >)
      .default({}),
  ])
  ipcMain.handle(
    setTaskScheduleChannel,
    (event, scope: unknown, occurrence: unknown, schedule: unknown, basedOn: unknown) => {
      assertTrustedSender(event)
      const change = scheduleChange.parse([occurrence, schedule, basedOn])
      return spaces.setSchedule(account.taskOwner(scope), ...change)
    },
  )
  const movedOccurrence = z.strictObject({
    occurrence: z.uuid(),
    from: day,
    to: day,
    plannedTime: plannedTime.exactOptional(),
  } satisfies Record<keyof MovedOccurrence, z.ZodType>)
  ipcMain.handle(moveTaskChannel, (event, scope: unknown, move: unknown) => {
    assertTrustedSender(event)
    const change = movedOccurrence.omit({ plannedTime: true }).parse(move)
    return spaces.moveTask(account.taskOwner(scope), change)
  })
  ipcMain.handle(undoTaskMoveChannel, (event, scope: unknown, moved: unknown) => {
    assertTrustedSender(event)
    return spaces.undoMove(account.taskOwner(scope), movedOccurrence.parse(moved))
  })
  const titleChange = z.tuple([z.uuid(), z.string(), revision])
  ipcMain.handle(
    renameTaskChannel,
    (event, scope: unknown, task: unknown, title: unknown, basedOn: unknown) => {
      assertTrustedSender(event)
      const change = titleChange.parse([task, title, basedOn])
      return spaces.rename(account.taskOwner(scope), ...change)
    },
  )
  const priority = z.literal(taskPriorities)
  const priorityChange = z.tuple([z.uuid(), priority])
  ipcMain.handle(
    setTaskPriorityChannel,
    (event, scope: unknown, task: unknown, chosen: unknown) => {
      assertTrustedSender(event)
      return spaces.setPriority(account.taskOwner(scope), ...priorityChange.parse([task, chosen]))
    },
  )
  // The package tells what to correct in a note.
  const noteChange = z.tuple([z.uuid(), z.string().nullable(), revision])
  ipcMain.handle(
    setTaskNoteChannel,
    (event, scope: unknown, task: unknown, note: unknown, basedOn: unknown) => {
      assertTrustedSender(event)
      const change = noteChange.parse([task, note, basedOn])
      return spaces.setNote(account.taskOwner(scope), ...change)
    },
  )
  const planChange = z.tuple([z.uuid(), pomodoroPlan.nullable(), revision])
  ipcMain.handle(
    setPomodoroPlanChannel,
    (event, scope: unknown, task: unknown, plan: unknown, basedOn: unknown) => {
      assertTrustedSender(event)
      const change = planChange.parse([task, plan, basedOn])
      return spaces.setPomodoroPlan(account.taskOwner(scope), ...change)
    },
  )
  const taskProject = z.tuple([z.uuid(), z.uuid().nullable()])
  ipcMain.handle(
    setTaskProjectChannel,
    (event, scope: unknown, task: unknown, project: unknown) => {
      assertTrustedSender(event)
      return spaces.setTaskProject(account.taskOwner(scope), ...taskProject.parse([task, project]))
    },
  )
  // The package tells what to correct in a name.
  ipcMain.handle(createProjectChannel, (event, scope: unknown, name: unknown) => {
    assertTrustedSender(event)
    return spaces.createProject(account.taskOwner(scope), z.string().parse(name))
  })
  ipcMain.handle(
    renameProjectChannel,
    (event, scope: unknown, project: unknown, name: unknown, basedOn: unknown) => {
      assertTrustedSender(event)
      const change = titleChange.parse([project, name, basedOn])
      return spaces.renameProject(account.taskOwner(scope), ...change)
    },
  )
  const nameChange = z.tuple([z.string(), revision])
  ipcMain.handle(
    setProfileNameChannel,
    (event, scope: unknown, name: unknown, basedOn: unknown) => {
      assertTrustedSender(event)
      const change = nameChange.parse([name, basedOn])
      return spaces.setProfileName(account.taskOwner(scope), ...change)
    },
  )
  const colorChange = z.tuple([z.uuid(), z.literal(projectColors)])
  ipcMain.handle(
    setProjectColorChannel,
    (event, scope: unknown, project: unknown, color: unknown) => {
      assertTrustedSender(event)
      return spaces.setProjectColor(
        account.taskOwner(scope),
        ...colorChange.parse([project, color]),
      )
    },
  )
  ipcMain.handle(archiveProjectChannel, (event, scope: unknown, project: unknown) => {
    assertTrustedSender(event)
    return spaces.archiveProject(account.taskOwner(scope), z.uuid().parse(project))
  })
  ipcMain.handle(restoreProjectChannel, (event, scope: unknown, project: unknown) => {
    assertTrustedSender(event)
    return spaces.restoreProject(account.taskOwner(scope), z.uuid().parse(project))
  })
  const taskLabel = z.tuple([z.uuid(), z.uuid(), z.boolean()])
  ipcMain.handle(
    setTaskLabelChannel,
    (event, scope: unknown, task: unknown, label: unknown, given: unknown) => {
      assertTrustedSender(event)
      const change = taskLabel.parse([task, label, given])
      return spaces.setTaskLabel(account.taskOwner(scope), ...change)
    },
  )
  ipcMain.handle(createLabelChannel, (event, scope: unknown, name: unknown) => {
    assertTrustedSender(event)
    return spaces.createLabel(account.taskOwner(scope), z.string().parse(name))
  })
  ipcMain.handle(
    renameLabelChannel,
    (event, scope: unknown, label: unknown, name: unknown, basedOn: unknown) => {
      assertTrustedSender(event)
      const change = titleChange.parse([label, name, basedOn])
      return spaces.renameLabel(account.taskOwner(scope), ...change)
    },
  )
  ipcMain.handle(deleteLabelChannel, (event, scope: unknown, label: unknown) => {
    assertTrustedSender(event)
    return spaces.deleteLabel(account.taskOwner(scope), z.uuid().parse(label))
  })
  const deletedLabel = z.strictObject({
    label: z.uuid(),
    tasks: z.array(z.uuid()),
  } satisfies Record<keyof DeletedLabel, z.ZodType>)
  ipcMain.handle(undoDeleteLabelChannel, (event, scope: unknown, deleted: unknown) => {
    assertTrustedSender(event)
    return spaces.undoDeleteLabel(account.taskOwner(scope), deletedLabel.parse(deleted))
  })
  // A new field of the draft or of its subtasks does not compile without its check here.
  const draftChild = z.strictObject({
    id: z.uuid(),
    title: z.string(),
    note: z.string().nullable(),
    labels: labelIds,
    pomodoroPlan: pomodoroPlan.nullish(),
  } satisfies Record<keyof DraftChild, z.ZodType>)
  const draftInput = z.strictObject({
    title: z.string(),
    priority,
    note: z.string().nullable(),
    project: z.uuid().nullable(),
    labels: labelIds,
    day,
    plannedTime,
    repeat,
    pomodoroPlan: pomodoroPlan.nullish(),
    children: z.array(draftChild).readonly(),
    newChild: z.string(),
  } satisfies Record<keyof TaskDraft, z.ZodType>)
  ipcMain.handle(readDraftChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.readDraft(account.taskOwner(scope))
  })
  ipcMain.handle(saveDraftChannel, (event, scope: unknown, draft: unknown) => {
    assertTrustedSender(event)
    return spaces.saveDraft(account.taskOwner(scope), draftInput.parse(draft))
  })
  ipcMain.handle(deleteDraftChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.deleteDraft(account.taskOwner(scope))
  })
  ipcMain.handle(createTaskFromDraftChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.createTaskFromDraft(account.taskOwner(scope))
  })
  ipcMain.handle(unsavedInputChannel, (event, unsaved: unknown) => {
    assertTrustedSender(event)
    unsavedInput = z.boolean().parse(unsaved)
  })
  // Something could not be saved: the window has to be there to ask, and nothing shows it before.
  ipcMain.handle(leaveAskedChannel, (event) => {
    assertTrustedSender(event)
    life.questionShown()
  })
  ipcMain.handle(answerLeaveChannel, (event, leave: unknown) => {
    assertTrustedSender(event)
    life.answer(z.boolean().parse(leave))
  })
  ipcMain.handle(openLinkChannel, async (event, address: unknown) => {
    assertTrustedSender(event)
    // Only a web or mail address leaves the app, whatever the page asks for.
    const link = noteLink(z.string().parse(address))
    if (link === null) throw new Error('Неизвестный адрес ссылки.')
    await openOutside(link)
  })
  ipcMain.handle(unwatchTasksChannel, (event, id: unknown) => {
    assertTrustedSender(event)
    if (typeof id === 'string') spaces.unwatch(id)
  })
  ipcMain.handle(unsentTaskChangesChannel, async (event) => {
    assertTrustedSender(event)
    const owner = await account.storedAccountId()
    return owner ? spaces.unsentChanges(owner) : 0
  })
  /** The account of a scope, which a guest moves into. */
  function accountOwner(scope: unknown) {
    const owner = account.taskOwner(scope)
    if (owner === 'guest') throw new Error('Переносить данные гостя некуда.')
    return owner
  }
  ipcMain.handle(guestImportChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.guestImport(accountOwner(scope))
  })
  ipcMain.handle(leaveGuestChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.leaveGuest(accountOwner(scope))
  })
  ipcMain.handle(importGuestChannel, (event, scope: unknown) => {
    assertTrustedSender(event)
    return spaces.importGuest(accountOwner(scope))
  })
  ipcMain.handle(signInChannel, async (event, input: unknown) => {
    assertTrustedSender(event)
    const parsed = credentials.safeParse(input)
    if (!parsed.success) throw new Error('Проверьте email и пароль.')
    const signedIn = await account.signIn(parsed.data)
    if (signedIn && signedIn !== 'emailNotConfirmed') await closeOthers(signedIn)
    return signedIn
  })
  /**
   * However they have signed in: it closes the guest's space, and signing in to B over the lapsed session of
   * A closes the space of A with its queue.
   */
  function closeOthers(signedIn: { id: string }) {
    return spaces.keepOnly(signedIn.id)
  }
  let returned: GoogleReturn | null = null
  const google = createGoogleSignIn({
    origin: origins.sso,
    session: account,
    openBrowser: openOutside,
    onReturn(purpose, answer) {
      returned = { purpose, answer }
      life.show()
      // A page that still loads asks for it once it is there.
      mainWindow?.webContents.send(googleChannels.returned)
    },
  })
  handleGoogleChannels(ipcMain, {
    google,
    assertWindow: assertTrustedSender,
    onEntered: closeOthers,
    takeReturn() {
      const taken = returned
      returned = null
      return taken
    },
  })
  /** Handles one step of a registration or a password reset, which leaves the session as it is. */
  function handleAccountStep<T>(
    channel: string,
    schema: z.ZodType<T>,
    step: (input: T) => Promise<unknown>,
  ) {
    ipcMain.handle(channel, (event, input: unknown) => {
      assertTrustedSender(event)
      const parsed = schema.safeParse(input)
      // The error goes to the log, so it does not name the input.
      if (!parsed.success) throw new Error('Проверьте введённые данные.')
      return step(parsed.data)
    })
  }
  handleAccountStep(registerChannel, newCredentials, account.register)
  handleAccountStep(resendConfirmationCodeChannel, email, account.resendConfirmationCode)
  handleAccountStep(confirmEmailChannel, codeEntry, account.confirmEmail)
  handleAccountStep(requestPasswordResetChannel, email, account.requestPasswordReset)
  handleAccountStep(resetPasswordChannel, codeEntry, account.resetPassword)
  ipcMain.handle(signOutChannel, async (event) => {
    assertTrustedSender(event)
    // The account's space closes without clearing: its queue waits for the next sign-in to the
    // account. The guest's space opens with the next command of the guest scope.
    await account.signOut(() => spaces.close())
    void flushRevocations()
  })
  ipcMain.handle(flushRevocationsChannel, (event) => {
    assertTrustedSender(event)
    return flushRevocations()
  })

  nativeTheme.on('updated', () => mainWindow?.setBackgroundColor(windowBackground()))
  // Timers stop while the Mac sleeps: the window looks at the current day again on waking.
  powerMonitor.on('resume', () => mainWindow?.webContents.send(systemResumedChannel))
  startWindow()
  links.listen((address) => {
    // The address has the code, so nothing of it goes to the log.
    void google.returned(address).then(
      (isOurs) => isOurs || console.error('Steady was opened with a sign-in it has not begun'),
      () => console.error('Steady could not finish the sign-in it was opened with'),
    )
  })
  // The checks close the window as ⌘W does: a page that closes itself is gone without the window being asked.
  if (background) process.on('SIGUSR2', () => mainWindow?.close())
  app.on('activate', () => {
    if (!mainWindow?.isVisible()) life.show()
  })
}

const links = createAppLinks({ app, isOwn: (address) => address.startsWith(returnAddress + '?') })
// Two processes sharing a profile must never exchange the same one-use refresh token.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', (_event, argv, _directory, data) => {
    if (app.isReady()) life.show()
    links.handedOver(argv, data)
  })
  links.handedOver(process.argv, null)
  void app.whenReady().then(startApplication)
} else {
  links.handOver()
}

app.on('before-quit', life.beforeQuit)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') console.error('Steady child process stopped', details)
})
