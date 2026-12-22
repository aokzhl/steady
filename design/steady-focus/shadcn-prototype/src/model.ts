import { addDays, addMonths, differenceInCalendarDays, differenceInCalendarMonths, endOfMonth, format, isValid, parseISO, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";

export const today = new Date(2026, 10, 20);
export const todayKey = keyOf(today);
// The MVP labels in menu order (spec #3, decision 2): the codes keep their colour tokens, the
// labels go by rank from «Самый высокий» down (#151).
export const priorities = [
  ["none", "Без приоритета", "var(--muted-foreground)"],
  ["critical", "Самый высокий", "var(--priority-critical)"],
  ["urgent", "Высокий", "var(--priority-urgent)"],
  ["high", "Средний", "var(--priority-high)"],
  ["medium", "Низкий", "var(--priority-medium)"],
  ["low", "Самый низкий", "var(--priority-low)"],
] as const;
// The optional project colour is a `project-*` token or none (#158).
export const projectPalette = [
  ["project-studio", "Синий"], ["project-personal", "Зелёный"], ["project-learning", "Коричневый"],
  ["project-violet", "Фиолетовый"], ["project-rose", "Розовый"], ["project-teal", "Бирюзовый"], ["project-amber", "Жёлтый"],
] as const;
export type Project = { id: string; name: string; color: string | null; archived?: boolean };
export const demoProjects: Project[] = [
  { id: "studio", name: "Студия", color: "project-studio" },
  { id: "personal", name: "Личное", color: "project-personal" },
  { id: "learning", name: "Обучение", color: "project-learning" },
];
export const demoLabels = ["дизайн", "важное", "чтение"];
// The live catalog: App keeps these arrays in step with its stored projects and labels, so that
// plain functions such as scopeName read the current names.
export const projects: Project[] = [...demoProjects];
export const tags: string[] = [...demoLabels];
export function syncCatalog(nextProjects: Project[], nextLabels: string[]) {
  projects.splice(0, projects.length, ...nextProjects);
  tags.splice(0, tags.length, ...nextLabels);
}
export const activeProjects = () => projects.filter(project => !project.archived);
export const isArchived = (project: string) => !!projects.find(item => item.id === project)?.archived;
export function projectColor(project: string) {
  const color = projects.find(item => item.id === project)?.color;
  return color ? `var(--${color})` : undefined;
}
export type Priority = (typeof priorities)[number][0];
// The MVP kinds (#164, #167) are none, daily, weekdays, days (chosen weekdays) and week (once a
// week on any day); the other kinds stay for the earlier prototype data.
export type Repeat = "none" | "daily" | "weekly" | "monthly" | "yearly" | "weekdays" | "custom" | "days" | "week";
export type RepeatUnit = "days" | "weeks" | "months" | "years";
export type Schedule = {
  date: string;
  time: string;
  repeat: Repeat;
  step: number;
  unit: RepeatUnit;
  weekdays: number[];
  dates: string[];
  customMode: "interval" | "dates";
  monthMode: "day" | "last" | "weekday";
  ending: "never" | "date" | "count";
  until: string;
  limit: number;
};
export type Task = {
  id: string;
  title: string;
  project: string;
  priority: Priority;
  tags: string[];
  schedule: Schedule;
  note: string;
  // One level of children (#161): they take the project and the schedule of the parent and keep
  // their own labels and note.
  subtasks: Subtask[];
  done: boolean;
  completedDates: string[];
  // When each completion was checked, by occurrence date ("" for a one-off task), and when the
  // task went to «Удалённые»: «Выполненные» and «Удалённые» list the newest first (Q3 (#136)).
  checkedAt?: Record<string, number>;
  deletedAt?: number;
  // A weekly series (#167): the occurrence of a week is keyed by its Monday, may get a day of that
  // week, and may be skipped.
  weekDays?: Record<string, string>;
  skipped?: string[];
  pomodoro?: PomodoroPlan;
  deleted: boolean;
};

export type Subtask = { id: string; title: string; done: boolean; tags?: string[]; note?: string; pomodoro?: PomodoroPlan };

export const repeatLabels: Record<Repeat, string> = {
  none: "Не повторять", daily: "Каждый день", weekly: "Каждую неделю",
  monthly: "Каждый месяц", yearly: "Каждый год", weekdays: "По будням", custom: "Свой повтор",
  days: "По дням недели", week: "Раз в неделю",
};
export const mvpRepeats: Repeat[] = ["none", "daily", "weekdays", "days", "week"];
export const emptySchedule = (): Schedule => ({
  date: "", time: "", repeat: "none", step: 1, unit: "weeks", weekdays: [], dates: [],
  customMode: "interval", monthMode: "day", ending: "never", until: "", limit: 5,
});
export const newTask = (title = ""): Task => ({
  id: crypto.randomUUID(), title, project: "", priority: "none", tags: [],
  schedule: emptySchedule(), note: "", subtasks: [], done: false, completedDates: [], deleted: false,
});

function demoMoment(hours: number, minutes: number) {
  return new Date(today.getFullYear(), today.getMonth(), today.getDate(), hours, minutes).getTime();
}

function demo(id: string, title: string, project: string, offset: number | null, priority: Priority, extra: Partial<Task> = {}): Task {
  return {
    ...newTask(title), id, project, priority,
    schedule: { ...emptySchedule(), date: offset === null ? "" : keyOf(addDays(today, offset)) }, ...extra,
  };
}

export const demoTasks = [
  demo("landing", "Подготовить первый экран лендинга", "studio", 0, "high", {
    tags: ["дизайн"],
    schedule: { ...emptySchedule(), date: todayKey, time: "13:00" },
    note: "Собрать **две версии** первого экрана для ревью в понедельник.\n- Проверить заголовок и ==контраст==\n- Посмотреть вид на узком экране\nБриф: [макет лендинга](https://example.com/landing)",
    subtasks: [
      { id: "references", title: "Подобрать референсы", done: true },
      { id: "draft", title: "Собрать черновик", done: false, tags: ["важное"], note: "Две версии лендинга: **светлая** и тёмная." },
      { id: "review", title: "Отправить на ревью", done: false },
    ],
  }),
  demo("interviews", "Собрать выводы из интервью", "studio", 0, "medium", { tags: ["важное", "дизайн"] }),
  demo("assets", "Обновить библиотеку иконок", "studio", 3, "low", { tags: ["дизайн", "важное", "чтение"] }),
  demo("review-ui", "Провести дизайн-ревью", "studio", 1, "none"),
  demo("doctor", "Записаться на осмотр", "personal", 0, "medium"),
  demo("shopping", "Составить список покупок", "personal", 2, "none"),
  demo("book", "Прочитать главу про дизайн-системы", "learning", 0, "none", { tags: ["чтение"] }),
  demo("notes", "Разобрать заметки с курса", "learning", 4, "none", { tags: ["чтение"] }),
  demo("idea", "Записать идеи для следующей недели", "", null, "none"),
  demo("research", "Разобрать ответы анкеты", "studio", -4, "none"),
  demo("walk", "Прогулка перед работой", "personal", -3, "none", {
    schedule: { ...emptySchedule(), date: keyOf(addDays(today, -3)), repeat: "weekdays" },
  }),
  demo("course", "Посмотреть лекцию", "learning", -2, "low"),
  demo("hand-off", "Отправить прототип команде", "studio", -1, "high"),
  demo("email", "Ответить на письмо команды", "studio", 0, "none", { done: true, checkedAt: { "": demoMoment(9, 40) } }),
  demo("folder", "Перенести старую папку", "personal", -1, "none", { deleted: true, deletedAt: demoMoment(9, 10) }),
  // Once a week on any day (#167, #169): the series started on Monday, this week has no day yet.
  demo("week-review", "Подвести итоги недели", "studio", -4, "none", {
    schedule: { ...emptySchedule(), date: keyOf(addDays(today, -4)), repeat: "week" },
  }),
  demo("week-call", "Позвонить родителям", "personal", -4, "none", {
    schedule: { ...emptySchedule(), date: keyOf(addDays(today, -4)), repeat: "week" },
  }),
];

export const weekOf = (date: Date) => keyOf(startOfWeek(date, { weekStartsOn: 1 }));
export const thisWeek = weekOf(today);
export const isWeekly = (task: Task) => task.schedule.repeat === "week";
export const weekDayOf = (task: Task, week: string) => task.weekDays?.[week] ?? "";
export const skippedAt = (task: Task, date: string) => isWeekly(task) && !!task.skipped?.includes(date);
export function weekLabel(week: string) {
  const monday = dateOf(week) ?? today;
  return week === thisWeek ? "Эта неделя" : `Неделя ${format(monday, "d", { locale: ru })}–${format(addDays(monday, 6), "d MMM", { locale: ru })}`;
}
export function skipPatch(task: Task, week: string, skip: boolean): Partial<Task> {
  const skipped = (task.skipped ?? []).filter(day => day !== week);
  return { skipped: skip ? [...skipped, week] : skipped, completedDates: skip ? task.completedDates.filter(day => day !== week) : task.completedDates };
}

export function keyOf(date: Date) {
  return format(date, "yyyy-MM-dd");
}

export function dateOf(value: string) {
  const date = value ? parseISO(value) : null;
  return date && isValid(date) ? date : undefined;
}

// Manual date entry of «Расписание» (#156): ДД.ММ.ГГГГ, ДД.ММ for the nearest such day from today
// on, or ISO ГГГГ-ММ-ДД. Anything else is undefined, and the picker shows an error.
export function parseDateInput(text: string) {
  const value = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const dotted = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/.exec(value);
  const [year, month, day] = iso ? [+iso[1], +iso[2], +iso[3]] :
    dotted ? [dotted[3] ? +dotted[3] : today.getFullYear(), +dotted[2], +dotted[1]] : [0, 0, 0];
  if (!year) return undefined;
  let date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  if (dotted && !dotted[3] && date < today) date = new Date(year + 1, month - 1, day);
  return date;
}

export function dateLabel(value: string, relative = false) {
  const date = dateOf(value);
  if (!date) return "Без даты";
  if (relative && value === todayKey) return "Сегодня";
  if (relative && value === keyOf(addDays(today, 1))) return "Завтра";
  return format(date, "d MMM", { locale: ru });
}

function matchesSchedule(schedule: Schedule, start: Date, date: Date) {
  const distance = differenceInCalendarDays(date, start);
  switch (schedule.repeat) {
    case "none": return distance === 0;
    case "weekdays": return date.getDay() !== 0 && date.getDay() !== 6;
    case "days": return schedule.weekdays.includes(date.getDay());
    // A weekly occurrence has no day of its own; its day comes from Task.weekDays.
    case "week": return false;
    case "daily": return true;
    case "weekly": return distance % 7 === 0;
    case "monthly": return keyOf(addMonths(start, differenceInCalendarMonths(date, start))) === keyOf(date);
    case "yearly": return keyOf(addMonths(start, (date.getFullYear() - start.getFullYear()) * 12)) === keyOf(date);
    case "custom": {
      if (schedule.customMode === "dates") return schedule.dates.includes(keyOf(date));
      const step = Math.max(1, schedule.step);
      if (schedule.unit === "days") return distance % step === 0;
      if (schedule.unit === "weeks") {
        const firstWeek = startOfWeek(start, { weekStartsOn: 1 });
        const week = Math.floor(differenceInCalendarDays(date, firstWeek) / 7);
        const days = schedule.weekdays.length ? schedule.weekdays : [start.getDay()];
        return week % step === 0 && days.includes(date.getDay());
      }
      const months = differenceInCalendarMonths(date, start);
      if (schedule.unit === "years") return months % (12 * step) === 0 && keyOf(addMonths(start, months)) === keyOf(date);
      if (months % step !== 0) return false;
      if (schedule.monthMode === "last") return date.getDate() === endOfMonth(date).getDate();
      if (schedule.monthMode === "weekday") {
        return date.getDay() === start.getDay() && Math.floor((date.getDate() - 1) / 7) === Math.floor((start.getDate() - 1) / 7);
      }
      return keyOf(addMonths(start, months)) === keyOf(date);
    }
  }
}

export function occurs(schedule: Schedule, date: Date) {
  const exactDates = schedule.repeat === "custom" && schedule.customMode === "dates";
  const start = dateOf(exactDates ? [...schedule.dates].sort()[0] || "" : schedule.date);
  if (!start || differenceInCalendarDays(date, start) < 0 || !matchesSchedule(schedule, start, date)) return false;
  if (schedule.repeat !== "custom" || exactDates) return true;
  if (schedule.ending === "date") return !schedule.until || keyOf(date) <= schedule.until;
  if (schedule.ending === "count") {
    let occurrences = 0;
    for (let day = start; day <= date; day = addDays(day, 1)) {
      if (matchesSchedule(schedule, start, day) && ++occurrences > schedule.limit) return false;
    }
  }
  return true;
}

// `child` points at a subtask of the task (#161).
export type TaskRef = { id: string; date: string; child?: string };
export function doneAt(task: Task, date: string) {
  return task.schedule.repeat === "none" ? task.done : task.completedDates.includes(date);
}

export function checkedMoment(task: Task, date: string) {
  return task.checkedAt?.[task.schedule.repeat === "none" ? "" : date] ?? 0;
}

export function completionPatch(task: Task, date: string, done: boolean): Partial<Task> {
  const key = task.schedule.repeat === "none" ? "" : date;
  const { [key]: _previous, ...checkedAt } = task.checkedAt ?? {};
  if (done) checkedAt[key] = Date.now();
  if (task.schedule.repeat === "none") return { done, checkedAt };
  return { checkedAt, completedDates: done ? [...new Set([...task.completedDates, date])] : task.completedDates.filter(day => day !== date) };
}
export type FocusSettings = { count: number; work: number; short: number; long: number; after: number };
export type PomodoroPlan = { settings: FocusSettings; autoBreak: boolean; autoNext: boolean };
export const focusDefaults: FocusSettings = { count: 4, work: 25, short: 5, long: 15, after: 4 };
