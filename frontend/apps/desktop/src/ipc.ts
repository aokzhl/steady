import type { Account, Credentials } from '@steady/native-session'
import type { ProviderAnswer, ProviderPurpose } from '@steady/native-session/provider'
import type { GoogleSignInApi, SignInMethodsApi } from '@steady/stores'
import type {
  Access,
  Answered,
  AskedReply,
  ChatReading,
  FunctionCall,
  OpenedCall,
  PastChat,
  ProposalDecision,
  ReplyUpdate,
} from '@steady/stores/assistant-api'
import type {
  ActiveSession,
  BasedOn,
  DeletedLabel,
  FirstLoad,
  GuestImportStatus,
  MovedOccurrence,
  PomodoroPlan,
  PomodoroSettings,
  Profile,
  ProposalAnswer,
  TaskDetails,
  TaskDraft,
  ProjectColor,
  ReferredTask,
  SearchResults,
  SessionAction,
  SessionTool,
  SpaceRequest,
  SpaceSnapshot,
  TaskSearch,
  TaskLabel,
  TaskOccurrence,
  TaskPriority,
  TaskProject,
  TaskSchedule,
  Theme,
  ReportRequest,
  ResultsQueue,
  TimeReport,
  TimeResult,
  TimeResultsFilter,
  ViewState,
} from '@steady/task-sync'

export type { Account, Credentials } from '@steady/native-session'
export type { AskedReply, ChatReading, ReplyUpdate } from '@steady/stores/assistant-api'
export { newPasswordProblem } from '@steady/native-session'
export type {
  ActiveSession,
  BasedOn,
  CalendarGroup,
  CalendarView,
  DeletedLabel,
  DraftChild,
  FirstLoad,
  GuestImportStatus,
  ListFilter,
  MovedOccurrence,
  PomodoroPlan,
  PomodoroSettings,
  Profile,
  Repeat,
  RepeatKind,
  ScheduleRevisions,
  Period,
  TaskDetails,
  TaskDraft,
  ListContext,
  ListedRecord,
  ProjectColor,
  ProjectListItem,
  SearchResult,
  SearchResults,
  SessionAction,
  SessionTool,
  SpaceRequest,
  SpaceSnapshot,
  TaskSearch,
  TaskList,
  TaskLabel,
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
  TimeResultsFilter,
  ViewModule,
  ViewState,
} from '@steady/task-sync'

/** What «Внешний вид» offers. */
export { themes } from '@steady/task-sync/proposal'
export type { Theme }

