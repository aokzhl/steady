import { contextBridge, ipcRenderer } from 'electron'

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
  googleChannels,
  watchSpaceChannel,
  watchFirstLoadChannel,
  systemResumedChannel,
  unwatchTasksChannel,
  tasksChangedChannel,
  createTaskChannel,
  addChildChannel,
  undoTaskCreationChannel,
  discardRefusedTaskChannel,
  deleteTaskChannel,
  restoreTaskChannel,
  setTaskCompletedChannel,
  setTaskSkippedChannel,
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
  searchTasksChannel,
  watchSearchedChannel,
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
  unsentTaskChangesChannel,
  readThemeChannel,
  chooseThemeChannel,
  settingsAskedChannel,
  takeSettingsAskChannel,
  watchProfileChannel,
  setProfileNameChannel,
  guestImportChannel,
  leaveGuestChannel,
  importGuestChannel,
  hasAssistantChannel,
  readAccessChannel,
  giveConsentChannel,
  withdrawConsentChannel,
  listChatsChannel,
  deleteChatChannel,
  readChatChannel,
  startReplyChannel,
  followReplyChannel,
  stopReplyChannel,
  openCallsChannel,
  decideProposalChannel,
  keepProposalToldChannel,
  replyUpdateChannel,
  leaveReplyChannel,
  type DesktopApi,
  type ReplyUpdate,
} from '../ipc'

type Watch = {
  /** Opens it in main, tells its changes and ends it. */
  channels: { open: string; changed: string; end: string }
  args: unknown[]
}

/**
 * Opens a watch in main and calls `listener` with what it sends, null when it could not be opened. The
 * renderer names the watch so no change can arrive before its id is known.
 */
function listen<T>({ channels, args }: Watch, listener: (value: T | null) => void) {
  const id = crypto.randomUUID()
  const changed = (_event: unknown, watch: unknown, value: T | null) => {
    if (watch === id) listener(value)
  }
  ipcRenderer.on(channels.changed, changed)
  ipcRenderer.invoke(channels.open, ...args, id).catch(() => listener(null))
  return () => {
    ipcRenderer.removeListener(channels.changed, changed)
    ipcRenderer.invoke(channels.end, id).catch(() => {})
  }
}

function watch<T>(open: string, args: unknown[], listener: (value: T | null) => void) {
  const channels = { open, changed: tasksChangedChannel, end: unwatchTasksChannel }
  return listen({ channels, args }, listener)
}

function watchReply(open: string, args: unknown[], listener: (update: ReplyUpdate) => void) {
  const channels = { open, changed: replyUpdateChannel, end: leaveReplyChannel }
  return listen<ReplyUpdate>({ channels, args }, (update) => listener(update ?? { kind: 'lost' }))
}

/** Calls `listener` each time main signals on `channel`. */
function onSignal(channel: string, listener: () => void) {
  const signalled = () => listener()
  ipcRenderer.on(channel, signalled)
  return () => {
    ipcRenderer.removeListener(channel, signalled)
  }
}

