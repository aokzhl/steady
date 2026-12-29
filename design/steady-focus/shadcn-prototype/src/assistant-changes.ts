// PROTOTYPE, throwaway: the proposals of «Ассистент» beyond tasks (#332): projects and labels, the
// repeat of a series, the time tools and the settings. The chat itself is in assistant-engine.ts.
import { addDays, format } from "date-fns";
import { ru } from "date-fns/locale";
import { plural } from "./account-dialog";
import type { Item, Proposal, Step } from "./assistant-engine";
import { sameLabel, type CatalogActions } from "./catalog";
import { toolName, type Focus, type Tool } from "./focus-state";
import { dateLabel, dateOf, keyOf, projectPalette, today, todayKey, type PomodoroPlan, type Project, type Schedule, type Task } from "./model";
import { openCount, scopedTasks, type ListFilter } from "./workspace";
import { themeOptions, type Theme } from "./settings-dialog";

type Update<T> = (change: (value: T) => T) => void;
// What the cards read and change: the state of the mockup.
export type World = {
  tasks: Task[]; setTasks: Update<Task[]>;
  projects: Project[]; setProjects: Update<Project[]>;
  labels: string[]; setLabels: Update<string[]>;
  catalog: CatalogActions;
  // The list on the screen: a renamed or deleted label may be in it.
  view: { filter: ListFilter; scope: string }; setView: (view: World["view"]) => void;
  focus: Focus;
  profileName: string; setProfileName: (name: string) => void;
  theme: Theme; setTheme: (theme: Theme) => void;
};

export type CatalogOp = "project-create" | "project-rename" | "project-color" | "project-archive" | "project-restore" |
  "label-create" | "label-rename" | "label-delete";
export type Change = { label: string; before?: string; after: string };
export type TimerProposal = { action: "start" | "pause" | "resume" | "stop"; tool: Tool; task?: string; title: string; session?: string };
export type SettingsPatch = { name?: string; theme?: Theme; plan?: PomodoroPlan };

// Title of the card, its button and the result.
const catalogNames: Record<CatalogOp, [string, string, string]> = {
  "project-create": ["Новый проект", "Создать", "Создано"],
  "project-rename": ["Название проекта", "Переименовать", "Переименовано"],
  "project-color": ["Цвет проекта", "Изменить", "Изменено"],
  "project-archive": ["Проект в архив", "В архив", "Убрано в архив"],
  "project-restore": ["Проект из архива", "Восстановить", "Восстановлено"],
  "label-create": ["Новая метка", "Создать", "Создано"],
  "label-rename": ["Название метки", "Переименовать", "Переименовано"],
  "label-delete": ["Удаление метки", "Удалить", "Удалено"],
};
export const catalogName = (op: CatalogOp) => catalogNames[op][0];
const timerNames: Record<TimerProposal["action"], [string, string]> = {
  start: ["Начать", "Запущено"], pause: ["Поставить на паузу", "На паузе"], resume: ["Продолжить", "Продолжено"], stop: ["Остановить", "Остановлено"],
};
const taskNames = {
  create: ["Новые задачи", "Добавить", "Добавлено"], move: ["Перенос", "Перенести", "Перенесено"],
  delete: ["Удаление", "Удалить", "Удалено"], subtasks: ["Подзадачи", "Добавить", "Добавлено"],
} as const;

export function cardNames(value: Proposal): readonly [string, string, string] {
  if (value.verb === "catalog") return value.items.length === 1 ? catalogNames[value.items[0].op!] : ["Проекты и метки", "Применить", "Применено"];
  if (value.verb === "repeat") return value.repeat!.repeat === "custom" ? ["Конец повтора", "Закончить", "Закончено"] : ["Повтор", "Изменить", "Изменено"];
  if (value.verb === "timer") return [toolName(value.timer!.tool), ...timerNames[value.timer!.action]];
  if (value.verb === "settings") return ["Настройки", "Изменить", "Изменено"];
  return taskNames[value.verb];
}

const hasLabel = (task: Task, label: string) => task.tags.includes(label) || task.subtasks.some(child => child.tags?.includes(label));
export const labelTasks = (tasks: Task[], label: string) => tasks.filter(task => !task.deleted && hasLabel(task, label)).length;
// Open tasks, like the number next to the project in the sidebar.
export const projectTasks = (tasks: Task[], project: string) => openCount(scopedTasks(tasks, project));
export const fromTasks = (count: number) => `${count} ${plural(count, "задачи", "задач", "задач")}`;
export const paletteName = (color?: string | null) => projectPalette.find(([token]) => token === color)?.[1] ?? "Без цвета";