export const accountContextChannel = 'account:context'
export const signInChannel = 'account:signIn'
export const registerChannel = 'account:register'
export const resendConfirmationCodeChannel = 'account:resendConfirmationCode'
export const confirmEmailChannel = 'account:confirmEmail'
export const requestPasswordResetChannel = 'account:requestPasswordReset'
export const resetPasswordChannel = 'account:resetPassword'
export const signOutChannel = 'account:signOut'
export const flushRevocationsChannel = 'account:flushRevocations'
/** The sign-in through Google and «Способы входа»; `returned` only signals, and the window takes what came. */
export const googleChannels = {
  start: 'google:start',
  cancel: 'google:cancel',
  returned: 'google:returned',
  takeReturn: 'google:takeReturn',
  sendEmailCode: 'google:sendEmailCode',
  confirmEmail: 'google:confirmEmail',
  createAccount: 'google:createAccount',
  enter: 'google:enter',
  linkPending: 'google:linkPending',
  readMethods: 'google:readMethods',
  unlink: 'google:unlink',
  requestPasswordCode: 'google:requestPasswordCode',
  setPassword: 'google:setPassword',
} as const
export const readThemeChannel = 'settings:readTheme'
export const chooseThemeChannel = 'settings:chooseTheme'
/** «Настройки…» of the app menu: main signals it, and a new window asks whether it opened for them. */
export const settingsAskedChannel = 'settings:asked'
export const takeSettingsAskChannel = 'settings:takeAsk'
export const watchProfileChannel = 'tasks:watchProfile'
export const setProfileNameChannel = 'tasks:setProfileName'
export const guestImportChannel = 'account:guestImport'
export const leaveGuestChannel = 'account:leaveGuest'
export const importGuestChannel = 'account:importGuest'
// Task channels take the scope of the account context; main opens the space of its guest or
// account and refuses a scope that is no longer current.
export const watchSpaceChannel = 'tasks:watchSpace'
export const searchTasksChannel = 'tasks:search'
export const watchSearchedChannel = 'tasks:watchSearched'
export const watchFirstLoadChannel = 'tasks:watchFirstLoad'
export const watchTaskChannel = 'tasks:watchTask'
export const watchReferredChannel = 'tasks:watchReferred'
export const unwatchTasksChannel = 'tasks:unwatch'
export const tasksChangedChannel = 'tasks:changed'
export const createTaskChannel = 'tasks:create'
export const addChildChannel = 'tasks:addChild'
export const undoTaskCreationChannel = 'tasks:undoCreation'
export const discardRefusedTaskChannel = 'tasks:discardRefused'
export const deleteTaskChannel = 'tasks:delete'
export const restoreTaskChannel = 'tasks:restore'
export const setTaskCompletedChannel = 'tasks:setCompleted'
export const setTaskScheduleChannel = 'tasks:setSchedule'
export const moveTaskChannel = 'tasks:move'
export const undoTaskMoveChannel = 'tasks:undoMove'
export const setTaskSkippedChannel = 'tasks:setSkipped'
export const renameTaskChannel = 'tasks:rename'
export const setTaskPriorityChannel = 'tasks:setPriority'
export const setTaskNoteChannel = 'tasks:setNote'
export const setTaskProjectChannel = 'tasks:setProject'
export const createProjectChannel = 'projects:create'
export const renameProjectChannel = 'projects:rename'
export const setProjectColorChannel = 'projects:setColor'
export const archiveProjectChannel = 'projects:archive'
export const restoreProjectChannel = 'projects:restore'
export const setTaskLabelChannel = 'tasks:setLabel'
export const createLabelChannel = 'labels:create'
export const renameLabelChannel = 'labels:rename'
export const deleteLabelChannel = 'labels:delete'
export const undoDeleteLabelChannel = 'labels:undoDelete'
export const readDraftChannel = 'tasks:readDraft'
export const saveDraftChannel = 'tasks:saveDraft'
export const deleteDraftChannel = 'tasks:deleteDraft'
export const createTaskFromDraftChannel = 'tasks:createFromDraft'
export const reopenTasksChannel = 'tasks:reopen'
export const readViewStateChannel = 'tasks:readViewState'
export const saveViewStateChannel = 'tasks:saveViewState'
export const watchSessionChannel = 'focus:watchSession'
export const startSessionChannel = 'focus:startSession'
export const changeSessionChannel = 'focus:changeSession'
export const adjustSessionChannel = 'focus:adjustSession'
export const saveSessionChannel = 'focus:saveSession'
export const savePomodoroPlanChannel = 'focus:savePomodoroPlan'
export const setPomodoroPlanChannel = 'tasks:setPomodoroPlan'
export const watchPomodoroSettingsChannel = 'focus:watchPomodoroSettings'
export const resetCycleChannel = 'focus:resetCycle'
export const watchTimeResultsChannel = 'focus:watchTimeResults'
export const watchReportChannel = 'focus:watchReport'
export const watchResultsQueueChannel = 'focus:watchResultsQueue'
export const sendNowChannel = 'focus:sendNow'
export const unsentTaskChangesChannel = 'account:unsentTaskChanges'
// The chat with the Assistant of the account of a scope. A guest has none.
export const hasAssistantChannel = 'assistant:has'
export const readAccessChannel = 'assistant:readAccess'
export const giveConsentChannel = 'assistant:giveConsent'
export const withdrawConsentChannel = 'assistant:withdrawConsent'
export const listChatsChannel = 'assistant:listChats'
export const deleteChatChannel = 'assistant:deleteChat'
export const readChatChannel = 'assistant:readChat'
export const startReplyChannel = 'assistant:startReply'
export const followReplyChannel = 'assistant:followReply'
export const stopReplyChannel = 'assistant:stopReply'
export const openCallsChannel = 'assistant:openCalls'
export const decideProposalChannel = 'assistant:decideProposal'
export const keepProposalToldChannel = 'assistant:keepProposalTold'
export const replyUpdateChannel = 'assistant:replyUpdate'
export const leaveReplyChannel = 'assistant:leaveReply'
// Main tells the window that the Mac woke up, so the current day is looked at anew.
export const systemResumedChannel = 'system:resumed'
// The window tells main whether it holds input that is not saved. While it does, main asks it
// before quitting or closing, and the window answers whether to leave.
export const unsavedInputChannel = 'window:unsavedInput'
export const leaveRequestedChannel = 'window:leaveRequested'
export const answerLeaveChannel = 'window:answerLeave'
export const leaveAskedChannel = 'window:leaveAsked'
export const openLinkChannel = 'window:openLink'

