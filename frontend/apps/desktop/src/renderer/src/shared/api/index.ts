import type { DesktopApi } from '../../../../ipc'

declare global {
  interface Window {
    steady: DesktopApi
  }
}

export const getAccountContext: DesktopApi['getAccountContext'] = () =>
  window.steady.getAccountContext()
export const watchSpace: DesktopApi['watchSpace'] = (scope, request, listener) =>
  window.steady.watchSpace(scope, request, listener)
export const watchFirstLoad: DesktopApi['watchFirstLoad'] = (scope, listener) =>
  window.steady.watchFirstLoad(scope, listener)
export const reopenTasks: DesktopApi['reopenTasks'] = (scope) => window.steady.reopenTasks(scope)
export const readViewState: DesktopApi['readViewState'] = (scope) =>
  window.steady.readViewState(scope)
export const saveViewState: DesktopApi['saveViewState'] = (scope, change) =>
  window.steady.saveViewState(scope, change)
export const watchSession: DesktopApi['watchSession'] = (scope, listener) =>
  window.steady.watchSession(scope, listener)
export const startSession: DesktopApi['startSession'] = (scope, tool, occurrence, launch) =>
  window.steady.startSession(scope, tool, occurrence, launch)
export const adjustSession: DesktopApi['adjustSession'] = (scope, session, minutes) =>
  window.steady.adjustSession(scope, session, minutes)
export const changeSession: DesktopApi['changeSession'] = (scope, session, action) =>
  window.steady.changeSession(scope, session, action)
export const saveSession: DesktopApi['saveSession'] = (scope) => window.steady.saveSession(scope)
export const watchProfile: DesktopApi['watchProfile'] = (scope, listener) =>
  window.steady.watchProfile(scope, listener)
export const setProfileName: DesktopApi['setProfileName'] = (scope, name, basedOn) =>
  window.steady.setProfileName(scope, name, basedOn)
export const readTheme: DesktopApi['readTheme'] = () => window.steady.readTheme()
export const chooseTheme: DesktopApi['chooseTheme'] = (theme) => window.steady.chooseTheme(theme)
export const onSettingsAsked: DesktopApi['onSettingsAsked'] = (listener) =>
  window.steady.onSettingsAsked(listener)
export const watchPomodoroSettings: DesktopApi['watchPomodoroSettings'] = (scope, listener) =>
  window.steady.watchPomodoroSettings(scope, listener)
export const resetCycle: DesktopApi['resetCycle'] = (scope) => window.steady.resetCycle(scope)
export const savePomodoroPlan: DesktopApi['savePomodoroPlan'] = (scope, plan) =>
  window.steady.savePomodoroPlan(scope, plan)
export const setPomodoroPlan: DesktopApi['setPomodoroPlan'] = (scope, task, plan, basedOn) =>
  window.steady.setPomodoroPlan(scope, task, plan, basedOn)
export const watchTimeResults: DesktopApi['watchTimeResults'] = (scope, filter, listener) =>
  window.steady.watchTimeResults(scope, filter, listener)
export const watchReport: DesktopApi['watchReport'] = (scope, request, listener) =>
  window.steady.watchReport(scope, request, listener)
export const watchResultsQueue: DesktopApi['watchResultsQueue'] = (scope, listener) =>
  window.steady.watchResultsQueue(scope, listener)
export const sendNow: DesktopApi['sendNow'] = (scope) => window.steady.sendNow(scope)
export const onSystemResumed: DesktopApi['onSystemResumed'] = (listener) =>
  window.steady.onSystemResumed(listener)
export const createTask: DesktopApi['createTask'] = (scope, input) =>
  window.steady.createTask(scope, input)
export const addChild: DesktopApi['addChild'] = (scope, parent, title) =>
  window.steady.addChild(scope, parent, title)
export const undoTaskCreation: DesktopApi['undoTaskCreation'] = (scope, task) =>
  window.steady.undoTaskCreation(scope, task)
export const discardRefusedTask: DesktopApi['discardRefusedTask'] = (scope, task) =>
  window.steady.discardRefusedTask(scope, task)
export const deleteTask: DesktopApi['deleteTask'] = (scope, task, stopSession) =>
  window.steady.deleteTask(scope, task, stopSession)
export const restoreTask: DesktopApi['restoreTask'] = (scope, task) =>
  window.steady.restoreTask(scope, task)
export const setTaskCompleted: DesktopApi['setTaskCompleted'] = (scope, occurrence, completed) =>
  window.steady.setTaskCompleted(scope, occurrence, completed)
export const setTaskSkipped: DesktopApi['setTaskSkipped'] = (scope, occurrence, skipped) =>
  window.steady.setTaskSkipped(scope, occurrence, skipped)
