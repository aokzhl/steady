import { Command, compareOpened, OpenedTask } from '@steady/stores'
import type {
  ActiveSession,
  BasedOn,
  MovedOccurrence,
  PomodoroPlan,
  ScheduleRevisions,
  TaskDetails,
  TaskLabel,
  TaskOccurrence,
  TaskParent,
  TaskPriority,
  TaskSchedule,
} from '@steady/task-sync'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import type { SubtaskKeeper } from '@steady/task-sync/subtask-keeper'
import { asListItem, isArchived, isDeleted } from '@steady/task-sync/task-list'
import { moveOf } from '@steady/task-sync/task-schedule'
import { titleProblem } from '@steady/task-sync/task-title'
import { isSessionOf, sessionTitle } from '@steady/task-sync/time-session'
import {
  compareStructural,
  computed,
  computedStruct,
  makeObservable,
  observable,
  observableRef,
  reaction,
  runInAction,
} from 'mobx'
import {
  AccessibilityInfo,
  Alert as SystemDialog,
  AppState,
  Keyboard,
  type TextInputInstance,
} from 'react-native'
import { LabelPicker } from '@/modules/labels'
import type { PhoneStore } from '@/modules/space'
import { tasksFor, watchSpace } from '@/modules/task-space'
import { type NoteEditor, TaskNote } from '@/modules/task-note'
import { createMovingRows } from '@/shared/lib/moving-rows'
import type { NoticeStore } from '@/shared/lib/notice-store'
import { assertDone } from '../../commons/model/assert-done'
import type { RowCommands } from '../../commons/model/row-commands'
import { TypedSubtask } from '../../commons/model/subtasks'
import { TitleEdit, titleWriteFailed, type TitledTask } from './title-edit'

const notSaved = 'Не удалось сохранить задачу. Повторите попытку.'
// Why nothing the user typed can be kept, as once another device took the task away.
const projectArchived = 'Проект задачи в архиве. Восстановите его, чтобы сохранить.'
const deletedElsewhere = (parent: TaskParent | null) =>
  parent === null
    ? 'Задача удалена на другом устройстве.'
    : parent.deletedAt === null
      ? 'Подзадача удалена на другом устройстве.'
      : `Задача «${parent.title}» удалена на другом устройстве.`

/** What the details need of the open space. */
export type DetailsSpace = {
  readonly owner: string
  readonly stores: PhoneStore
  readonly notice: NoticeStore
  /** Counts the openings of its file: what watches it by itself begins anew with each. */
  readonly opening: number
  readonly subtaskTitles: SubtaskKeeper
  /** How many details are open, one over another. */
  readonly depth: number
  /** Reads the details of a sheet, unless another one is over it, until the returned stop is called. */
  readDetails(sheet: OpenSheet): () => void
  readonly tellMoved: (moved: MovedOccurrence, onGoOn: (next: TaskOccurrence) => void) => void
  readonly tellDeleted: (task: Pick<TaskOccurrence, 'taskId' | 'parent'>) => void
  /** Gives up what is typed for a task that is gone for good, by its `taskId`. */
  forget(taskId: string): void
  /** Brings a project back from the archive; tells whether it is written. */
  readonly restoreProject: (id: string) => Promise<boolean>
}

/** Details on screen, as far as the space deals with them. */
export type OpenSheet = Pick<TaskSheet, 'id' | 'depth' | 'task' | 'leave'>

/** What opened a sheet, and hears where the user goes from it. */
export type SheetOwner = {
  close: (sheet: TaskSheet) => void
  /** Goes to the task of a subtask once its own details are closed. */
  openParent: (parent: TaskParent) => void
  /** Goes on to `next`, another task, once these details are closed. */
  leave: (next: () => void) => void
  /** Goes on with the occurrence `next` where the lists have `from` no more, both by their ids. */
  goOn: (from: string, next: string) => void
}

/** What only the details have of a task. */
type OwnDetails = Pick<
  TaskDetails,
  'note' | 'pomodoroPlan' | 'parentPlan' | 'deliveries' | 'revisions'
>

type SheetProps = {
  /** The occurrence the details are of. */
  id: string
  space: DetailsSpace
  /** The marks and the restorations, which its rows share. */
  commands: RowCommands
  owner: SheetOwner
  /** Keeps the details open wherever the task is listed, as the ones opened from its subtask. */
  isHeld?: boolean
  /** Whether the tasks that opened it still have it. */
  isListed: () => boolean
  /** The task as they have it, until its details are read. */
  first: OpenedTask | null
}