export type AccountContext =
  | { kind: 'guest'; scope: string }
  | { kind: 'signedIn'; account: Account; scope: string }
  /** sso closed the device session: the account keeps its local tasks until a new sign-in. */
  | { kind: 'signInRequired'; account: Account; scope: string }
  | { kind: 'unavailable'; account: Account | null; scope: string | null }

/** What sso answers to a request for a letter with a code, whether or not the email is known. */
export type CodeRequestOutcome =
  | { status: 'sent' }
  /** The email had a code less than a minute ago, or too many of them within an hour. */
  | { status: 'wait'; seconds: number }
  | { status: 'invalidEmail' }

/** A code from a letter with the password the account gets. */
export type CodeEntry = Credentials & { code: string }
export type CodeOutcome = 'accepted' | 'wrongCode' | 'tooManyAttempts'

/** What the browser has brought, and for what it was open. */
export type GoogleReturn = { purpose: ProviderPurpose; answer: ProviderAnswer }

export type GoogleApi = GoogleSignInApi &
  Omit<SignInMethodsApi, 'onSessionEnded'> & {
    /** Signs the device in to the account Google leads to; null if it has been given up. */
    enter(): Promise<Account | null>
    /** Also hears what the browser brought before the window was there. */
    onReturn(listener: (returned: GoogleReturn) => void): () => void
  }

/** The settings of one run of a pomodoro. */
export type PomodoroLaunch = {
  plan: PomodoroPlan
  /** «Запомнить параметры для этой задачи». */
  remember: boolean
  /** With `remember`, the revision the settings were opened with, as in `renameTask`. */
  basedOn: number
}