export const setTaskSchedule: DesktopApi['setTaskSchedule'] = (
  scope,
  occurrence,
  schedule,
  basedOn,
) => window.steady.setTaskSchedule(scope, occurrence, schedule, basedOn)
export const moveTask: DesktopApi['moveTask'] = (scope, move) => window.steady.moveTask(scope, move)
export const undoTaskMove: DesktopApi['undoTaskMove'] = (scope, moved) =>
  window.steady.undoTaskMove(scope, moved)
export const searchTasks: DesktopApi['searchTasks'] = (scope, search) =>
  window.steady.searchTasks(scope, search)
export const watchSearched: DesktopApi['watchSearched'] = (scope, listener) =>
  window.steady.watchSearched(scope, listener)
export const watchTask: DesktopApi['watchTask'] = (scope, occurrence, listener) =>
  window.steady.watchTask(scope, occurrence, listener)
export const renameTask: DesktopApi['renameTask'] = (scope, task, title, basedOn) =>
  window.steady.renameTask(scope, task, title, basedOn)
export const setTaskPriority: DesktopApi['setTaskPriority'] = (scope, task, priority) =>
  window.steady.setTaskPriority(scope, task, priority)
export const setTaskNote: DesktopApi['setTaskNote'] = (scope, task, note, basedOn) =>
  window.steady.setTaskNote(scope, task, note, basedOn)
export const setTaskProject: DesktopApi['setTaskProject'] = (scope, task, project) =>
  window.steady.setTaskProject(scope, task, project)
export const createProject: DesktopApi['createProject'] = (scope, name) =>
  window.steady.createProject(scope, name)
export const renameProject: DesktopApi['renameProject'] = (scope, project, name, basedOn) =>
  window.steady.renameProject(scope, project, name, basedOn)
export const setProjectColor: DesktopApi['setProjectColor'] = (scope, project, color) =>
  window.steady.setProjectColor(scope, project, color)
export const archiveProject: DesktopApi['archiveProject'] = (scope, project) =>
  window.steady.archiveProject(scope, project)
export const restoreProject: DesktopApi['restoreProject'] = (scope, project) =>
  window.steady.restoreProject(scope, project)
export const setTaskLabel: DesktopApi['setTaskLabel'] = (scope, task, label, given) =>
  window.steady.setTaskLabel(scope, task, label, given)
export const createLabel: DesktopApi['createLabel'] = (scope, name) =>
  window.steady.createLabel(scope, name)
export const renameLabel: DesktopApi['renameLabel'] = (scope, label, name, basedOn) =>
  window.steady.renameLabel(scope, label, name, basedOn)
export const deleteLabel: DesktopApi['deleteLabel'] = (scope, label) =>
  window.steady.deleteLabel(scope, label)
export const undoDeleteLabel: DesktopApi['undoDeleteLabel'] = (scope, deleted) =>
  window.steady.undoDeleteLabel(scope, deleted)
export const openLink: DesktopApi['openLink'] = (address) => window.steady.openLink(address)
export const readDraft: DesktopApi['readDraft'] = (scope) => window.steady.readDraft(scope)
export const saveDraft: DesktopApi['saveDraft'] = (scope, draft) =>
  window.steady.saveDraft(scope, draft)
export const deleteDraft: DesktopApi['deleteDraft'] = (scope) => window.steady.deleteDraft(scope)
export const createTaskFromDraft: DesktopApi['createTaskFromDraft'] = (scope) =>
  window.steady.createTaskFromDraft(scope)
export const hasAssistant: DesktopApi['hasAssistant'] = () => window.steady.hasAssistant()
export const readAccess: DesktopApi['readAccess'] = (scope) => window.steady.readAccess(scope)
export const giveConsent: DesktopApi['giveConsent'] = (scope, version) =>
  window.steady.giveConsent(scope, version)
export const withdrawConsent: DesktopApi['withdrawConsent'] = (scope, deleteChats) =>
  window.steady.withdrawConsent(scope, deleteChats)
export const listChats: DesktopApi['listChats'] = (scope) => window.steady.listChats(scope)
export const deleteChat: DesktopApi['deleteChat'] = (scope, chat) =>
  window.steady.deleteChat(scope, chat)
export const readChat: DesktopApi['readChat'] = (scope, chat) => window.steady.readChat(scope, chat)
export const startReply: DesktopApi['startReply'] = (scope, chat, asked, listener) =>
  window.steady.startReply(scope, chat, asked, listener)
export const followReply: DesktopApi['followReply'] = (scope, chat, reply, after, listener) =>
  window.steady.followReply(scope, chat, reply, after, listener)