/** The part of the editor of the note the sheet itself needs. */
type Editor = Pick<NoteEditor, 'leave' | 'abandon' | 'begin'>
const noEditor: Editor = { leave: async () => true, abandon() {}, begin() {} }

let sheets = 0

const titled = (sheet: TaskSheet): TitledTask => ({
  get title() {
    return sheet.occurrence.task.title
  },
  get titleRevision() {
    return sheet.titleRevision
  },
  get blocked() {
    return sheet.blocked
  },
  rename: (title, basedOn) => sheet.occurrence.task.rename(title, basedOn),
})

/**
 * The open details of an occurrence: its records as the space has them, what is typed over them and not
 * kept yet, and the commands. One while the sheet is open, whatever changes: each field reads its own part
 * and is drawn with it alone.
 */
export class TaskSheet {
  /** Another sheet has another one, also of the same task. */
  readonly key = ++sheets
  /** The lists may go on with another occurrence of the task, and the details with them. */
  id: string
  readonly space: DetailsSpace
  readonly commands: SheetProps['commands']
  readonly owner: SheetOwner
  /** How many details are under these. */
  readonly depth: number
  private readonly isHeld: boolean
  /** What was read of it last: the space reads the details of a subtask over these instead of them. */
  private last: { details: OwnDetails | null; task: OpenedTask | null } | null = null
  private readonly first: OpenedTask | null
  /** The task as it was last: the sheet still shows it as it goes away. */
  private shown: OpenedTask | null
  private readonly isListedThere: () => boolean

  /** «Расписание» is open over it. */
  isScheduling = false
  /** The details of a subtask that are open over these. */
  child: TaskSheet | null = null
  /**
   * The user restored or moved the task here, or opened its subtask once it left the list, so it
   * stays open wherever it is listed now.
   */
  private isKept: boolean
  /** The settings of its pomodoro are open over it. */
  private isConfiguring = false
  private isEditingNote = false
  private editor = noEditor
  /** «Удалить задачу» comes to the place of «Удалить подзадачу» as the details of a subtask close. */
  readonly buttons = createMovingRows()
  /** The task and the subtasks whose marks are being written, by the ids of the occurrences. */
  private readonly marking = new Set<string>()

  readonly titleField: { current: TextInputInstance | null } = { current: null }
  readonly subtaskField: { current: TextInputInstance | null } = { current: null }
  readonly title: TitleEdit
  readonly picker: LabelPicker
  private ownNote: TaskNote | null = null
  private ownSubtask: TypedSubtask | null = null

  readonly priority: Command<TaskPriority | null>
  readonly project: Command<string | null>
  readonly label: Command<{ label: string; given: boolean }>
  /** Gives the task pomodoro settings of its own, or with null none. */
  readonly plan: Command<{ plan: PomodoroPlan | null; basedOn: number | undefined }>
  /** Moves the task to «Удалённые», with true though it or a subtask of it has the session. */
  readonly remove: Command<boolean>
  /** Removes a task whose creation Focus refused from this device for good. */
  readonly discard: Command

  constructor({ id, space, commands, owner, isHeld = false, isListed, first }: SheetProps) {
    const { stores } = space
    const { tasks } = stores
    this.id = id
    this.space = space
    this.commands = commands
    this.owner = owner
    this.depth = space.depth
    this.isHeld = isHeld
    this.isKept = isHeld
    this.isListedThere = isListed
    this.first = first
    this.shown = first
    makeObservable<this, 'last' | 'isKept' | 'isConfiguring' | 'isEditingNote' | 'isLive'>(this, {
      ...{ id: observable, last: observableRef, isKept: observable, isScheduling: observable },
      ...{ child: observableRef, isConfiguring: observable, isEditingNote: observable },
      ...{ isLive: computed, isListed: computed, isGone: computed, isLeft: computed },
      ...{ details: computed, hasDetails: computed, ownPlan: computedStruct },
      // Its fields read the occurrence, which stays the same as subtasks come and go.
      ...{ task: computed({ equals: compareOpened }), occurrence: computed, taskId: computed },
      ...{ parent: computedStruct, blocked: computed, isRefused: computed },
      ...{ isDeleted: computed, isArchived: computed, deliveries: computedStruct },
      ...{ titleRevision: computed, scheduleRevisions: computedStruct },
    })
    // The one that is there as the command begins: the details may go on with another record.
    const record = () => this.occurrence.task
    this.title = new TitleEdit(titled(this))
    this.picker = new LabelPicker(stores.labels, (label: TaskLabel, given) => {
      // The list of a label loses the task without it, and its details stay.
      this.keep()
      void this.label.run({ label: label.id, given })
    })
    // One choice may go over another that is still being written.
    const overlaps = { overlaps: true }
    this.priority = new Command(
      async (value) => assertDone(tasks, 'priority', await record().setPriority(value)),
      overlaps,
    )
    this.project = new Command(
      async (value) => assertDone(tasks, 'project', await record().setProject(value)),
      overlaps,
    )
    this.label = new Command(
      async ({ label, given }) =>
        assertDone(tasks, 'labels', await record().setLabel(label, given)),
      overlaps,
    )
    this.plan = new Command(
      ({ plan, basedOn }) => tasksFor(space.owner).setPomodoroPlan(this.taskId, plan, basedOn),
      overlaps,
    )
    this.remove = new Command(async (stopSession) =>
      assertDone(tasks, 'delete', await record().delete(stopSession)),
    )
    this.discard = new Command(async () => assertDone(tasks, 'delete', await record().discard()))
  }