// A label has one spelling: the card names the label that already holds the name.
export function takenLabel(entry: Item, labels: string[]) {
  if (entry.op !== "label-create" && entry.op !== "label-rename") return undefined;
  return labels.find(label => label !== entry.target && sameLabel(label, entry.title));
}

// The session the card was shown for may be over or already in the state the card asks for; a card
// that starts one names the session that keeps the tools busy.
export function timerView(value: Proposal, session: Focus["session"]) {
  const timer = value.timer;
  if (!timer || value.status !== "pending") return {};
  if (timer.action === "start") return session ? { busy: session } : {};
  if (session?.id !== timer.session) return { gone: "Эта сессия уже закончилась" };
  if (timer.action === "pause" && session?.since === null) return { gone: "Сессия уже на паузе" };
  if (timer.action === "resume" && session?.since !== null) return { gone: "Сессия уже идёт" };
  return {};
}

const catalogItem = (id: string, op: CatalogOp, title: string, patch: Partial<Item> = {}): Item => ({ id, op, on: true, title, date: "", project: "", ...patch });
const card = (verb: Proposal["verb"], patch: Partial<Proposal>): Step => ({ part: { kind: "proposal", verb, items: [], status: "pending", ...patch } });
function fromDay(day: string) {
  const name = day === todayKey ? "сегодня" : format(dateOf(day)!, "EEEE", { locale: ru });
  return `${name[0].toUpperCase()}${name.slice(1)}, ${dateLabel(day)}`;
}

export const changeScenarios = [
  ["project-create", "Создай жёлтый проект «Ремонт»", "Проект: создать"],
  ["project-rename", "Переименуй «Студию» в «Мастерскую»", "Проект: переименовать"],
  ["project-color", "Сделай «Студию» фиолетовой", "Проект: цвет"],
  ["project-archive", "Удали проект «Студия»", "Проект: архив"],
  ["project-restore", "Верни «Студию» из архива", "Проект: восстановить"],
  ["label-create", "Создай метку «срочно»", "Метка: создать"],
  ["label-taken", "Создай метку «Важное»", "Метка: название занято"],
  ["label-rename", "Переименуй метку «важное» в «срочное»", "Метка: переименовать"],
  ["label-delete", "Удали метку «чтение»", "Метка: удалить"],
  ["catalog-many", "Создай проект «Ремонт» и метку «срочно», «Обучение» убери в архив", "Проекты и метки сразу"],
  ["repeat", "Прогулки теперь только по вторникам и четвергам", "Повтор: новое правило"],
  ["repeat-new", "Список покупок составляю каждое воскресенье", "Повтор: сделать серией"],
  ["repeat-end", "С понедельника больше не гуляю", "Повтор: конец серии"],
  ["timer-start", "Запусти помодоро на лендинг", "Инструмент: начать"],
  ["timer-free", "Запусти секундомер", "Инструмент: без задачи"],
  ["timer-other", "Запусти секундомер на выводы из интервью", "Инструмент: начать другой"],
  ["timer-pause", "Поставь на паузу", "Инструмент: пауза"],
  ["timer-resume", "Продолжай", "Инструмент: продолжить"],
  ["timer-stop", "Останови", "Инструмент: остановить"],
  ["settings", "Меня зовут Анна, тема как в системе, помодоро по 50 минут с отдыхом 10", "Настройки"],
] as const;