export interface DesktopApi {
  getAccountContext(): Promise<AccountContext>
  /**
   * Watches everything the open screens show of the guest's or the account's space of `scope`, as one
   * snapshot. `null` reports that it cannot be read; returns the unsubscribe function.
   */
  watchSpace(
    scope: string,
    request: SpaceRequest,
    listener: (snapshot: SpaceSnapshot | null) => void,
  ): () => void
  /** Finds tasks and subtasks of the space of `scope` by their title and note. */
  searchTasks(scope: string, search: TaskSearch): Promise<SearchResults>
  /** Calls `listener` after each change of what the search looks through, once it finds it. */
  watchSearched(scope: string, listener: () => void): () => void
  /** Watches whether the tasks of the account have reached this Mac, as `watchSpace`. */
  watchFirstLoad(scope: string, listener: (load: FirstLoad | null) => void): () => void
  /** Watches one occurrence for its details, null when there is none, as `watchSpace`. */
  watchTask(
    scope: string,
    occurrence: string,
    listener: (details: TaskDetails | null) => void,
  ): () => void
  /** Watches tasks by their references for a card of the Assistant, see `AssistantApi.watchTasks`. */
  watchReferred(
    scope: string,
    references: readonly string[],
    listener: (tasks: (ReferredTask | null)[] | null) => void,
  ): () => void
  /**
   * Closes the space of `scope` with its watches, so the next call opens its file anew, as after
   * it could not be read.
   */
  reopenTasks(scope: string): Promise<void>
  /** The place the user left the space of `scope` at. */
  readViewState(scope: string): Promise<ViewState>
  /** Keeps the named parts of the place in the space of `scope`, on this device only. */
  saveViewState(scope: string, change: Partial<ViewState>): Promise<void>
  /** Calls `listener` each time the Mac wakes up; returns the unsubscribe function. */
  onSystemResumed(listener: () => void): () => void
  /**
   * Creates a one-off task on `day`, or without a date with null, in the project `project` and with
   * the labels `labels`, or without them by default. It is listed at once; an account task is delivered later.
   */
  createTask(
    scope: string,
    input: {
      title: string
      day: string | null
      project?: string | null
      labels?: readonly string[]
    },
  ): Promise<TaskOccurrence>
  /** Adds a subtask to a task, by the id of the task; an invalid title is refused. */
  addChild(scope: string, parent: string, title: string): Promise<TaskOccurrence>
  /** Undoes the creation of a task, by the id of the task: nothing of it stays. */
  undoTaskCreation(scope: string, task: string): Promise<void>
  /** Removes a task whose creation the server refused from this Mac, by the id of the task. */
  discardRefusedTask(scope: string, task: string): Promise<void>
  /**
   * Moves a task to «Удалённые», by the id of the task. While the session is of it or of a subtask of it,
   * it is refused without `stopSession`, which saves the time and ends the session with it.
   */
  deleteTask(scope: string, task: string, stopSession: boolean): Promise<void>
  /** Brings a deleted task back to its lists as it was. */
  restoreTask(scope: string, task: string): Promise<void>
  /** Marks or unmarks a task occurrence; the live list shows it at once. */
  setTaskCompleted(scope: string, occurrence: string, completed: boolean): Promise<void>
  /** Skips an occurrence of a week, or takes the skip back; any other one is refused. */
  setTaskSkipped(scope: string, occurrence: string, skipped: boolean): Promise<void>
  /**
   * Plans a task occurrence for a day or without a date, with a time or without one; the live lists
   * show it at once. `basedOn` has the revisions the change began on, from `TaskDetails.revisions`.
   * With a repeat a one-off task becomes a series. A day moves an occurrence of a series alone, a time
   * and a repeat change the series from it on. The result is the occurrence to go on with if the lists
   * show this one no more.
   */
  setTaskSchedule(
    scope: string,
    occurrence: string,
    schedule: TaskSchedule,
    basedOn: BasedOn,
  ): Promise<TaskOccurrence | null>
  /**
   * Moves an occurrence from the day `from` the user sees it on to `to`, null for none, and changes nothing
   * else of it. The result is for `undoTaskMove`.
   */
  moveTask(
    scope: string,
    move: Pick<MovedOccurrence, 'occurrence' | 'from' | 'to'>,
  ): Promise<MovedOccurrence>
  /**
   * Returns an occurrence to the day it had before a move. The result is the occurrence to go
   * on with, as in `setTaskSchedule`.
   */
  undoTaskMove(scope: string, moved: MovedOccurrence): Promise<TaskOccurrence | null>
  /**
   * Changes the title of a task, by the id of the task; an invalid title is refused. `basedOn` is
   * the revision of the title the edit began on, from `TaskDetails.revisions`.
   */
  renameTask(scope: string, task: string, title: string, basedOn: number | undefined): Promise<void>
  /** Sets the priority of a task, by the id of the task, or clears it with null. */
  setTaskPriority(scope: string, task: string, priority: TaskPriority | null): Promise<void>
  /**
   * Changes the note of a task, by the id of the task, or removes it with null; `basedOn` as in
   * `renameTask`.
   */
  setTaskNote(
    scope: string,
    task: string,
    note: string | null,
    basedOn: number | undefined,
  ): Promise<void>
  /** Moves a task to a project, both by their ids, or to «Без проекта» with null. */
  setTaskProject(scope: string, task: string, project: string | null): Promise<void>
  /** Creates a project; an invalid name is refused. */
  createProject(scope: string, name: string): Promise<TaskProject>
  /** Changes the name of a project by its id; `basedOn` as in `renameTask`. */
  renameProject(
    scope: string,
    project: string,
    name: string,
    basedOn: number | undefined,
  ): Promise<void>
  /** Sets the colour of a project, or «Без цвета» with null. */
  setProjectColor(scope: string, project: string, color: ProjectColor | null): Promise<void>
  /** Moves a project to the archive with its tasks. */
  archiveProject(scope: string, project: string): Promise<void>
  /** Brings a project back from the archive as it was. */
  restoreProject(scope: string, project: string): Promise<void>
  /** Gives a task a label or takes it away, both by their ids; its other labels stay. */
  setTaskLabel(scope: string, task: string, label: string, given: boolean): Promise<void>
  /** Creates a label, or gives the one with this name; an invalid name is refused. */
  createLabel(scope: string, name: string): Promise<TaskLabel>
  /** Changes the name of a label by its id; `basedOn` as in `renameTask`. */
  renameLabel(
    scope: string,
    label: string,
    name: string,
    basedOn: number | undefined,
  ): Promise<void>
  /** Deletes a label by its id with its links; the result undoes it. */
  deleteLabel(scope: string, label: string): Promise<DeletedLabel>
  undoDeleteLabel(scope: string, deleted: DeletedLabel): Promise<void>
  /**
   * Watches the session of a time tool of the space of `scope`, `session` null without one; null reports
   * that it cannot be read. Its time is the one of the moment main sends it.
   */
  watchSession(
    scope: string,
    listener: (read: { session: ActiveSession | null } | null) => void,
  ): () => void
  /**
   * Starts a tool for an occurrence, or without a task with null; refused while the space has a
   * session. A pomodoro goes by the settings of the task, or by the ones of `launch`, which its
   * `remember` also gives the task.
   */
  startSession(
    scope: string,
    tool: SessionTool,
    occurrence: string | null,
    launch?: PomodoroLaunch | null,
  ): Promise<void>
  /** Changes what is left of the work interval of the session by whole minutes, 20 at most. */
  adjustSession(scope: string, session: string, minutes: number): Promise<void>
  /**
   * Carries out an action on the session with the id `session`; one that has ended stays as it is. What
   * cannot be written leaves the session on a pause, `unsaved`.
   */
  changeSession(scope: string, session: string, action: SessionAction): Promise<void>
  /** Writes the session that is `unsaved`. */
  saveSession(scope: string): Promise<void>
  /** Watches the profile of the space; null reports that it cannot be read. */
  watchProfile(scope: string, listener: (profile: Profile | null) => void): () => void
  /** Names it, or takes the name away with an empty one; `basedOn` as in `renameTask`. */
  setProfileName(scope: string, name: string, basedOn: number | undefined): Promise<void>
  /** The theme of this Mac, one for the guest and every account. */
  readTheme(): Promise<Theme>
  /** Keeps the theme and shows it at once; fails without a change. */
  chooseTheme(theme: Theme): Promise<void>
  /** Calls `listener` when «Настройки…» of the app menu is chosen. */
  onSettingsAsked(listener: () => void): () => void
  /** Watches the settings of the next pomodoros with the count towards the long break. */
  watchPomodoroSettings(
    scope: string,
    listener: (settings: PomodoroSettings | null) => void,
  ): () => void
  /** Counts the full pomodoros towards the long break anew. */
  resetCycle(scope: string): Promise<void>
  /** Changes the general settings, for the next pomodoros of this Mac. */
  savePomodoroPlan(scope: string, plan: PomodoroPlan): Promise<void>
  /**
   * Gives a task pomodoro settings of its own, by the id of the task, or takes them away with null;
   * `basedOn` as in `renameTask`.
   */
  setPomodoroPlan(
    scope: string,
    task: string,
    plan: PomodoroPlan | null,
    basedOn: number | undefined,
  ): Promise<void>
  /** Watches the results of the time tools of `filter`, the last ones first; null reports a failure. */
  watchTimeResults(
    scope: string,
    filter: TimeResultsFilter,
    listener: (results: TimeResult[] | null) => void,
  ): () => void
  /** Watches «Отчёт» of a period; null reports a failure. */
  watchReport(
    scope: string,
    request: ReportRequest,
    listener: (report: TimeReport | null) => void,
  ): () => void
  /** Watches what the results of the account wait for, nothing for a guest; null reports a failure. */
  watchResultsQueue(scope: string, listener: (queue: ResultsQueue | null) => void): () => void
  /** «Повторить»: tries to send what waits at once. */
  sendNow(scope: string): Promise<void>
  /** The unfinished «Новая задача» of the space of `scope`, null without one. */
  readDraft(scope: string): Promise<TaskDraft | null>
  saveDraft(scope: string, draft: TaskDraft): Promise<void>
  deleteDraft(scope: string): Promise<void>
  /** Creates the task of the saved draft and removes the draft at once, or fails with neither. */
  createTaskFromDraft(scope: string): Promise<TaskOccurrence>
  /** Whether this build knows where the Assistant is. */
  hasAssistant(): Promise<boolean>
  /** Whether the account of `scope` is in the beta and has consented, with the text to consent to. */
  readAccess(scope: string): Promise<Answered<Access>>
  /** Consents to the text of the version that was shown. */
  giveConsent(scope: string, version: string): Promise<Answered<Access>>
  /** Takes the consent back: nothing is sent from then on. Deletes all chats if asked to. */
  withdrawConsent(scope: string, deleteChats: boolean): Promise<Answered<null>>
  /** The chats of the account, the last used first. */
  listChats(scope: string): Promise<Answered<PastChat[]>>
  /** Deletes a chat for all devices. */
  deleteChat(scope: string, chat: string): Promise<Answered<null>>
  /** Reads a chat of the account of `scope` as the service keeps it. */
  readChat(scope: string, chat: string): Promise<ChatReading>
  /**
   * Asks for a reply and listens to its events until the returned function, which leaves the reply going on.
   * Main neither repeats a lost connection nor leaves out what came before: the store does.
   */
  startReply(
    scope: string,
    chat: string,
    asked: AskedReply,
    listener: (update: ReplyUpdate) => void,
  ): () => void
  /** Listens to the events of a reply after the number `after`, as `startReply`. */
  followReply(
    scope: string,
    chat: string,
    reply: string,
    after: number,
    listener: (update: ReplyUpdate) => void,
  ): () => void
  /** «Стоп»: ends a reply in the service; true once it has heard, also of a reply it does not know. */
  stopReply(scope: string, chat: string, reply: string): Promise<boolean>
  /** Carries out the functions the model has called with the tasks of `scope`, or tells what they propose. */
  openCalls(scope: string, calls: readonly FunctionCall[]): Promise<OpenedCall[]>
  /** Carries out what the person has decided about a call that proposes a change. */
  decideProposal(
    scope: string,
    call: FunctionCall,
    decision: ProposalDecision,
  ): Promise<ProposalAnswer>
  /** Keeps that the service has heard of the decision `version` about a call. */
  keepProposalTold(scope: string, call: FunctionCall, version: number): Promise<void>
  /** Tells whether the window holds input that quitting or closing it would lose. */
  setUnsavedInput(unsaved: boolean): Promise<void>
  /**
   * Calls `listener` when the user quits or closes the window that holds unsaved input; the app
   * waits for `answerLeave`. Returns the unsubscribe function.
   */
  onLeaveRequested(listener: () => void): () => void
  /** The window asks the user before the app quits: it has to be there, also if it was closed. */
  leaveAsked(): Promise<void>
  /** Leaves as the user asked, or stays. */
  answerLeave(leave: boolean): Promise<void>
  /** Opens the web or mail address of a link in a note outside Steady. */
  openLink(address: string): Promise<void>
  /**
   * Task changes of the signed-in or lapsed account that Focus has not accepted yet. Sign-out
   * leaves them on this device until the next sign-in to that account; 0 for a guest.
   */
  readUnsentTaskChanges(): Promise<number>
  /**
   * What the guest has for the account of `scope`, and a move into it that has not ended, which goes on
   * without asking again; null for nothing of both.
   */
  readGuestImport(scope: string): Promise<GuestImportStatus | null>
  /**
   * Moves it into the account and out of the guest, which the user agreed to. After a failure it can be repeated
   * and doubles nothing; the guest keeps what the account has not taken.
   */
  importGuest(scope: string): Promise<void>
  /** Leaves the data with the guest after a move that failed: it does not go on by itself then. */
  leaveGuest(scope: string): Promise<void>
  /** Null refuses the email or the password. */
  signIn(credentials: Credentials): Promise<Account | 'emailNotConfirmed' | null>
  /**
   * Sends a code to a new email. Like the other requests for a code it rejects when the letter could
   * not be sent.
   */
  register(credentials: Credentials): Promise<CodeRequestOutcome>
  resendConfirmationCode(email: string): Promise<CodeRequestOutcome>
  /** Finishes a registration; the sign-in follows on its own. */
  confirmEmail(entry: CodeEntry): Promise<CodeOutcome>
  requestPasswordReset(email: string): Promise<CodeRequestOutcome>
  /** Sets the new password and closes every session of the account; the sign-in follows. */
  resetPassword(entry: CodeEntry): Promise<CodeOutcome>
  signOut(): Promise<void>
  flushRevocations(): Promise<void>
  google: GoogleApi
}