  // What the space has.

  /** Whether the space reads these details now, and not the ones of a subtask over them. */
  private get isLive() {
    return this.space.stores.tasks.detailsOf === this.id
  }
  private get isRead() {
    return this.isLive || this.last !== null
  }
  /** What only the details have of the task; null until they are read. */
  get details(): OwnDetails | null {
    return this.isLive ? this.space.stores.tasks.details : (this.last?.details ?? null)
  }
  get hasDetails() {
    return this.details !== null
  }
  /** The settings of its pomodoro with their revision. */
  get ownPlan() {
    if (!this.details) return null
    const { pomodoroPlan, parentPlan, revisions } = this.details
    return { plan: pomodoroPlan, parentPlan, basedOn: revisions.pomodoroPlan }
  }
  /** The task as its details read it, until then as the list has it; null once it is gone. */
  get task(): OpenedTask | null {
    if (this.isLive) return this.space.stores.tasks.openedDetails
    if (this.last) return this.last.task
    return this.isListed ? this.first : null
  }
  /** The same, and once it is gone as it was last. */
  get opened(): OpenedTask {
    const { task } = this
    if (task) this.shown = task
    return this.shown!
  }
  get occurrence() {
    return this.opened.occurrence
  }
  get taskId() {
    return this.opened.taskId
  }
  get parent() {
    return this.occurrence.parent
  }
  get today() {
    return this.space.stores.today
  }

  /** Whether the tasks that opened the details still have the task. */
  get isListed() {
    return this.isListedThere()
  }
  /** Nothing is left to show. Held details wait until they are read: the list may not have come yet. */
  get isGone() {
    return this.task === null && !(this.isHeld && !this.isRead)
  }
  /** Whether they close by themselves, as their task left the list and nothing holds them. */
  get isLeft() {
    if (this.isListed || this.isKept || this.isGone) return false
    const isUnsaved =
      this.title.isUnsaved ||
      this.isEditingNote ||
      this.note.status !== 'saved' ||
      this.picker.unsaved !== null ||
      this.subtask.isUnsaved
    const isUnder =
      this.isScheduling || this.picker.isOpen || this.child !== null || this.isConfiguring
    return !isUnsaved && !isUnder
  }

  get isDeleted() {
    return isDeleted(this.occurrence)
  }
  get isArchived() {
    return isArchived(this.occurrence.task)
  }
  /** Why the task takes no changes; null when it does. */
  get blocked() {
    if (this.isDeleted) return deletedElsewhere(this.parent)
    return this.isArchived ? projectArchived : null
  }
  get deliveries() {
    return this.details?.deliveries ?? null
  }
  /** Focus refused the task itself, so its title, note and priority stay and only this device has it. */
  get isRefused() {
    return this.deliveries !== null && awaitsChoice(this.deliveries.title)
  }
  // A revision belongs to the value it was listed with, not to one the user has just changed.
  get titleRevision() {
    const { listed, title } = this.occurrence.task
    return listed.title === title ? this.details?.revisions.title : undefined
  }
  get scheduleRevisions(): ScheduleRevisions | undefined {
    const { listed, scheduledOn, plannedTime } = this.occurrence
    if (!this.details || listed.scheduledOn !== scheduledOn || listed.plannedTime !== plannedTime)
      return undefined
    const { schedule, recurrence } = this.details.revisions
    return { schedule, recurrence }
  }

  // What is typed for the task lives with the task, which is known once it was read.