export function answerChange(text: string, world: World): Step[] | undefined {
  const id = changeScenarios.find(([, phrase]) => phrase === text)?.[0];
  if (!id) return undefined;
  const { projects, labels, tasks, focus } = world;
  const project = (key: string, op: CatalogOp, patch: Partial<Item> = {}) => {
    const own = projects.find(entry => entry.id === key)!;
    return catalogItem(key, op, own.name, { target: key, before: own.name, color: own.color, beforeColor: own.color, ...patch });
  };
  const studio = projects.find(entry => entry.id === "studio")!;
  const catalog = (say: string, ...items: Item[]): Step[] => [{ status: "Смотрю проекты и метки", ms: 600 }, { say }, card("catalog", { items })];
  const label = (name: string, op: CatalogOp, title = name) => catalogItem(name, op, title, { target: name, before: name });
  const missing = (name: string): Step[] => [{ status: "Смотрю проекты и метки", ms: 600 }, { say: `Метки «${name}» нет.` }];
  const renovation = catalogItem("new-project", "project-create", "Ремонт", { color: "project-amber" });

  if (id === "project-create") return catalog("Вот новый проект. Название и цвет можно поправить.", renovation);
  if (id === "project-rename") return catalog("Задачи останутся в проекте, изменится только название.", project("studio", "project-rename", { title: "Мастерская" }));
  if (id === "project-color") return catalog("Поменяю цвет, если он подходит.", project("studio", "project-color", { color: "project-violet" }));
  if (id === "project-archive") return studio.archived ? [{ say: `Проект «${studio.name}» уже в архиве.` }] :
    catalog("Проекты в Steady не удаляются. Можно убрать «Студию» в архив, задачи сохранятся.", project("studio", "project-archive"));
  if (id === "project-restore") return studio.archived ? catalog("Нашёл этот проект в архиве.", project("studio", "project-restore")) :
    [{ status: "Смотрю проекты и метки", ms: 600 }, { say: `Проект «${studio.name}» не в архиве.` }];
  if (id === "label-create") return catalog("Вот новая метка.", catalogItem("new-label", "label-create", "срочно"));
  if (id === "label-taken") return catalog("Такая метка уже есть, вторую с тем же названием создать нельзя.", catalogItem("new-label", "label-create", "Важное"));
  if (id === "label-rename") return labels.includes("важное") ? catalog("Название изменится у всех задач с этой меткой.", label("важное", "label-rename", "срочное")) : missing("важное");
  if (id === "label-delete") return labels.includes("чтение") ? catalog("Метка исчезнет, сами задачи останутся.", label("чтение", "label-delete")) : missing("чтение");
  if (id === "catalog-many") return catalog("Получилось три изменения. Лишнее снимите.", renovation, catalogItem("new-label", "label-create", "срочно"), project("learning", "project-archive"));

  const series = (task: string, say: string, repeat: Partial<Schedule>, before: string, after: string, from: string): Step[] =>
    [{ status: "Ищу задачу", ms: 700 }, { say }, card("repeat", { task, repeat, changes: [{ label: "Повтор", before, after }, { label: "С какого дня", after: fromDay(from) }] })];
  if (id === "repeat") return series("walk", "Поменяю дни у прогулок.", { repeat: "days", weekdays: [2, 4] }, "По будням", "По вторникам и четвергам", todayKey);
  if (id === "repeat-new") return series("shopping", "Сделаю эту задачу повторяющейся.", { repeat: "days", weekdays: [0] }, "Не повторяется", "По воскресеньям", keyOf(addDays(today, 2)));
  if (id === "repeat-end") return series("walk", "Прогулки закончатся на этой неделе.",
    { repeat: "custom", customMode: "interval", unit: "weeks", step: 1, weekdays: [1, 2, 3, 4, 5], ending: "date", until: keyOf(addDays(today, 2)) },
    "По будням", "Не повторяется", keyOf(addDays(today, 3)));

  if (id.startsWith("timer-")) {
    const session = focus.session;
    if (id === "timer-start" || id === "timer-other" || id === "timer-free") {
      const task = tasks.find(entry => entry.id === { "timer-start": "landing", "timer-other": "interviews", "timer-free": "" }[id]);
      return [{ status: task ? "Ищу задачу" : "Готовлю запуск", ms: 500 }, { say: session ? "Сейчас занято другой сессией." : "Всё готово к запуску." },
        card("timer", { timer: { action: "start", tool: id === "timer-start" ? "pomodoro" : "stopwatch", task: task?.id, title: task?.title ?? "Без задачи" } })];
    }
    if (!session) return [{ status: "Смотрю сессию", ms: 400 }, { say: "Сейчас ничего не запущено." }];
    const action = id.slice(6) as TimerProposal["action"];
    if (action === "pause" && session.since === null) return [{ status: "Смотрю сессию", ms: 400 }, { say: "Сессия уже на паузе." }];
    if (action === "resume" && session.since !== null) return [{ status: "Смотрю сессию", ms: 400 }, { say: "Сессия уже идёт." }];
    return [{ status: "Смотрю сессию", ms: 400 }, { say: { pause: "Поставлю на паузу текущую сессию.", resume: "Продолжу с того же места.", stop: "Остановлю текущую сессию.", start: "" }[action] },
      card("timer", { timer: { action, tool: session.tool, task: session.owner?.id, title: session.title, session: session.id } })];
  }

  const { plan } = focus;
  const themeName = (value: Theme) => themeOptions.find(([key]) => key === value)![1];
  const changes = [
    { label: "Имя профиля", before: world.profileName || "Не указано", after: "Анна" },
    { label: "Тема", before: themeName(world.theme), after: themeName("system") },
    { label: "Рабочий интервал", before: `${plan.settings.work} мин`, after: "50 мин" },
    { label: "Короткий отдых", before: `${plan.settings.short} мин`, after: "10 мин" },
  ].filter(change => change.before !== change.after);
  return changes.length ? [{ status: "Смотрю настройки", ms: 500 }, { say: "Вот что изменится." },
    card("settings", { changes, settings: { name: "Анна", theme: "system", plan: { ...plan, settings: { ...plan.settings, work: 50, short: 10 } } } })] :
    [{ status: "Смотрю настройки", ms: 500 }, { say: "Настройки уже такие." }];
}

