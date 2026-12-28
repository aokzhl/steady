// Runs in the page in place of the preload: main with a space of `__size` tasks in memory. The steps
// drive it through `__main`, and `__main.calls` has every command the renderer sent.
;(() => {
  const size = window.__size
  // Both renderers get the same ids.
  let ids = 0
  crypto.randomUUID = () => 'id-' + ++ids
  // A notice stays until the next one: which step it goes away in would depend on the speed of the Mac.
  const noticeTime = 5500
  const { setTimeout: later } = window
  window.setTimeout = (run, delay, ...rest) =>
    later(run, delay === noticeTime ? 2 ** 30 : delay, ...rest)
  // So does the countdown to the next letter with a code.
  const { setInterval: each } = window
  window.setInterval = (run, delay, ...rest) => each(run, delay === 1000 ? 2 ** 30 : delay, ...rest)
  const moment = '2026-12-24T10:00:00.000Z'
  const day = new Date().toLocaleDateString('sv')
  const local = { state: 'local' }
  const revisions = { title: 1, schedule: 1, recurrence: 1, note: 1, pomodoroPlan: 1 }
  const fields = [
    ...['title', 'priority', 'note', 'project', 'schedule', 'recurrence', 'pomodoro_plan'],
    ...['deleted', 'completed', 'labels'],
  ]
  const plan = {
    ...{ work: 25, shortBreak: 5, longBreak: 15, intervals: 4, longBreakAfter: 4 },
    ...{ autoBreak: false, autoNext: false },
  }

  const main = (window.__main = {
    calls: [],
    /** The commands that fail: a name or several, or `true` for each one. */
    fails: null,
    /** The words of the refusal, else the failure is of the disk. */
    refusal: null,
    /** How long a command takes, in ms. */
    delay: 0,
    sync: () => emit(),
    change(change) {
      change(data)
      emit()
    },
    /** The same without telling the renderer. */
    prepare: (change) => change(data),
    leave: () => leaving.forEach((ask) => ask()),
    /** «Настройки…» of the app menu. */
    askSettings: () => settingsAsked.forEach((ask) => ask()),
    /** The Mac wakes up. */
    resume: () => resumed.forEach((listener) => listener()),
    /** How many times at once each part of main was followed, at most. */
    followed: {},
    /** How long the search takes for a query, in ms. */
    searchDelays: {},
  })
  const leaving = new Set()
  const settingsAsked = new Set()
  const resumed = new Set()

  const task = (id, more) => ({
    ...{ id, title: id, priority: null, project: null, labels: [], parent: null, note: null },
    ...{ deletedAt: null, revision: 1 },
    ...more,
  })
  const data = {
    projects: [
      { id: 'p1', name: 'Дом', color: null, archived: false, createdAt: '2026-01-01' },
      { id: 'p2', name: 'Работа', color: 'rose', archived: false, createdAt: '2026-01-02' },
      { id: 'p3', name: 'Старый', color: null, archived: true, createdAt: '2026-01-03' },
    ],
    labels: [
      { id: 'l1', name: 'срочно', color: null, createdAt: '2026-01-01' },
      { id: 'l2', name: 'дома', color: null, createdAt: '2026-01-02' },
    ],
    tasks: Array.from({ length: size }, (_, index) =>
      task('t' + index, {
        title: 'Задача ' + index,
        priority: index % 3 ? null : 'high',
        project: index % 2 ? 'p1' : index % 5 ? null : 'p2',
        labels: index % 4 ? [] : ['l1'],
      }),
    ),
    marks: {},
    session: null,
    draft: null,
    unreadable: false,
    settings: { plan, cycle: 2 },
    profile: { name: null, delivery: local, revision: 1 },
    theme: 'light',
    account: null,
    /** The emails whose code was accepted. */
    confirmed: [],
    unsent: 0,
  }
  data.tasks.push(
    task('s1', { title: 'Подзадача А', project: 'p1', parent: 't1' }),
    task('s2', { title: 'Подзадача Б', project: 'p1', parent: 't1' }),
    task('old', { title: 'Старая задача', project: 'p3', note: 'Из архива' }),
  )
  data.tasks.forEach(({ id }, index) => {
    data.marks['o-' + id] = { completed: false, scheduledOn: index % 10 ? null : day, time: null }
  })
  /** The day some days after today, which is in the same grid of the month unless that is told. */
  const dayIn = (count) => {
    const date = new Date(day + 'T12:00')
    date.setDate(date.getDate() + count)
    return date.toLocaleDateString('sv')
  }
  // The month around today: `__main.near` and `far` are on screen with it whatever day it is.
  const side = Number(day.slice(8)) < 15 ? 1 : -1
  Object.assign(main, { today: day, near: dayIn(side * 2), far: dayIn(side * 4) })
  if (window.__flow === 'calendar') {
    const monday = dayIn(-((new Date(day + 'T12:00').getDay() + 6) % 7))
    data.tasks.push(task('week', { title: 'Итоги недели', project: 'p1', monday }))
    data.marks['o-week'] = { completed: false, scheduledOn: null, time: null }
    ;['t3', 't5', 't1'].forEach((id, index) => {
      data.marks['o-' + id] = { completed: false, scheduledOn: main.near, time: 540 + index * 30 }
    })
    main.outside = dayIn(side * 9)
  }

  const find = (id) => data.tasks.find((one) => one.id === id)
  function itemOf(one) {
    const id = 'o-' + one.id
    const mark = data.marks[id]
    const project = data.projects.find((own) => own.id === one.project) ?? null
    const children = data.tasks
      .filter(({ parent, deletedAt }) => parent === one.id && !deletedAt)
      .map(itemOf)
    const parent = one.parent && find(one.parent)
    return {
      ...{ id, taskId: one.id, title: one.title, priority: one.priority, project },
      labels: data.labels.filter((label) => one.labels.includes(label.id)),
      ...{ completed: mark.completed, completedAt: mark.completed ? moment : null },
      ...{ skipped: mark.skipped ?? false },
      ...{ scheduledOn: mark.scheduledOn, plannedTime: mark.time },
      ...{ deletedAt: one.deletedAt, delivery: local, ended: null },
      series: one.monday
        ? {
            ...{ task: one.id, period: 'week', on: one.monday },
            rule: [{ from: one.monday, repeat: { kind: 'weekly' }, time: null }],
          }
        : null,
      parent: parent
        ? {
            ...{ id: 'o-' + parent.id, taskId: parent.id, title: parent.title },
            ...{ completed: data.marks['o-' + parent.id].completed, deletedAt: parent.deletedAt },
          }
        : null,
      children,
      progress: children.length
        ? { done: children.filter(({ completed }) => completed).length, total: children.length }
        : null,
      group: { kind: 'project', project: project?.id ?? null },
      ...{ contextOnly: false, keptForChildren: false },
    }
  }
  const isListed = {
    deleted: (item) => item.deletedAt !== null,
    completed: (item) => item.completed,
    all: (item) => !item.completed,
    inbox: (item) => !item.completed && !item.project,
    today: (item) => !item.completed && item.scheduledOn === day,
    next7: (item) => !item.completed && item.scheduledOn === day,
    tomorrow: () => false,
  }
  function inList(list, item) {
    if ((item.deletedAt !== null) !== (list === 'deleted')) return false
    if (typeof list === 'string') return item.project?.archived ? false : isListed[list](item)
    if (item.completed) return false
    if (list.project) return item.project?.id === list.project
    return !item.project?.archived && item.labels.some(({ id }) => id === list.label)
  }
  const all = () => data.tasks.filter(({ parent }) => !parent).map(itemOf)
  const listOf = (list, filter) =>
    all().filter(
      (item) =>
        inList(list, item) &&
        (!filter?.labels?.length ||
          filter.labels.every((id) => item.labels.some((label) => label.id === id))),
    )
  function countsOf() {
    const items = all()
    const count = (list) => items.filter((item) => inList(list, item)).length
    const next7 = count('today')
    return { all: count('all'), today: next7, tomorrow: 0, next7, inbox: count('inbox') }
  }
  const projectsOf = () =>
    data.projects.map((project) => ({
      ...project,
      open: listOf({ project: project.id }).length,
      ...{ delivery: local, revisions: { name: 1 } },
    }))
  const labelsOf = () =>
    data.labels.map((label) => ({ ...label, delivery: local, revisions: { name: 1 } }))
  function detailsOf(id) {
    const one = data.tasks.find((own) => 'o-' + own.id === id)
    if (!one) return null
    return {
      ...itemOf(one),
      ...{ note: one.note, pomodoroPlan: one.plan ?? null, parentPlan: null },
      deliveries: Object.fromEntries(
        fields.map((field) => [field, one.sending === field ? { state: 'pending' } : local]),
      ),
      revisions: { ...revisions, title: one.revision, pomodoroPlan: one.planRevision ?? 1 },
    }
  }
  const byTime = (a, b) =>
    a.scheduledOn.localeCompare(b.scheduledOn) || (a.plannedTime ?? 1440) - (b.plannedTime ?? 1440)
  function periodOf() {
    const items = all().filter(({ deletedAt, project }) => !deletedAt && !project?.archived)
    return {
      planned: items.filter(({ scheduledOn }) => scheduledOn).sort(byTime),
      undated: items.filter(
        ({ scheduledOn, completed, series }) => !scheduledOn && !completed && !series,
      ),
      week: items.filter(
        ({ scheduledOn, completed, skipped, series }) =>
          !scheduledOn && !completed && !skipped && series,
      ),
    }
  }
  function snapshotOf({ list, period, occurrence }) {
    const tasks = new Map()
    const occurrences = new Map()
    function place(item) {
      const { title, priority, project, labels, children, progress, ...own } = item
      const { group, contextOnly, keptForChildren, ...record } = own
      tasks.set(item.taskId, {
        ...{ id: item.taskId, title, priority, projectId: project?.id ?? null },
        labelIds: labels.map(({ id }) => id),
      })
      occurrences.set(item.id, record)
      const row = { id: item.id, group, progress, contextOnly, keptForChildren }
      return { ...row, children: children.map(place) }
    }
    const all = list && listOf(list.list, list.filter)
    const isDone = list && (list.list === 'completed' || list.filter.period === 'completed')
    const rows = all && all.slice(0, isDone ? list.most : undefined).map(place)
    const shown = period && periodOf()
    const calendar = shown && {
      planned: shown.planned.map(place),
      undated: shown.undated.map(place),
      week: shown.week.map(place),
    }
    const open = occurrence && detailsOf(occurrence)
    let details = null
    if (open) {
      const { note, pomodoroPlan, parentPlan, deliveries, revisions, ...item } = open
      const subtasks = place(item).children
      const own = { note, pomodoroPlan, parentPlan, deliveries, revisions }
      details = { id: open.id, ...own, subtasks }
    }
    return {
      ...{ projects: projectsOf(), labels: labelsOf() },
      ...{ tasks: [...tasks.values()], occurrences: [...occurrences.values()] },
      hasMore: (rows?.length ?? 0) < (all?.length ?? 0) && isDone,
      ...{ list: rows, calendar, details, counts: countsOf(), empty: false },
    }
  }

  const watches = new Set()
  /** Follows what `read` gives, with the arguments of the watch before its listener. */
  const watch =
    (read, { isLive = true } = {}) =>
    (...args) => {
      const listener = args.find((argument) => typeof argument === 'function')
      const own = {
        isLive,
        send: () =>
          watches.has(own) && listener(data.unreadable ? null : structuredClone(read(...args))),
      }
      watches.add(own)
      setTimeout(own.send, 3)
      return () => watches.delete(own)
    }
  const once = (read) => watch(read, { isLive: false })
  function emit() {
    for (const own of watches) if (own.isLive) setTimeout(own.send, 5)
  }

  const tell = (argument) =>
    typeof argument === 'object' ? JSON.stringify(argument) : String(argument)
  const command =
    (name, change) =>
    async (_scope, ...args) => {
      main.calls.push([name, ...args.map(tell)].join(' '))
      if (main.delay) await new Promise((resolve) => setTimeout(resolve, main.delay))
      if (main.fails === true || [main.fails].flat().includes(name))
        throw new Error(main.refusal ?? 'disk')
      const result = change(...args)
      emit()
      return result === undefined ? undefined : structuredClone(result)
    }
  /** The same for a command of the account, which has no scope. */
  const accountCommand = (name, change) => {
    const run = command(name, change)
    return (...args) => run(null, ...args)
  }
  const letter = () => ({ status: 'sent' })
  function takeCode({ email, code }) {
    if (code !== '222222') return 'wrongCode'
    data.confirmed.push(email)
    return 'accepted'
  }
  /** A command of the session: what cannot be written leaves it on a pause, `unsaved`. */
  const sessionCommand = (name, change) => {
    const run = command(name, (...args) => {
      if (data.session) data.session = { ...data.session, unsaved: false }
      change(...args)
    })
    return (...args) =>
      run(...args).catch((error) => {
        if (data.session) data.session = { ...data.session, running: false, unsaved: true }
        emit()
        throw error
      })
  }
  const editTask = (id, change) => Object.assign(find(id), change)
  const editMark = (id, change) => (data.marks[id] = { ...data.marks[id], ...change })
  function editNamed(id, change) {
    for (const one of [...data.projects, ...data.labels])
      if (one.id === id) Object.assign(one, change)
  }
  function addTask(more, scheduledOn = null, time = null) {
    const id = 'n' + data.tasks.length
    data.tasks.push(task(id, more))
    data.marks['o-' + id] = { completed: false, scheduledOn, time }
    return itemOf(find(id))
  }
  const sessionOf = (tool, occurrence, launch) => {
    const one = occurrence && find(occurrence.slice(2))
    const plan = launch?.plan ?? one?.plan ?? data.settings.plan
    const pomodoro = {
      ...{ stage: 'work', waiting: false, interval: 1, plan, leftMs: plan.work * 60_000 },
      ...{ last: false, adjustment: 5 },
    }
    return {
      ...{ id: 'session', tool, parent: null, project: one?.project ?? null },
      owner: one ? { task: one.id, occurrence } : null,
      ...{ title: one?.title ?? null, running: false, activeMs: 60_000, unsaved: false },
      pomodoro: tool === 'pomodoro' ? pomodoro : null,
    }
  }
  let deletedLabels = null

  const place = {
    ...{
      module: window.__module ?? 'tasks',
      list: 'all',
      filter: { period: 'all', labels: [], match: 'any' },
    },
    ...{ occurrence: 'o-t0', sidebarHidden: false, detailsHidden: false, expanded: [] },
    calendar: { month: null, day: null, completed: false, folded: [] },
    focusTool: 'pomodoro',
    report: {
      ...{ period: 'week', day: null, view: 'summary', group: 'tasks', tool: null },
      ...{ project: null, labels: [], match: 'any' },
    },
  }
  const bridge = {
    getAccountContext: async () => {
      const { account } = data
      if (window.__flow === 'noSpace') return { kind: 'unavailable', account: null, scope: null }
      if (!account) return { kind: 'guest', scope: 'guest' }
      const { kind = 'signedIn', ...own } = account
      return { kind, account: own, scope: own.id }
    },
    signIn: accountCommand('signIn', ({ email, password }) => {
      if (password === 'не тот') return null
      if (email.startsWith('new') && !data.confirmed.includes(email)) return 'emailNotConfirmed'
      data.account = { id: 'account-' + email, email }
      return data.account
    }),
    signOut: accountCommand('signOut', () => void (data.account = null)),
    register: accountCommand('register', ({ email }) =>
      email.startsWith('often') ? { status: 'wait', seconds: 600 } : letter(),
    ),
    resendConfirmationCode: accountCommand('resend', letter),
    requestPasswordReset: accountCommand('reset', letter),
    confirmEmail: accountCommand('confirm', takeCode),
    resetPassword: accountCommand('newPassword', takeCode),
    readViewState: async () => structuredClone(place),
    saveViewState: async (_scope, change) => {
      const next = JSON.stringify({ ...place, ...change })
      // The same place saved once more changes nothing.
      if (next === JSON.stringify(place)) return
      Object.assign(place, change)
      main.calls.push('place ' + tell(change))
    },
    readDraft: async () => {
      if (main.fails === 'readDraft') throw new Error('disk')
      return structuredClone(data.draft)
    },
    saveDraft: command('saveDraft', (draft) => void (data.draft = structuredClone(draft))),
    deleteDraft: command('deleteDraft', () => void (data.draft = null)),
    createTaskFromDraft: command('createFromDraft', () => {
      const { title, priority, note, project, labels, day, plannedTime, children } = data.draft
      const { taskId } = addTask({ title, priority, note, project, labels }, day, plannedTime)
      for (const { title, note, labels } of children)
        addTask({ title, note, labels, project, parent: taskId }, day)
      data.draft = null
      return itemOf(find(taskId))
    }),
    readTheme: async () => data.theme,
    chooseTheme: accountCommand('theme', (theme) => void (data.theme = theme)),
    onSystemResumed(listener) {
      resumed.add(listener)
      return () => resumed.delete(listener)
    },
    onSettingsAsked(ask) {
      settingsAsked.add(ask)
      return () => settingsAsked.delete(ask)
    },
    readGuestImport: async () => null,
    readUnsentTaskChanges: async () => data.unsent,
    reopenTasks: command('reopen', () => {}),
    setUnsavedInput: async (isUnsaved) => void main.calls.push('unsaved ' + isUnsaved),
    onLeaveRequested(ask) {
      leaving.add(ask)
      return () => leaving.delete(ask)
    },
    answerLeave: async (leave) => void main.calls.push('leave ' + leave),
    searchTasks: async (_scope, { query, everywhere, list }) => {
      const delay = main.searchDelays[query]
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
      if (main.fails === 'search') throw new Error('disk')
      const found = data.tasks.filter(
        (one) =>
          !one.deletedAt &&
          one.title.toLowerCase().includes(query.toLowerCase()) &&
          // The search of the other flow goes by its own list.
          (window.__flow !== 'search' || everywhere || inList(list, itemOf(one))),
      )
      const results = found.slice(0, 50).map((one) => {
        const item = itemOf(one)
        const opens = item.project?.archived ? { project: item.project.id } : null
        return { item, opens }
      })
      return structuredClone({ results, total: found.length })
    },
    watchSpace: watch((_scope, request) => snapshotOf(request)),
    watchTaskList: watch((_scope, list, _day, _listener, filter) => listOf(list, filter)),
    watchTaskCounts: watch(countsOf),
    watchProjects: watch(projectsOf),
    watchLabels: watch(labelsOf),
    watchTasksEmpty: watch(() => false),
    watchTask: watch((_scope, id) => detailsOf(id)),
    watchPeriod: watch(periodOf),
    watchSession: watch(() => ({ session: data.session })),
    watchFirstLoad: once(() => 'loaded'),
    watchTimeResults: once(() => []),
    watchPomodoroSettings: watch(() => data.settings),
    watchReport: once(() => null),
    watchProfile: watch(() => data.profile),
    watchResultsQueue: once(() => null),
    watchSearched(_scope, listener) {
      const own = { isLive: true, send: () => watches.has(own) && listener() }
      watches.add(own)
      return () => watches.delete(own)
    },
    startSession: command('startSession', (tool, occurrence, launch) => {
      data.session = sessionOf(tool, occurrence, launch)
    }),
    changeSession: sessionCommand('changeSession', (_id, action) => {
      if (action === 'stop') data.session = null
      else data.session = { ...data.session, running: action === 'resume' }
    }),
    adjustSession: sessionCommand('adjustSession', (_id, minutes) => {
      const { pomodoro } = data.session
      const leftMs = pomodoro.leftMs + minutes * 60_000
      data.session = {
        ...data.session,
        pomodoro: { ...pomodoro, leftMs, adjustment: minutes },
      }
    }),
    saveSession: sessionCommand('saveSession', () => {}),
    savePomodoroPlan: command('savePlan', (plan) => {
      data.settings = { ...data.settings, plan }
    }),
    resetCycle: command('resetCycle', () => void (data.settings = { ...data.settings, cycle: 0 })),
    setPomodoroPlan: command('taskPlan', (id, plan) => {
      editTask(id, { plan, planRevision: (find(id).planRevision ?? 1) + 1 })
    }),
    setProfileName: command('profileName', (name) => {
      const { revision } = data.profile
      data.profile = { ...data.profile, name: name.trim() || null, revision: revision + 1 }
    }),
    setTaskSkipped: command('skip', (id, skipped) => {
      editMark(id, { skipped, completed: false })
    }),
    setTaskCompleted: command('mark', (id, completed) => {
      editMark(id, { completed, skipped: false })
    }),
    renameTask: command('rename', (id, title) => {
      editTask(id, { title, revision: find(id).revision + 1 })
    }),
    // As in an account, where a change is on its way to Focus for a while.
    setTaskPriority: command('priority', (id, priority) => {
      editTask(id, { priority, sending: 'priority' })
    }),
    setTaskProject: command('project', (id, project) => void editTask(id, { project })),
    setTaskNote: command('note', (id, note) => void editTask(id, { note })),
    setTaskLabel: command('label', (id, label, given) => {
      const others = find(id).labels.filter((own) => own !== label)
      editTask(id, { labels: given ? [...others, label] : others })
    }),
    setTaskSchedule: command('schedule', (id, { day, plannedTime }) => {
      editMark(id, { scheduledOn: day, time: plannedTime })
      return null
    }),
    moveTask: command('move', (move) => {
      editMark(move.occurrence, { scheduledOn: move.to })
      return move
    }),
    undoTaskMove: command('undoMove', (move) => {
      editMark(move.occurrence, { scheduledOn: move.from })
      return null
    }),
    addChild: command('addChild', (parent, title) => {
      const { project } = find(parent)
      return addTask({ title, project, parent })
    }),
    deleteTask: command('delete', (id, stopSession) => {
      editTask(id, { deletedAt: moment })
      if (stopSession) data.session = null
    }),
    restoreTask: command('restore', (id) => void editTask(id, { deletedAt: null })),
    createTask: command('create', ({ title, day, project, labels }) =>
      addTask({ title, project, labels: [...labels] }, day),
    ),
    undoTaskCreation: command('undoCreate', (id) => {
      data.tasks = data.tasks.filter((one) => one.id !== id && one.parent !== id)
    }),
    setProjectColor: command('color', (id, color) => editNamed(id, { color })),
    renameProject: command('renameProject', (id, name) => editNamed(id, { name })),
    archiveProject: command('archive', (id) => editNamed(id, { archived: true })),
    restoreProject: command('restoreProject', (id) => editNamed(id, { archived: false })),
    createProject: command('newProject', (name) => {
      data.projects.push({ id: 'p9', name, color: null, archived: false, createdAt: '2026-02-01' })
      return data.projects.at(-1)
    }),
    createLabel: command('newLabel', (name) => {
      data.labels.push({ id: 'l9', name, color: null, createdAt: '2026-02-01' })
      return data.labels.at(-1)
    }),
    renameLabel: command('renameLabel', (id, name) => editNamed(id, { name })),
    deleteLabel: command('deleteLabel', (id) => {
      deletedLabels = data.labels
      data.labels = data.labels.filter((label) => label.id !== id)
      return { label: id, tasks: [] }
    }),
    undoDeleteLabel: command('undoLabel', () => void (data.labels = deletedLabels)),
  }
  const followedNow = {}
  /** Counts who follows a part of main at the same time. */
  const counted =
    (name, follow) =>
    (...args) => {
      followedNow[name] = (followedNow[name] ?? 0) + 1
      main.followed[name] = Math.max(main.followed[name] ?? 0, followedNow[name])
      const stop = follow(...args)
      return () => {
        followedNow[name] -= 1
        stop()
      }
    }
  for (const [name, follow] of Object.entries(bridge))
    if (name.startsWith('watch')) bridge[name] = counted(name, follow)
  // What no step needs answers nothing.
  window.steady = new Proxy(bridge, {
    get: (known, name) =>
      known[name] ?? (/^(on|watch)/.test(String(name)) ? () => () => {} : async () => null),
  })
})()