  get note() {
    return (this.ownNote ??= new TaskNote(this.space.owner, this.taskId))
  }
  /** What is typed for its next subtask. */
  get subtask() {
    return (this.ownSubtask ??= new TypedSubtask(this.space.subtaskTitles, this.taskId))
  }

  // What the user does.

  /** Keeps the details open wherever the task is listed now. */
  private keep() {
    runInAction(() => (this.isKept = true))
  }
  goOn(id: string) {
    runInAction(() => (this.id = id))
  }
  attachEditor(editor: Editor) {
    this.editor = editor
  }
  setEditingNote(isEditing: boolean) {
    runInAction(() => (this.isEditingNote = isEditing))
  }
  setConfiguring(isConfiguring: boolean) {
    runInAction(() => (this.isConfiguring = isConfiguring))
  }

  /** Another control of the details is used, so the user is done with the title and the note. */
  readonly leaveFields = () => {
    void this.title.save()
    void this.editor.leave()
    Keyboard.dismiss()
  }

  readonly openSchedule = () => {
    this.leaveFields()
    runInAction(() => (this.isScheduling = true))
  }
  readonly closeSchedule = () => {
    // «Удалить задачу» is under «Готово».
    this.buttons.moved()
    runInAction(() => (this.isScheduling = false))
  }
  /**
   * Writes the day, the time and the repeat, chosen over `basedOn`; tells why they could not be, or null.
   */
  readonly saveSchedule = async (schedule: TaskSchedule, basedOn: BasedOn) => {
    const { occurrence, owner, space } = this
    const { id, series, scheduledOn } = occurrence
    const move = moveOf(occurrence, schedule.day)
    this.keep()
    const saved = await occurrence.setSchedule(schedule, basedOn)
    if (!saved) {
      const problem = space.stores.tasks.problem('schedule')
      return problem?.id === id && problem.refused ? problem.text : notSaved
    }
    // A new series may leave this one out of the lists.
    if (saved.next) owner.goOn(id, saved.next.id)
    // A one-off task that begins to repeat was not moved.
    if ((series !== null || !schedule.repeat) && schedule.day !== scheduledOn)
      space.tellMoved(move, (next) => owner.goOn(id, next.id))
    return null
  }
  readonly moveToProject = (project: string | null) => {
    // The list of the previous project loses the task, and its details stay.
    this.keep()
    void this.project.run(project)
  }
  /** Keeps a plan chosen over the revision `basedOn`; rejects if it could not be, which the details tell. */
  readonly savePlan = async (plan: PomodoroPlan | null, basedOn: number) => {
    if (!(await this.plan.run({ plan, basedOn }))) throw new Error('The plan is not saved')
  }

  readonly toggleMark = async () => {
    this.leaveFields()
    const { id, completed } = this.occurrence
    await this.mark(id, !completed)
  }
  /** Marks the task or a subtask of it, or takes the mark back. */
  readonly mark = async (id: string, completed: boolean) => {
    // A second press while it is being written is the same mark.
    if (this.marking.has(id)) return
    this.marking.add(id)
    await this.commands.complete.run({ id, completed })
    this.marking.delete(id)
  }
  /** Skips the week or takes the skip back; the details stay to tell it, wherever the week is listed. */
  readonly toggleSkip = () => {
    const { id, skipped } = this.occurrence
    this.leaveFields()
    this.keep()
    // «Вернуть» comes to the place of «Пропустить», and the other way round.
    void this.buttons.run(async () => {
      if (!(await this.commands.skip.run({ id, skipped: !skipped }))) return false
      AccessibilityInfo.announceForAccessibilityWithOptions(
        skipped ? 'Пропуск снят' : 'Пропущено',
        { queue: true },
      )
      return true
    })
  }

  readonly openChild = (id: string) => {
    const occurrence = this.opened.subtasks.find((subtask) => subtask.id === id)
    if (!occurrence) return
    this.leaveFields()
    // Only something not kept yet holds such details, and they would close with the subtask.
    if (!this.isListed) this.keep()
    const child = new TaskSheet({
      ...{ id, space: this.space, commands: this.commands },
      owner: {
        close: (sheet) => {
          this.buttons.moved()
          // Another subtask may be open by the time this one is deleted.
          if (this.child === sheet) this.closeChild()
        },
        openParent: () => this.closeChild(),
        leave: (next) => {
          this.closeChild()
          void this.leave(next)
        },
        goOn() {},
      },
      // The subtask itself may tell that it is deleted before its task is read anew.
      isListed: () =>
        (this.isListed || this.isKept) &&
        !isDeleted(occurrence) &&
        this.opened.subtasks.some((subtask) => subtask.id === id),
      first: new OpenedTask({ occurrence }),
    })
    runInAction(() => (this.child = child))
  }
  private closeChild() {
    runInAction(() => (this.child = null))
  }