export const isChange = (value: Proposal) => ["catalog", "repeat", "timer", "settings"].includes(value.verb);
export const chosenItems = (value: Proposal, labels: string[]) => value.items.filter(entry => entry.on && entry.title.trim() && !takenLabel(entry, labels));

// Applies the card and returns what «Отменить» needs; undefined means that there is nothing to undo.
export function applyChange(value: Proposal, world: World): Proposal["saved"] {
  if (value.timer) {
    const { action, tool, task: id, title } = value.timer;
    const { focus } = world;
    if (action !== "start") {
      if (action === "stop") focus.stop(); else focus.toggle();
      return action === "stop" ? undefined : { previous: [], created: [], session: value.timer.session };
    }
    const task = world.tasks.find(entry => entry.id === id);
    const session = focus.start(tool, task ? { id: task.id, date: task.schedule.date } : null, title, task?.pomodoro ?? focus.plan);
    return { previous: [], created: [], session };
  }
  if (value.settings) {
    const { name, theme, plan } = value.settings;
    const settings = { name: world.profileName, theme: world.theme, plan: world.focus.plan };
    setSettings({ name, theme, plan }, world);
    return { previous: [], created: [], settings };
  }
  if (value.repeat) {
    const previous = world.tasks.filter(task => task.id === value.task);
    world.setTasks(all => all.map(task => task.id === value.task ? { ...task, schedule: { ...task.schedule, ...value.repeat } } : task));
    return { previous, created: [] };
  }
  const chosen = chosenItems(value, world.labels);
  const touched = chosen.flatMap(entry => entry.op === "label-rename" || entry.op === "label-delete" ? entry.target! : []);
  const saved = { previous: world.tasks.filter(task => touched.some(label => hasLabel(task, label))), created: [], projects: world.projects, labels: world.labels, view: world.view };
  const { catalog } = world;
  const run: Record<CatalogOp, (target: string, name: string, color: string | null) => void> = {
    "project-create": (_, name, color) => catalog.createProject(name, color),
    "project-rename": catalog.renameProject,
    "project-color": (target, _, color) => catalog.setProjectColor(target, color),
    "project-archive": target => catalog.archiveProject(target, true),
    "project-restore": target => catalog.archiveProject(target, false),
    "label-create": (_, name) => catalog.createLabel(name),
    "label-rename": catalog.renameLabel,
    "label-delete": catalog.deleteLabel,
  };
  for (const entry of chosen) run[entry.op!](entry.target ?? "", entry.title.trim(), entry.color ?? null);
  return saved;
}

function setSettings({ name, theme, plan }: SettingsPatch, world: World) {
  if (name !== undefined) world.setProfileName(name);
  if (theme) world.setTheme(theme);
  if (plan) world.focus.setPlan(plan);
}

export function undoChange(value: Proposal, world: World) {
  const { saved } = value;
  if (!saved) return;
  // Starting is undone by stopping: the time already worked is not lost.
  if (value.timer) return value.timer.action === "start" ? world.focus.stop() : world.focus.toggle();
  if (saved.settings) setSettings(saved.settings, world);
  if (saved.projects) world.setProjects(() => saved.projects!);
  if (saved.labels) world.setLabels(() => saved.labels!);
  if (saved.view) world.setView(saved.view);
  if (saved.previous.length) world.setTasks(all => all.map(task => saved.previous.find(old => old.id === task.id) ?? task));
}

// «Отменить» of a time tool acts on the session of the card only, in the state the card left it in.
export function canUndo(value: Proposal, session: Focus["session"]) {
  const timer = value.timer;
  if (!timer) return !!value.saved;
  if (!session || session.id !== value.saved?.session) return false;
  return timer.action === "start" || (session.since === null) === (timer.action === "pause");
}