const api: DesktopApi = {
  getAccountContext: () => ipcRenderer.invoke(accountContextChannel),
  createTask: (scope, input) => ipcRenderer.invoke(createTaskChannel, scope, input),
  addChild: (scope, parent, title) => ipcRenderer.invoke(addChildChannel, scope, parent, title),
  undoTaskCreation: (scope, task) => ipcRenderer.invoke(undoTaskCreationChannel, scope, task),
  discardRefusedTask: (scope, task) => ipcRenderer.invoke(discardRefusedTaskChannel, scope, task),
  deleteTask: (scope, task, stopSession) =>
    ipcRenderer.invoke(deleteTaskChannel, scope, task, stopSession),
  restoreTask: (scope, task) => ipcRenderer.invoke(restoreTaskChannel, scope, task),
  setTaskCompleted: (scope, occurrence, completed) =>
    ipcRenderer.invoke(setTaskCompletedChannel, scope, occurrence, completed),
  setTaskSkipped: (scope, occurrence, skipped) =>
    ipcRenderer.invoke(setTaskSkippedChannel, scope, occurrence, skipped),
  setTaskSchedule: (scope, occurrence, schedule, basedOn) =>
    ipcRenderer.invoke(setTaskScheduleChannel, scope, occurrence, schedule, basedOn),
  moveTask: (scope, move) => ipcRenderer.invoke(moveTaskChannel, scope, move),
  undoTaskMove: (scope, moved) => ipcRenderer.invoke(undoTaskMoveChannel, scope, moved),
  watchSpace: (scope, request, listener) => watch(watchSpaceChannel, [scope, request], listener),
  watchFirstLoad: (scope, listener) => watch(watchFirstLoadChannel, [scope], listener),
  searchTasks: (scope, search) => ipcRenderer.invoke(searchTasksChannel, scope, search),
  watchSearched: (scope, listener) => watch(watchSearchedChannel, [scope], listener),
  watchTask: (scope, occurrence, listener) =>
    watch(watchTaskChannel, [scope, occurrence], listener),
  watchReferred: (scope, references, listener) =>
    watch(watchReferredChannel, [scope, references], listener),
  renameTask: (scope, task, title, basedOn) =>
    ipcRenderer.invoke(renameTaskChannel, scope, task, title, basedOn),
  setTaskPriority: (scope, task, priority) =>
    ipcRenderer.invoke(setTaskPriorityChannel, scope, task, priority),
  setTaskNote: (scope, task, note, basedOn) =>
    ipcRenderer.invoke(setTaskNoteChannel, scope, task, note, basedOn),
  setTaskProject: (scope, task, project) =>
    ipcRenderer.invoke(setTaskProjectChannel, scope, task, project),
  createProject: (scope, name) => ipcRenderer.invoke(createProjectChannel, scope, name),
  renameProject: (scope, project, name, basedOn) =>
    ipcRenderer.invoke(renameProjectChannel, scope, project, name, basedOn),
  setProjectColor: (scope, project, color) =>
    ipcRenderer.invoke(setProjectColorChannel, scope, project, color),
  archiveProject: (scope, project) => ipcRenderer.invoke(archiveProjectChannel, scope, project),
  restoreProject: (scope, project) => ipcRenderer.invoke(restoreProjectChannel, scope, project),
  setTaskLabel: (scope, task, label, given) =>
    ipcRenderer.invoke(setTaskLabelChannel, scope, task, label, given),
  createLabel: (scope, name) => ipcRenderer.invoke(createLabelChannel, scope, name),
  renameLabel: (scope, label, name, basedOn) =>
    ipcRenderer.invoke(renameLabelChannel, scope, label, name, basedOn),
  deleteLabel: (scope, label) => ipcRenderer.invoke(deleteLabelChannel, scope, label),
  undoDeleteLabel: (scope, deleted) => ipcRenderer.invoke(undoDeleteLabelChannel, scope, deleted),
  readDraft: (scope) => ipcRenderer.invoke(readDraftChannel, scope),
  saveDraft: (scope, draft) => ipcRenderer.invoke(saveDraftChannel, scope, draft),
  deleteDraft: (scope) => ipcRenderer.invoke(deleteDraftChannel, scope),
  createTaskFromDraft: (scope) => ipcRenderer.invoke(createTaskFromDraftChannel, scope),
  hasAssistant: () => ipcRenderer.invoke(hasAssistantChannel),
  readAccess: (scope) => ipcRenderer.invoke(readAccessChannel, scope),
  giveConsent: (scope, version) => ipcRenderer.invoke(giveConsentChannel, scope, version),
  withdrawConsent: (scope, deleteChats) =>
    ipcRenderer.invoke(withdrawConsentChannel, scope, deleteChats),
  listChats: (scope) => ipcRenderer.invoke(listChatsChannel, scope),
  deleteChat: (scope, chat) => ipcRenderer.invoke(deleteChatChannel, scope, chat),
  readChat: (scope, chat) => ipcRenderer.invoke(readChatChannel, scope, chat),
  startReply: (scope, chat, asked, listener) =>
    watchReply(startReplyChannel, [scope, chat, asked], listener),
  followReply: (scope, chat, reply, after, listener) =>
    watchReply(followReplyChannel, [scope, chat, reply, after], listener),
  stopReply: (scope, chat, reply) => ipcRenderer.invoke(stopReplyChannel, scope, chat, reply),
  openCalls: (scope, calls) => ipcRenderer.invoke(openCallsChannel, scope, calls),
  decideProposal: (scope, call, decision) =>
    ipcRenderer.invoke(decideProposalChannel, scope, call, decision),
  keepProposalTold: (scope, call, version) =>
    ipcRenderer.invoke(keepProposalToldChannel, scope, call, version),
  setUnsavedInput: (unsaved) => ipcRenderer.invoke(unsavedInputChannel, unsaved),
  onLeaveRequested: (listener) => onSignal(leaveRequestedChannel, listener),
  leaveAsked: () => ipcRenderer.invoke(leaveAskedChannel),
  answerLeave: (leave) => ipcRenderer.invoke(answerLeaveChannel, leave),
  openLink: (address) => ipcRenderer.invoke(openLinkChannel, address),
  reopenTasks: (scope) => ipcRenderer.invoke(reopenTasksChannel, scope),
  readViewState: (scope) => ipcRenderer.invoke(readViewStateChannel, scope),
  saveViewState: (scope, change) => ipcRenderer.invoke(saveViewStateChannel, scope, change),
  watchSession: (scope, listener) => watch(watchSessionChannel, [scope], listener),
  startSession: (scope, tool, occurrence, launch = null) =>
    ipcRenderer.invoke(startSessionChannel, scope, tool, occurrence, launch),
  adjustSession: (scope, session, minutes) =>
    ipcRenderer.invoke(adjustSessionChannel, scope, session, minutes),
  changeSession: (scope, session, action) =>
    ipcRenderer.invoke(changeSessionChannel, scope, session, action),
  saveSession: (scope) => ipcRenderer.invoke(saveSessionChannel, scope),
  watchProfile: (scope, listener) => watch(watchProfileChannel, [scope], listener),
  setProfileName: (scope, name, basedOn) =>
    ipcRenderer.invoke(setProfileNameChannel, scope, name, basedOn),
  readTheme: () => ipcRenderer.invoke(readThemeChannel),
  chooseTheme: (theme) => ipcRenderer.invoke(chooseThemeChannel, theme),
  onSettingsAsked(listener) {
    const stop = onSignal(settingsAskedChannel, listener)
    // The menu may have opened this window, which did not listen yet.
    ipcRenderer.invoke(takeSettingsAskChannel).then(
      (asked) => asked && listener(),
      () => {},
    )
    return stop
  },
  watchPomodoroSettings: (scope, listener) =>
    watch(watchPomodoroSettingsChannel, [scope], listener),
  resetCycle: (scope) => ipcRenderer.invoke(resetCycleChannel, scope),
  savePomodoroPlan: (scope, plan) => ipcRenderer.invoke(savePomodoroPlanChannel, scope, plan),
  setPomodoroPlan: (scope, task, plan, basedOn) =>
    ipcRenderer.invoke(setPomodoroPlanChannel, scope, task, plan, basedOn),
  watchTimeResults: (scope, filter, listener) =>
    watch(watchTimeResultsChannel, [scope, filter], listener),
  watchReport: (scope, request, listener) => watch(watchReportChannel, [scope, request], listener),
  watchResultsQueue: (scope, listener) => watch(watchResultsQueueChannel, [scope], listener),
  sendNow: (scope) => ipcRenderer.invoke(sendNowChannel, scope),
  onSystemResumed: (listener) => onSignal(systemResumedChannel, listener),
  readUnsentTaskChanges: () => ipcRenderer.invoke(unsentTaskChangesChannel),
  readGuestImport: (scope) => ipcRenderer.invoke(guestImportChannel, scope),
  leaveGuest: (scope) => ipcRenderer.invoke(leaveGuestChannel, scope),
  importGuest: (scope) => ipcRenderer.invoke(importGuestChannel, scope),
  signIn: (credentials) => ipcRenderer.invoke(signInChannel, credentials),
  register: (credentials) => ipcRenderer.invoke(registerChannel, credentials),
  resendConfirmationCode: (email) => ipcRenderer.invoke(resendConfirmationCodeChannel, email),
  confirmEmail: (entry) => ipcRenderer.invoke(confirmEmailChannel, entry),
  requestPasswordReset: (email) => ipcRenderer.invoke(requestPasswordResetChannel, email),
  resetPassword: (entry) => ipcRenderer.invoke(resetPasswordChannel, entry),
  signOut: () => ipcRenderer.invoke(signOutChannel),
  flushRevocations: () => ipcRenderer.invoke(flushRevocationsChannel),
  google: {
    start: (purpose) => ipcRenderer.invoke(googleChannels.start, purpose),
    cancel: () => ipcRenderer.invoke(googleChannels.cancel),
    onReturn(listener) {
      const take = () =>
        void ipcRenderer.invoke(googleChannels.takeReturn).then(
          (returned) => returned && listener(returned),
          () => {},
        )
      const stop = onSignal(googleChannels.returned, take)
      // The browser may have started Steady, or come back before this window listened.
      take()
      return stop
    },
    sendEmailCode: () => ipcRenderer.invoke(googleChannels.sendEmailCode),
    confirmEmail: (code) => ipcRenderer.invoke(googleChannels.confirmEmail, code),
    createAccount: () => ipcRenderer.invoke(googleChannels.createAccount),
    enter: () => ipcRenderer.invoke(googleChannels.enter),
    linkPending: () => ipcRenderer.invoke(googleChannels.linkPending),
    readMethods: () => ipcRenderer.invoke(googleChannels.readMethods),
    unlink: () => ipcRenderer.invoke(googleChannels.unlink),
    requestPasswordCode: (email) => ipcRenderer.invoke(googleChannels.requestPasswordCode, email),
    setPassword: (entry) => ipcRenderer.invoke(googleChannels.setPassword, entry),
  },
}

contextBridge.exposeInMainWorld('steady', api)