  /** Deletes the task, or asks first what cannot be taken back. */
  readonly askToDelete = (session: ActiveSession | null) => {
    if (!this.buttons.still()) return
    if (this.isRefused) this.askToDiscard()
    else if (session && isSessionOf(session, this.taskId)) this.askToStop(sessionTitle(session))
    else void this.moveToDeleted(false)
  }
  /**
   * Deletes the task once its typed title and note are kept; one that cannot be, or was typed on
   * meanwhile, is left to the user.
   */
  private async moveToDeleted(stopSession: boolean) {
    const { title, note, subtask } = this
    if (!(await this.editor.leave())) return
    if ((await title.save()) !== null) return this.titleField.current?.focus()
    // Its field tells why the subtask could not be added.
    if (!(await subtask.add())) return
    if (!(await note.save()) || title.isUnsaved) return
    const { taskId, parent } = this
    if (!(await this.remove.run(stopSession))) return
    this.owner.close(this)
    this.space.tellDeleted({ taskId, parent })
  }
  /** The session of the task, or of a subtask of it, stops with the task, so the user is asked first. */
  private askToStop(title: string) {
    SystemDialog.alert(
      `Остановить сессию и удалить ${this.parent ? 'подзадачу' : 'задачу'}?`,
      `Идёт сессия: ${title}. Учтённое время сохранится в истории фокуса.`,
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Остановить и удалить',
          style: 'destructive',
          onPress: () => void this.moveToDeleted(true),
        },
      ],
      { cancelable: true },
    )
  }
  /** A task only this device has cannot be brought back, so the user is asked first. */
  private askToDiscard() {
    const discard = async () => {
      const { taskId } = this
      if (await this.discard.run()) this.space.forget(taskId)
    }
    SystemDialog.alert(
      `Удалить ${this.parent ? 'подзадачу' : 'задачу'} с этого устройства?`,
      'Сервер её не принял, восстановить будет нельзя.',
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Удалить', style: 'destructive', onPress: () => void discard() },
      ],
      { cancelable: true },
    )
  }

  /**
   * Brings a deleted task back, and with `project` also its project from the archive, then keeps
   * what was typed before; true once they are restored.
   */
  readonly bringBack = async ({ project = false } = {}) => {
    const { parent, taskId, isDeleted: wasDeleted, isArchived: wasArchived, occurrence } = this
    const { restore } = this.commands
    this.keep()
    // The sheet tells about what could not be restored.
    if (parent !== null && parent.deletedAt !== null && !(await restore.run(parent.taskId)))
      return false
    // Without a deletion of its own the subtask is back with its task, and this changes nothing.
    if (wasDeleted && !(await restore.run(taskId))) return false
    const { projectId } = occurrence.task
    if (project && wasArchived && !(await this.space.restoreProject(projectId!))) return false
    await this.title.save()
    await this.note.save()
    await this.subtask.add()
    return true
  }

  /**
   * Closes the details once the typed title, note and subtask are kept or given up, then goes on to
   * `next`. They stay open for what the user typed while these were being written.
   */
  readonly close = async (next: () => void = () => this.owner.close(this)): Promise<void> => {
    const { title, note, subtask } = this
    if (!(await this.editor.leave()))
      return this.askToGiveUp(
        'Заметка не сохранена',
        'Не удалось получить заметку из редактора. Повторите попытку.',
        () => {
          this.editor.abandon()
          note.discard()
        },
        null,
        next,
      )
    const problem = await title.save()
    if (problem !== null && problem === this.blocked)
      return this.askAboutBlocked('Название не сохранено', problem, title.discard, next)
    if (problem !== null)
      return this.askToGiveUp(
        'Название не сохранено',
        problem,
        title.discard,
        // The same invalid title would fail again: the user corrects it first.
        problem === titleWriteFailed ? null : () => this.titleField.current?.focus(),
        next,
      )
    if (!(await note.save())) {
      if (this.blocked !== null)
        return this.askAboutBlocked('Заметка не сохранена', this.blocked, note.discard, next)
      const wrong = note.problem
      return this.askToGiveUp(
        'Заметка не сохранена',
        wrong ?? 'Не удалось сохранить заметку. Повторите попытку.',
        note.discard,
        wrong === null ? null : () => this.editor.begin(),
        next,
      )
    }
    if (!(await subtask.add())) {
      if (this.blocked !== null)
        return this.askAboutBlocked('Подзадача не добавлена', this.blocked, subtask.discard, next)
      return this.askToGiveUp(
        'Подзадача не добавлена',
        subtask.problem ?? '',
        subtask.discard,
        titleProblem(subtask.text) === null ? null : () => this.subtaskField.current?.focus(),
        next,
      )
    }
    if (!title.isUnsaved && note.status === 'saved') next()
  }
  /** Closes the details as `close` does, and what they are over with them, then goes on to `next`. */
  readonly leave = (next: () => void) => this.close(() => this.owner.leave(next))
  /** Leaving what was typed for a task another device took away. */
  private askAboutBlocked(title: string, reason: string, discard: () => void, next: () => void) {
    SystemDialog.alert(
      title,
      reason,
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Не сохранять',
          style: 'destructive',
          onPress: () => {
            discard()
            void this.close(next)
          },
        },
        {
          text: this.isArchived ? 'Восстановить проект' : 'Восстановить',
          onPress: () =>
            void this.bringBack({ project: true }).then((back) =>
              back ? this.close(next) : undefined,
            ),
        },
      ],
      { cancelable: true },
    )
  }
  /** Asks about what could not be kept: to give it up and go on to `next`, or to try again or `correct` it. */
  private askToGiveUp(
    title: string,
    problem: string,
    discard: () => void,
    correct: (() => void) | null,
    next: () => void,
  ) {
    SystemDialog.alert(
      title,
      problem,
      [
        {
          text: 'Отменить правку',
          style: 'destructive',
          onPress: () => {
            discard()
            void this.close(next)
          },
        },
        { text: 'Повторить', onPress: () => (correct ? correct() : void this.close(next)) },
      ],
      { cancelable: true },
    )
  }

  // What it follows while it is on screen.

  /** Reads the details until the returned stop is called. */
  start() {
    const { tasks } = this.space.stores
    let unfollow = () => {}
    const stops = [
      this.space.readDetails(this),
      // Another device may change the task under its open subtask. A file opened anew is watched anew.
      reaction(
        () => (this.child ? { id: this.id, opening: this.space.opening } : null),
        (isUnder) => {
          unfollow()
          unfollow = isUnder ? this.followUnder() : () => {}
        },
        { equals: compareStructural },
      ),
      () => unfollow(),
      reaction(
        () => (this.isLive ? { details: tasks.details, task: tasks.openedDetails } : null),
        (read) => read && runInAction(() => (this.last = read)),
        { fireImmediately: true },
      ),
    ]
    return () => stops.forEach((stop) => stop())
  }
  /** Reads the task by itself, while the space reads the details over it, until the returned stop is called. */
  private followUnder() {
    const { owner, stores } = this.space
    const show = (read: TaskDetails | null) => {
      const task = read && stores.tasks.openedItem(asListItem('all', stores.today, read))
      runInAction(() => (this.last = { details: read, task }))
    }
    return watchSpace(
      owner,
      (space, onError) => space.watchTask(this.id, show, onError),
      // What was read last stays, and the space tells that the file cannot be read.
      () => {},
    )
  }
  /** Follows its task, once it is known, until the returned stop is called, which saves its note. */
  startEditing() {
    const { note, subtask, title } = this
    const app = AppState.addEventListener('change', (state) => {
      // The system may unload the app there.
      if (state !== 'active') void title.save()
    })
    const stops = [
      reaction(
        () => {
          const { details, parent } = this
          if (!details) return null
          return {
            note: details.note,
            revision: details.revisions.note,
            parent: parent?.taskId ?? null,
          }
        },
        (stored) => stored && note.receive(stored),
        { equals: compareStructural, fireImmediately: true },
      ),
      // Another device took the task away: its note can only be read, and what is open over it goes for
      // good, also once the task takes changes again.
      reaction(
        () =>
          this.blocked !== null && (this.isScheduling || this.picker.isOpen || this.isEditingNote),
        (isOver) => {
          if (!isOver) return
          runInAction(() => (this.isScheduling = false))
          this.picker.interrupt()
          void this.editor.leave()
        },
        { fireImmediately: true },
      ),
      note.start(),
      subtask.start(),
      () => app.remove(),
    ]
    return () => stops.forEach((stop) => stop())
  }
}
