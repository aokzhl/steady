import { addDays, addMonths, differenceInCalendarDays, differenceInCalendarMonths, endOfMonth, format, isValid, parseISO, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";

export const today = new Date(2026, 10, 20);
export const todayKey = keyOf(today);
export const priorities = [
  ["none", "Без приоритета", "var(--muted-foreground)"],
  ["low", "Низкий", "var(--priority-low)"],
  ["medium", "Средний", "var(--priority-medium)"],
  ["high", "Высокий", "var(--priority-high)"],
  ["urgent", "Срочный", "var(--priority-urgent)"],
  ["critical", "Критический", "var(--priority-critical)"],
] as const;
export const projects = [
  { id: "studio", name: "Студия", color: "var(--project-studio)" },
  { id: "personal", name: "Личное", color: "var(--project-personal)" },
  { id: "learning", name: "Обучение", color: "var(--project-learning)" },
];
export const tags = ["дизайн", "важное", "чтение"] as const;
export type Priority = (typeof priorities)[number][0];
export type Repeat = "none" | "daily" | "weekly" | "monthly" | "yearly" | "weekdays" | "custom";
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
  subtasks: {id: string; title: string; done: boolean}[];
  done: boolean;
  completedDates: string[];
  // When each completion was checked, by occurrence date ("" for a one-off task), and when the
  // task went to «Удалённые»: «Выполненные» and «Удалённые» list the newest first (Q3 (#136)).
  checkedAt?: Record<string, number>;
  deletedAt?: number;
  pomodoro?: PomodoroPlan;
  deleted: boolean;
};

export const repeatLabels: Record<Repeat, string> = {
  none: "Не повторять", daily: "Каждый день", weekly: "Каждую неделю",
  monthly: "Каждый месяц", yearly: "Каждый год", weekdays: "По будням", custom: "Свой повтор",
};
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
    note: "Собрать две версии первого экрана для ревью в понедельник. Проверить заголовок, контраст и вид на узком экране.",
    subtasks: [
      { id: "references", title: "Подобрать референсы", done: true },
      { id: "draft", title: "Собрать черновик", done: false },
      { id: "review", title: "Отправить на ревью", done: false },
    ],
  }),
  demo("interviews", "Собрать выводы из интервью", "studio", 0, "medium", { tags: ["важное"] }),
  demo("assets", "Обновить библиотеку иконок", "studio", 3, "low", { tags: ["дизайн"] }),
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
];

export function keyOf(date: Date) {
  return format(date, "yyyy-MM-dd");
}

export function dateOf(value: string) {
  const date = value ? parseISO(value) : null;
  return date && isValid(date) ? date : undefined;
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

export type TaskRef = { id: string; date: string };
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