export const stopReply: DesktopApi['stopReply'] = (scope, chat, reply) =>
  window.steady.stopReply(scope, chat, reply)
export const watchReferred: DesktopApi['watchReferred'] = (scope, references, listener) =>
  window.steady.watchReferred(scope, references, listener)
export const openCalls: DesktopApi['openCalls'] = (scope, calls) =>
  window.steady.openCalls(scope, calls)
export const decideProposal: DesktopApi['decideProposal'] = (scope, call, decision) =>
  window.steady.decideProposal(scope, call, decision)
export const keepProposalTold: DesktopApi['keepProposalTold'] = (scope, call, version) =>
  window.steady.keepProposalTold(scope, call, version)
export const setUnsavedInput: DesktopApi['setUnsavedInput'] = (unsaved) =>
  window.steady.setUnsavedInput(unsaved)
export const onLeaveRequested: DesktopApi['onLeaveRequested'] = (listener) =>
  window.steady.onLeaveRequested(listener)
export const leaveAsked: DesktopApi['leaveAsked'] = () => window.steady.leaveAsked()
export const answerLeave: DesktopApi['answerLeave'] = (leave) => window.steady.answerLeave(leave)
export const readUnsentTaskChanges: DesktopApi['readUnsentTaskChanges'] = () =>
  window.steady.readUnsentTaskChanges()
export const readGuestImport: DesktopApi['readGuestImport'] = (scope) =>
  window.steady.readGuestImport(scope)
export const leaveGuest: DesktopApi['leaveGuest'] = (scope) => window.steady.leaveGuest(scope)
export const importGuest: DesktopApi['importGuest'] = (scope) => window.steady.importGuest(scope)
export const signIn: DesktopApi['signIn'] = (credentials) => window.steady.signIn(credentials)
export const register: DesktopApi['register'] = (credentials) => window.steady.register(credentials)
export const resendConfirmationCode: DesktopApi['resendConfirmationCode'] = (email) =>
  window.steady.resendConfirmationCode(email)
export const confirmEmail: DesktopApi['confirmEmail'] = (entry) => window.steady.confirmEmail(entry)
export const requestPasswordReset: DesktopApi['requestPasswordReset'] = (email) =>
  window.steady.requestPasswordReset(email)
export const resetPassword: DesktopApi['resetPassword'] = (entry) =>
  window.steady.resetPassword(entry)
export const signOut: DesktopApi['signOut'] = () => window.steady.signOut()
export const flushRevocations: DesktopApi['flushRevocations'] = () =>
  window.steady.flushRevocations()
/** The sign-in through Google and «Способы входа»; main keeps the tokens, the codes and the secrets. */
export const googleApi: DesktopApi['google'] = {
  start: (purpose) => window.steady.google.start(purpose),
  cancel: () => window.steady.google.cancel(),
  onReturn: (listener) => window.steady.google.onReturn(listener),
  sendEmailCode: () => window.steady.google.sendEmailCode(),
  confirmEmail: (code) => window.steady.google.confirmEmail(code),
  createAccount: () => window.steady.google.createAccount(),
  enter: () => window.steady.google.enter(),
  linkPending: () => window.steady.google.linkPending(),
  readMethods: () => window.steady.google.readMethods(),
  unlink: () => window.steady.google.unlink(),
  requestPasswordCode: (email) => window.steady.google.requestPasswordCode(email),
  setPassword: (entry) => window.steady.google.setPassword(entry),
}
export { newPasswordProblem } from '../../../../ipc'
export type {
  ActiveSession,
  PomodoroLaunch,
  PomodoroPlan,
  PomodoroSettings,
  Profile,
  Theme,
  SessionAction,
  SessionTool,
  Account,
  AccountContext,
  BasedOn,
  CalendarGroup,
  CalendarView,
  CodeEntry,
  CodeOutcome,
  CodeRequestOutcome,
  Credentials,
  DeletedLabel,
  DraftChild,
  FirstLoad,
  GuestImportStatus,
  ListedRecord,
  ListFilter,
  MovedOccurrence,
  Repeat,
  RepeatKind,
  ScheduleRevisions,
  Period,
  TaskDetails,
  TaskDraft,
  ListContext,
  ProjectColor,
  ProjectListItem,
  SearchResult,
  TaskSearch,
  TaskLabel,
  TaskList,
  TaskListItem,
  TaskOccurrence,
  TaskPriority,
  TaskProject,
  TaskSchedule,
  ReportPlace,
  ReportRequest,
  ResultsQueue,
  TimeReport,
  TimeResult,
  ViewModule,
  ViewState,
} from '../../../../ipc'
