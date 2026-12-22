import { useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";
import { Archive, ArrowLeft, BarChart3, SkipForward, Undo2, CalendarDays, CalendarRange, ChevronDown, ChevronLeft, ChevronRight, CircleDot, Ellipsis, Hash, Inbox, Layers, List, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { Tool } from "./focus-state";
import { activeProjects, checkedMoment, dateLabel, dateOf, doneAt, isArchived, isWeekly, keyOf, occurs, projects, skippedAt, tags, thisWeek, today, todayKey, weekDayOf, weekOf, type Subtask, type Task, type TaskRef } from "./model";
import { InlineName, LabelMenu, ProjectMenu, type CatalogActions } from "./catalog";
import { LabelBadges, monthLabel, PriorityFlag, ProjectDot, TaskMeta, ToolMenu } from "./task-panels";
import { isPhonePreview } from "./preview-platform";

const periods = [
  ["all", "Все задачи", Layers],
  ["today", "Сегодня", CircleDot],
  ["tomorrow", "Завтра", CalendarDays],
  ["next", "Следующие 7 дней", CalendarRange],
  ["inbox", "Входящие", Inbox],
] as const;
const bottomItems = [["done", "Выполненные", Archive], ["trash", "Удалённые", Trash2]] as const;
// `context` marks a parent that only a child matches (#160, #161); `children` then lists those
// children.
export type RowItem = { task: Task; date: string; context?: boolean; children?: string[] };
const tomorrow = keyOf(addDays(today, 1));
const weekDays = Array.from({ length: 7 }, (_, index) => addDays(today, index));

export type Period = "all" | "today" | "tomorrow" | "next" | "undated" | "done";
export type ListFilter = { labels: string[]; match: "any" | "all"; period: Period };
export const noFilter: ListFilter = { labels: [], match: "any", period: "all" };
export const periodNames: Record<Period, string> = {
  all: "Все", today: "Сегодня", tomorrow: "Завтра", next: "Следующие 7 дней", undated: "Без даты", done: "Выполненные",
};
// Q7 (#136): periods only in a project and a label, the label filter in every list but «Удалённые».
export const isProjectScope = (scope: string) => projects.some(project => project.id === scope);
export const hasPeriods = (scope: string) => isProjectScope(scope) || scope.startsWith("tag:");
export const isGeneralScope = (scope: string) => [...periods, ...bottomItems].some(([id]) => id === scope);

export function scopeName(scope: string) {
  return [...periods, ...bottomItems].find(([id]) => id === scope)?.[1] ??
    projects.find(project => project.id === scope)?.name ??
    (scope.startsWith("tag:") ? `#${scope.slice(4)}` : "Все задачи");
}

// The occurrence of a weekly series is keyed by its Monday (#167): this week's while it is open, the
// next week's after it is checked or skipped.
function weekOccurrence(task: Task, scope: string) {
  const open = (week: string) => !doneAt(task, week) && !skippedAt(task, week);
  const day = weekDayOf(task, thisWeek);
  if (scope === "today") return open(thisWeek) && (!day || day === todayKey) ? thisWeek : "";
  if (scope === "tomorrow") return open(thisWeek) && day === tomorrow ? thisWeek : "";
  const first = task.schedule.date > thisWeek ? weekOf(dateOf(task.schedule.date) ?? today) : thisWeek;
  if (scope === "next") return open(first) ? first : "";
  return open(first) ? first : keyOf(addDays(dateOf(first) ?? today, 7));
}

export function findOccurrence(task: Task, scope: string) {
  if (task.schedule.repeat === "none" || !task.schedule.date) return task.schedule.date;
  if (isWeekly(task)) return weekOccurrence(task, scope);
  if (scope === "today") return occurs(task.schedule, today) && !doneAt(task, todayKey) ? todayKey : "";
  if (scope === "tomorrow") return occurs(task.schedule, addDays(today, 1)) && !doneAt(task, tomorrow) ? tomorrow : "";
  const first = task.schedule.date > todayKey ? dateOf(task.schedule.date) ?? today : today;
  if (scope === "next") {
    const day = weekDays.find(date => occurs(task.schedule, date) && !doneAt(task, keyOf(date)));
    return day ? keyOf(day) : "";
  }
  if (task.schedule.repeat === "custom" && task.schedule.customMode === "dates") {
    return task.schedule.dates.find(date => date >= todayKey && !doneAt(task, date)) ?? "";
  }
  const horizon = addDays(first, 366);
  for (let day = first; day <= horizon; day = addDays(day, 1)) {
    const date = keyOf(day);
    if (occurs(task.schedule, day) && !doneAt(task, date)) return date;
  }
  return "";
}

const dayRanges: Record<string, [string, string]> = {
  today: [todayKey, todayKey],
  tomorrow: [tomorrow, tomorrow],
  next: [todayKey, keyOf(weekDays[6])],
};

// Q3 (#136): the day lists keep the completions of their days with a check mark, the other lists
// show open tasks only. Rows go by planned day («Без даты» last), then timed rows by time, then
// untimed ones, then by creation, which is the order of the tasks array. «Выполненные» and
// «Удалённые» list the newest first.
export function scopedTasks(tasks: Task[], scope: string): RowItem[] {
  if (scope === "trash") return tasks.filter(task => task.deleted)
    .map(task => ({ task, date: task.schedule.date }))
    .sort((a, b) => (b.task.deletedAt ?? 0) - (a.task.deletedAt ?? 0));
  if (scope === "done") return tasks.filter(task => !task.deleted).flatMap(task =>
    task.schedule.repeat === "none"
      ? (task.done ? [{ task, date: task.schedule.date }] : [])
      : task.completedDates.map(date => ({ task, date }))
  ).sort((a, b) => checkedMoment(b.task, b.date) - checkedMoment(a.task, a.date) || b.date.localeCompare(a.date));
  const created = new Map(tasks.map((task, index) => [task.id, index]));
  // Q6 (#136): the tasks of an archived project stay in the project itself, «Выполненные»,
  // «Удалённые», search and the report.
  const live = tasks.filter(task => !task.deleted && (task.project === scope || !isArchived(task.project)));
  const range = dayRanges[scope];
  const items: RowItem[] = range ? live.flatMap(task => {
    const [from, to] = range;
    if (task.schedule.repeat === "none") {
      const date = task.schedule.date;
      const inRange = date >= from && date <= to;
      const overdue = scope === "today" && !task.done && date && date < todayKey;
      return inRange || overdue ? [{ task, date }] : [];
    }
    if (isWeekly(task)) {
      // The week without a day stays in «Сегодня» all week, checked or skipped too (Q3 (#136)).
      const day = weekDayOf(task, thisWeek);
      const started = task.schedule.date <= keyOf(addDays(dateOf(thisWeek) ?? today, 6));
      return started && (day ? day >= from && day <= to : scope !== "tomorrow") ? [{ task, date: thisWeek }] : [];
    }
    const open = findOccurrence(task, scope);
    const done = task.completedDates.filter(date => date >= from && date <= to);
    return [...(open ? [open] : []), ...done].map(date => ({ task, date }));
  }) : live.filter(task =>
    // Q5 (#136) (а): a checked parent with open children stays in its list as a context row.
    !(task.done && task.schedule.repeat === "none" && !task.subtasks.some(child => !child.done)) && (
      scope === "all" || (scope === "inbox" && !task.project) ||
      (scope.startsWith("tag:") ? task.tags.includes(scope.slice(4)) : task.project === scope))
  ).flatMap(task => {
    const date = findOccurrence(task, scope);
    return date || task.schedule.repeat === "none" ? [{ task, date }] : [];
  });
  const day = (item: RowItem) => (isWeekly(item.task) ? weekDayOf(item.task, item.date) || (item.date === thisWeek ? todayKey : item.date) : item.date) || "9999-99-99";
  const time = (item: RowItem) => item.task.schedule.time || "99:99";
  return items.sort((a, b) =>
    day(a).localeCompare(day(b)) || time(a).localeCompare(time(b)) ||
    (created.get(a.task.id) ?? 0) - (created.get(b.task.id) ?? 0)
  );
}

export const openCount = (items: RowItem[]) => items.filter(item => !doneAt(item.task, item.date) && !skippedAt(item.task, item.date)).length;

// The rows of a list under the filters of the workspace (#160): a project or a label narrowed by a
// period, and labels with «Любая» or «Все» in every list. A parent that only a child matches comes
// as a context row with those children.
export function filteredTasks(tasks: Task[], scope: string, filter: ListFilter): RowItem[] {
  const project = isProjectScope(scope) ? scope : "";
  const periodScope: Record<Period, string> = {
    all: project || (scope.startsWith("tag:") ? "all" : scope), today: "today", tomorrow: "tomorrow", next: "next",
    undated: project || "all", done: "done",
  };
  const period = hasPeriods(scope) ? filter.period : "all";
  let items = scopedTasks(tasks, hasPeriods(scope) ? periodScope[period] : scope)
    .filter(item => !project || item.task.project === project)
    .filter(item => period !== "undated" || !item.date);
  const labels = filter.labels;
  if (labels.length) {
    const matches = (own: string[] = []) => filter.match === "all" ? labels.every(label => own.includes(label)) : labels.some(label => own.includes(label));
    items = items.flatMap(item => {
      if (matches(item.task.tags)) return [item];
      const children = item.task.subtasks.filter(child => matches(child.tags)).map(child => child.id);
      return children.length ? [{ ...item, context: true, children }] : [];
    });
  }
  return items;
}

const plural = (count: number, one: string, few: string, many: string) =>
  count % 10 === 1 && count % 100 !== 11 ? one : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? few : many;
export const taskCount = (count: number) => `${count} ${plural(count, "задача", "задачи", "задач")}`;

// «Студия · Завтра · #дизайн и #важное»: what the list shows (#160). A label list names its labels
// in the title itself.
export function filterTitle(scope: string, filter: ListFilter) {
  const labels = filter.labels.map(label => `#${label}`).join(filter.match === "all" ? " и " : " или ");
  const label = scope.startsWith("tag:");
  return {
    title: label && labels ? labels : scopeName(scope),
    context: [hasPeriods(scope) && filter.period !== "all" ? periodNames[filter.period] : "", label ? "" : labels].filter(Boolean),
  };
}

type ScopeProps = { scope: string; onScope: (scope: string) => void };

// A sidebar row with its «⋯» menu: the menu opens from the button, a right click and the keyboard
// (#158, #159). The phone drawer has no «⋯»: a long press opens the menu at the end of the row (M13 (#136)).
function SideRow({ children, menu }: { children: ReactNode; menu: (props: { open: boolean; onOpenChange: (open: boolean) => void; trigger: ReactNode }) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="side-row" onContextMenu={(event: MouseEvent) => { event.preventDefault(); setOpen(true); }}>
      {children}
      {menu({ open, onOpenChange: setOpen, trigger: <Button variant="ghost" size="icon-xs" className="side-more" aria-label="Меню"><Ellipsis /></Button> })}
    </div>
  );
}

export function Sidebar({ scope, onScope, tasks, actions }: ScopeProps & { tasks: Task[]; actions?: CatalogActions }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  // The phone drawer manages projects and labels too, but keeps the rows of the approved prototype
  // without counters (#209, #210).
  const manage = actions;
  const counter = (count: number) => !isPhonePreview && <small>{count || ""}</small>;
  const archived = projects.filter(project => project.archived);
  return (
    <aside className="sidebar desktop-sidebar" aria-label="Списки и проекты">
      <nav className="sidebar-nav" aria-label="Списки">
        {periods.map(([id, name, Icon]) => (
          <Button key={id} variant="ghost" aria-current={scope === id ? "page" : undefined} onClick={() => onScope(id)} className="side-link">
            <Icon /> <span>{name}</span><small>{openCount(scopedTasks(tasks, id)) || ""}</small>
          </Button>
        ))}
      </nav>
      <section className="side-group" aria-label="Проекты">
        {/* #157: «＋» in the heading, and the name field in its place. */}
        <h2>Проекты{manage && (editing === "new-project" ? (
          <InlineName value="" label="Название нового проекта" placeholder="Название" className="side-heading-edit"
            onDone={name => { if (name) actions.createProject(name); setEditing(null); }} />
        ) : <Button variant="ghost" size="icon-xs" className="side-add" aria-label="Новый проект" onClick={() => setEditing("new-project")}><Plus /></Button>)}</h2>
        {activeProjects().map(project => manage && editing === project.id ? (
          <InlineName key={project.id} value={project.name} label="Название проекта" icon={<ProjectDot project={project.id} />}
            onDone={name => { if (name) actions.renameProject(project.id, name); setEditing(null); }} />
        ) : manage ? (
          <SideRow key={project.id} menu={props => <ProjectMenu project={project} actions={actions} rename={() => setEditing(project.id)} {...props}
            trigger={<Button variant="ghost" size="icon-xs" className="side-more" aria-label={`Меню проекта ${project.name}`}><Ellipsis /></Button>} />}>
            <Button variant="ghost" aria-current={scope === project.id ? "page" : undefined} onClick={() => onScope(project.id)} className="side-link">
              <ProjectDot project={project.id} /><span>{project.name}</span>{counter(openCount(scopedTasks(tasks, project.id)))}
            </Button>
          </SideRow>
        ) : (
          <Button key={project.id} variant="ghost" aria-current={scope === project.id ? "page" : undefined} onClick={() => onScope(project.id)} className="side-link">
            <ProjectDot project={project.id} /><span>{project.name}</span>
          </Button>
        ))}
        {manage && archived.length > 0 && <>
          <Button variant="ghost" className="side-link side-archive-toggle" aria-expanded={archiveOpen} onClick={() => setArchiveOpen(open => !open)}>
            <ChevronRight /><span>Архив проектов</span><small>{archived.length}</small>
          </Button>
          {archiveOpen && archived.map(project => (
            <div className="side-row is-archived" key={project.id}>
              <Button variant="ghost" aria-current={scope === project.id ? "page" : undefined} onClick={() => onScope(project.id)} className="side-link">
                <ProjectDot project={project.id} /><span>{project.name}</span>
              </Button>
              <Button variant="ghost" size="icon-xs" className="side-restore" aria-label={`Восстановить: ${project.name}`} title="Восстановить" onClick={() => actions.archiveProject(project.id, false)}><RotateCcw /></Button>
            </div>
          ))}
        </>}
      </section>
      <section className="side-group" aria-label="Метки">
        <h2>Метки</h2>
        {tags.map(tag => manage && editing === `tag:${tag}` ? (
          <InlineName key={tag} value={tag} label="Название метки" icon={<Hash className="side-edit-icon" />}
            onDone={name => { if (name) actions.renameLabel(tag, name); setEditing(null); }} />
        ) : manage ? (
          <SideRow key={tag} menu={props => <LabelMenu name={tag} actions={actions} rename={() => setEditing(`tag:${tag}`)} {...props}
            trigger={<Button variant="ghost" size="icon-xs" className="side-more" aria-label={`Меню метки ${tag}`}><Ellipsis /></Button>} />}>
            <Button variant="ghost" aria-current={scope === `tag:${tag}` ? "page" : undefined} onClick={() => onScope(`tag:${tag}`)} className="side-link"><Hash /><span>{tag}</span></Button>
          </SideRow>
        ) : (
          <Button key={tag} variant="ghost" aria-current={scope === `tag:${tag}` ? "page" : undefined} onClick={() => onScope(`tag:${tag}`)} className="side-link"><Hash /><span>{tag}</span></Button>
        ))}
      </section>
      <nav className="sidebar-archive" aria-label="Архив">
        {bottomItems.map(([id, name, Icon]) => (
          <Button key={id} variant="ghost" aria-current={scope === id ? "page" : undefined} onClick={() => onScope(id)} className="side-link"><Icon /><span>{name}</span></Button>
        ))}
      </nav>
    </aside>
  );
}

export function ScopeMenu({ scope, onScope }: ScopeProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm" aria-label="Списки и проекты" className="gap-2"><List /> <span className="max-w-30 truncate">{scopeName(scope)}</span> <ChevronDown className="size-3.5 text-muted-foreground" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-50">
        {periods.map(([id, name, Icon]) => <DropdownMenuItem key={id} onSelect={() => onScope(id)}><Icon />{name}</DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Проекты</DropdownMenuLabel>
        {activeProjects().map(project => <DropdownMenuItem key={project.id} onSelect={() => onScope(project.id)}><ProjectDot project={project.id} />{project.name}</DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Метки</DropdownMenuLabel>
        {tags.map(tag => <DropdownMenuItem key={tag} onSelect={() => onScope(`tag:${tag}`)}><Hash />{tag}</DropdownMenuItem>)}
        <DropdownMenuSeparator />
        {bottomItems.map(([id, name, Icon]) => <DropdownMenuItem key={id} onSelect={() => onScope(id)}><Icon />{name}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type RowActions = {
  selected: TaskRef | null;
  setSkipped?: (ref: TaskRef, skipped: boolean) => void;
  openTask: (ref: TaskRef) => void;
  setDone: (ref: TaskRef, done: boolean) => void;
  setChildDone?: (task: Task, child: string, done: boolean) => void;
  expanded?: string[];
  toggleExpanded?: (id: string) => void;
  restoreTask: (id: string) => void;
  startTool: (ref: TaskRef, tool: Tool) => void;
  configurePomodoro: (ref: TaskRef) => void;
};
type WorkspaceProps = ScopeProps & RowActions & {
  tasks: Task[]; createTask: (date?: string) => void; quickAdd: (title: string) => void; quickDate: string; sidebarHidden: boolean;
  filter?: ListFilter; onFilter?: (filter: ListFilter) => void; actions?: CatalogActions;
  projectSummary?: { seconds: number; pomodoros: number }; openReport?: (project: string) => void;
};

export function TaskRow({ item, selected, openTask, setDone, restoreTask, startTool, configurePomodoro, setChildDone, setSkipped, expanded = [], toggleExpanded, readOnly = false }: RowActions & { item: RowItem; readOnly?: boolean }) {
  const { task, date } = item;
  const ref = { id: task.id, date };
  const active = selected?.id === task.id && !selected.child && (task.schedule.repeat === "none" || selected.date === date);
  const done = doneAt(task, date);
  const skipped = skippedAt(task, date);
  // A parent opens its children under it (#161, #213).
  const nested = task.subtasks.length > 0 && !task.deleted;
  const openChildren = task.subtasks.some(child => !child.done);
  const open = nested && (expanded.includes(task.id) || !!item.context || (done && openChildren));
  const children = item.children ? task.subtasks.filter(child => item.children?.includes(child.id)) : task.subtasks;
  return (
    <>
      <div className={cn("task-row", active && "selected", item.context && "is-context", skipped && "is-skipped")}>
        {nested && (
          <Button variant="ghost" size="icon-xs" className="row-expand" aria-expanded={open}
            aria-label={`Подзадачи: ${task.title}`} disabled={!!item.context} onClick={() => toggleExpanded?.(task.id)}><ChevronRight /></Button>
        )}
        {task.deleted ?
          <Button variant="ghost" size="icon-xs" aria-label={`Восстановить: ${task.title}`} onClick={() => restoreTask(task.id)}><RotateCcw /></Button> :
          skipped ? <span className="skip-mark" aria-label="Пропущено"><SkipForward /></span> :
          <Checkbox checked={done} disabled={readOnly || item.context} onCheckedChange={value => setDone(ref, value === true)} aria-label={`Выполнено: ${task.title}`} />}
        <button className="task-open" onClick={() => openTask(ref)} aria-current={active ? "true" : undefined}>
          <span className={cn("task-title", done && "line-through text-muted-foreground")}>{task.title}</span>
          <TaskMeta task={task} date={date} />
        </button>
        {task.priority !== "none" && <PriorityFlag priority={task.priority} />}
        {skipped && !readOnly && <Button variant="ghost" size="xs" className="text-muted-foreground" aria-label={`Вернуть: ${task.title}`} onClick={() => setSkipped?.(ref, false)}><Undo2 /> Вернуть</Button>}
        {!task.deleted && !done && !skipped && !readOnly && !item.context && <ToolMenu iconOnly label={task.title} start={tool => startTool(ref, tool)} configure={() => configurePomodoro(ref)}
          skip={isWeekly(task) && setSkipped ? () => setSkipped(ref, true) : undefined} />}
      </div>
      {open && children.map(child => (
        <ChildRow key={child.id} task={task} child={child} active={selected?.id === task.id && selected.child === child.id} readOnly={readOnly}
          open={() => openTask({ ...ref, child: child.id })} setDone={value => setChildDone?.(task, child.id, value)} />
      ))}
    </>
  );
}

// A subtask under its parent: no priority (Q5 (#136) (в)), its own labels.
function ChildRow({ task, child, active, readOnly, open, setDone }: { task: Task; child: Subtask; active: boolean; readOnly: boolean; open: () => void; setDone: (done: boolean) => void }) {
  return (
    <div className={cn("task-row is-child", active && "selected")}>
      <Checkbox checked={child.done} disabled={readOnly} onCheckedChange={value => setDone(value === true)} aria-label={`Выполнено: ${child.title}`} />
      <button className="task-open" onClick={open} aria-current={active ? "true" : undefined} aria-label={`${task.title} › ${child.title}`}>
        <span className={cn("task-title", child.done && "line-through text-muted-foreground")}>{child.title}</span>
        {(child.tags?.length ?? 0) > 0 && <div className="task-meta"><LabelBadges labels={child.tags ?? []} /></div>}
      </button>
    </div>
  );
}

function TaskGroup({ title, count, glyph, children }: { title: string; count: number; glyph?: ReactNode; children: ReactNode }) {
  const [expanded, setExpanded] = useState(true);
  if (isPhonePreview) {
    return (
      <section className="task-group">
        <h2><button className="group-heading ios-group-toggle" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
          {glyph ?? <Inbox />}<span>{title}</span><small>{count}</small><ChevronDown />
        </button></h2>
        {expanded && children}
      </section>
    );
  }
  return (
    <section className="task-group">
      <div className="group-heading">{glyph}<h2>{title}</h2><small>{count}</small></div>
      {children}
    </section>
  );
}

// An empty storage and an empty list read differently, so the user can tell a fresh start from a list with nothing in it.
// The phone has no quick add line, so its hints point to ＋ (#147).
function EmptyList({ scope, storageEmpty, filter = noFilter, reset }: { scope: string; storageEmpty: boolean; filter?: ListFilter; reset?: () => void }) {
  const dayHint = isPhonePreview ? "Добавьте задачу кнопкой ＋" : undefined;
  const own = scope.startsWith("tag:") ? scope.slice(4) : "";
  // Three different empty states (#160): an empty storage, an empty period and no matches.
  if (!storageEmpty && filter.labels.some(label => label !== own)) return (
    <div className="empty-state">
      <Inbox />
      <div className="grid gap-1"><h2>Нет задач по выбранным фильтрам</h2><p>Измените метки или период</p></div>
      <Button variant="secondary" size="sm" onClick={reset}>Сбросить фильтры</Button>
    </div>
  );
  const [title, hint] =
    !storageEmpty && hasPeriods(scope) && filter.period !== "all" ? [`${periodNames[filter.period]}: задач нет`, "В других периодах задачи есть"] :
    scope === "done" ? ["Нет выполненных задач"] :
    scope === "trash" ? ["Удалённых задач нет"] :
    storageEmpty ? ["Задач пока нет", isPhonePreview ? "Добавьте первую задачу кнопкой ＋" : "Добавьте первую задачу в строке выше"] :
    scope === "today" ? ["На сегодня задач нет", dayHint] :
    scope === "tomorrow" ? ["На завтра задач нет", dayHint] :
    ["Здесь пока пусто"];
  return (
    <div className="empty-state">
      <Inbox />
      <div className="grid gap-1"><h2>{title}</h2>{hint && <p>{hint}</p>}</div>
    </div>
  );
}

// The filter row of the workspace (#160): periods with «Ещё ▾» in a project and a label, labels
// with «Любая / Все» in every list, and the number of rows.
function ListFilters({ scope, filter, onFilter, count }: { scope: string; filter: ListFilter; onFilter: (filter: ListFilter) => void; count: number }) {
  const extra = (["next", "undated", "done"] as const).includes(filter.period as "next") ? filter.period : null;
  const own = scope.startsWith("tag:") ? scope.slice(4) : "";
  const toggleLabel = (label: string) => onFilter({ ...filter, labels: filter.labels.includes(label) ? filter.labels.filter(item => item !== label) : [...filter.labels, label] });
  const labelsButton = (
    <Button variant={filter.labels.length ? "secondary" : "ghost"} size="xs" className="filter-labels">
      <Hash />{filter.labels.length ? labelChoice(filter.labels, filter.match) : "Метки"}<ChevronDown />
    </Button>
  );
  return (
    <div className="list-filters" role="toolbar" aria-label="Фильтры списка">
      {hasPeriods(scope) && (
        <div className="filter-segment" role="group" aria-label="Период">
          {(["all", "today", "tomorrow"] as const).map(period => (
            <Button key={period} variant={filter.period === period ? "secondary" : "ghost"} size="xs" aria-pressed={filter.period === period}
              onClick={() => onFilter({ ...filter, period })}>{periodNames[period]}</Button>
          ))}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant={extra ? "secondary" : "ghost"} size="xs" aria-pressed={!!extra}>{extra ? periodNames[extra] : "Ещё"}<ChevronDown /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-48">
              <DropdownMenuRadioGroup value={filter.period} onValueChange={period => onFilter({ ...filter, period: period as Period })}>
                {(["next", "undated", "done"] as const).map(period => <DropdownMenuRadioItem key={period} value={period}>{periodNames[period]}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {isPhonePreview ? <PhoneLabelSheet selected={filter.labels} match={filter.match} own={own} toggle={toggleLabel}
        setMatch={match => onFilter({ ...filter, match })} button={labelsButton} /> : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>{labelsButton}</DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-44">
            {tags.map(tag => (
              <DropdownMenuCheckboxItem key={tag} checked={filter.labels.includes(tag)} disabled={tag === own} onSelect={event => event.preventDefault()} onCheckedChange={() => toggleLabel(tag)}>#{tag}</DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {filter.labels.length > 1 && !isPhonePreview && (
        <div className="filter-segment" role="radiogroup" aria-label="Условие меток">
          {(["any", "all"] as const).map(match => (
            <Button key={match} variant={filter.match === match ? "secondary" : "ghost"} size="xs" role="radio" aria-checked={filter.match === match}
              onClick={() => onFilter({ ...filter, match })}>{match === "any" ? "Любая" : "Все"}</Button>
          ))}
        </div>
      )}
      <small className="filter-count">{taskCount(count)}</small>
    </div>
  );
}

// The chosen labels of a filter; the phone keeps «Любая / Все» in its sheet, so the chip names it.
export const labelChoice = (labels: string[], match: "any" | "all") =>
  labels.map(label => `#${label}`).join(!isPhonePreview ? ", " : match === "all" ? " и " : " или ");

// The phone picks the labels of a filter in a sheet, with «Любая / Все» under them (#212, #232).
export function PhoneLabelSheet({ selected, match, own = "", toggle, setMatch, button }: {
  selected: string[]; match: "any" | "all"; own?: string; toggle: (label: string) => void; setMatch: (match: "any" | "all") => void; button: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="contents" onClick={() => setOpen(true)}>{button}</span>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" showCloseButton={false} className="ios-task-sheet gap-0">
          <SheetHeader className="flex-row items-center gap-2 border-b">
            <SheetTitle>Метки</SheetTitle>
            <SheetDescription className="sr-only">Задачи с выбранными метками</SheetDescription>
          </SheetHeader>
          <div className="label-filter-sheet">
            <div className="label-filter-list">
              {tags.map(tag => (
                <label key={tag} className="label-filter-row" data-disabled={tag === own || undefined}>
                  <Hash /><span>{tag}</span>
                  <Checkbox checked={selected.includes(tag)} disabled={tag === own} aria-label={`#${tag}`} onCheckedChange={() => toggle(tag)} />
                </label>
              ))}
            </div>
            {selected.length > 1 && (
              <div className="label-filter-match">
                <span>Показывать задачи, где есть</span>
                <div className="filter-segment" role="radiogroup" aria-label="Условие меток">
                  {(["any", "all"] as const).map(option => (
                    <Button key={option} variant={match === option ? "secondary" : "ghost"} size="sm" role="radio" aria-checked={match === option}
                      onClick={() => setMatch(option)}>{option === "any" ? "Любая" : "Все"}</Button>
                  ))}
                </div>
              </div>
            )}
            <Button className="label-filter-done" onClick={() => setOpen(false)}>Готово</Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round(seconds % 3600 / 60);
  return hours ? `${hours} ч ${minutes} мин` : `${minutes} мин`;
}

export function DeskWorkspace(props: WorkspaceProps) {
  const { scope, tasks, createTask, onScope, quickAdd, quickDate, sidebarHidden, filter = noFilter, onFilter, actions, projectSummary, openReport } = props;
  const [quick, setQuick] = useState("");
  const [renaming, setRenaming] = useState(false);
  const project = projects.find(project => project.id === scope);
  const label = scope.startsWith("tag:") ? scope.slice(4) : "";
  const archived = !!project?.archived;
  const filters = !!onFilter && scope !== "trash";
  const visible = filters ? filteredTasks(tasks, scope, filter) : scopedTasks(tasks, scope);
  const overdue = scope === "today" ? visible.filter(item => item.date < todayKey && item.task.schedule.repeat === "none") : [];
  const remaining = visible.filter(item => !overdue.includes(item));
  const inbox = { id: "", name: "Входящие" };
  // «Входящие» is the last group on every platform (M14, 22.12.2026).
  const orderedProjects = [...activeProjects(), inbox];
  const grouped = (scope === "all" || scope === "today") && orderedProjects.map(project => ({
    ...project, items: remaining.filter(item => item.task.project === project.id),
  })).filter(group => group.items.length);
  const row = (item: RowItem) => <TaskRow key={`${item.task.id}:${item.date}`} item={item} readOnly={archived} {...props} />;
  const heading = filters ? filterTitle(scope, filter) : { title: scopeName(scope), context: [] };

  return (
    <div className="desk-workspace">
      <header className="workspace-heading">
        <div className="min-w-0">
          <div className={cn("mobile-scopes mb-4", sidebarHidden && "visible-scopes")}><ScopeMenu scope={scope} onScope={onScope} /></div>
          <div className="meta-line">{project && <ProjectDot project={project.id} />}{project ? (archived ? "Проект · в архиве" : "Проект") : format(today, "EEEE, d MMMM", { locale: ru })}</div>
          {renaming && project && actions ? (
            <div className="heading-rename"><InlineName value={project.name} label="Название проекта" onDone={name => { if (name) actions.renameProject(project.id, name); setRenaming(false); }} /></div>
          ) : renaming && label && actions ? (
            <div className="heading-rename"><InlineName value={label} label="Название метки" onDone={name => { if (name) actions.renameLabel(label, name); setRenaming(false); }} /></div>
          ) : (
            <h1>{heading.title}{heading.context.length > 0 && <span className="heading-context"> · {heading.context.join(" · ")}</span>}</h1>
          )}
          {project && projectSummary && (
            <div className="project-summary">
              <span>За неделю: {duration(projectSummary.seconds)} · {projectSummary.pomodoros} {plural(projectSummary.pomodoros, "полный помодоро", "полных помодоро", "полных помодоро")}</span>
              <Button variant="ghost" size="xs" onClick={() => openReport?.(project.id)}><BarChart3 /> Открыть в отчёте</Button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {project && actions && !archived && (
            <ProjectMenu project={project} actions={actions} rename={() => setRenaming(true)}
              trigger={<Button variant="ghost" size="icon-sm" className={isPhonePreview ? "heading-more" : "workspace-add"} aria-label={`Меню проекта ${project.name}`}><Ellipsis /></Button>} />
          )}
          {/* M13 (#136): the phone opens the menu of a label from the heading of its list. */}
          {isPhonePreview && label && actions && (
            <LabelMenu name={label} actions={actions} rename={() => setRenaming(true)}
              trigger={<Button variant="ghost" size="icon-sm" className="heading-more" aria-label={`Меню метки ${label}`}><Ellipsis /></Button>} />
          )}
          {!archived && <Button size="sm" className="workspace-add" aria-label="Новая задача" onClick={() => createTask()}><Plus /> <span>Новая задача</span></Button>}
        </div>
      </header>
      <div className="desk-content">
        {archived && actions && (
          <div className="archive-banner" role="note">
            <Archive /><span>Проект в архиве. Задачи доступны только для просмотра и не попадают в общие списки и календарь.</span>
            <Button size="xs" variant="secondary" onClick={() => actions.archiveProject(project.id, false)}><RotateCcw /> Восстановить</Button>
          </div>
        )}
        {scope !== "trash" && scope !== "done" && !archived && (
          <form className="quick-add" onSubmit={event => { event.preventDefault(); if (quick.trim()) { quickAdd(quick.trim()); setQuick(""); } }}>
            <Plus />
            <Input id="quick-task" aria-label="Быстро добавить задачу" placeholder="Добавить задачу…" value={quick} onChange={event => setQuick(event.target.value)} />
            <span className="quick-context">{project?.name ?? "Входящие"} · {dateLabel(quickDate, true)}</span>
            {quick.trim() && <Button type="submit" size="xs">Добавить</Button>}
          </form>
        )}
        {filters && onFilter && !archived && <ListFilters scope={scope} filter={filter} onFilter={onFilter} count={visible.length} />}
        {!visible.length && <EmptyList scope={scope} storageEmpty={!tasks.some(task => !task.deleted)} filter={filters ? filter : noFilter}
          reset={() => onFilter?.({ ...noFilter, labels: scope.startsWith("tag:") ? [scope.slice(4)] : [] })} />}
        {overdue.length > 0 && <TaskGroup title="Просроченные" count={overdue.length}>{overdue.map(row)}</TaskGroup>}
        {grouped ? grouped.map(group => (
          <TaskGroup key={group.id} title={group.name} count={openCount(group.items)}
            glyph={isPhonePreview && !group.id ? undefined : <ProjectDot project={group.id} />}>{group.items.map(row)}</TaskGroup>
        )) : remaining.map(row)}
      </div>
    </div>
  );
}

type Drag = { ref: TaskRef; weekly: boolean };

// Beside the month (#169): open tasks without a day and this week's weekly occurrences without a
// day, both collapsible, both drop targets for «Без даты» (Q8 (#136)).
function CalendarGroup({ title, items, open, toggle, over, drop, children }: {
  title: string; items: number; open: boolean; toggle: () => void; over?: boolean;
  drop?: { onDragOver: (event: DragEvent) => void; onDragLeave: () => void; onDrop: () => void };
  children: ReactNode;
}) {
  return (
    <section className={cn("calendar-group", over && "is-drop-target")} {...drop}>
      <button className="calendar-group-heading" aria-expanded={open} onClick={toggle}>
        <ChevronRight /><span>{title}</span><small>{items}</small>
      </button>
      {open && <div className="calendar-group-items">{children}</div>}
    </section>
  );
}

export function MonthWorkspace({ tasks, createTask, moveTask, ...actions }: RowActions & {
  tasks: Task[]; createTask: (date?: string) => void; moveTask?: (ref: TaskRef, day: string) => void;
}) {
  const [month, setMonth] = useState(today);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [groups, setGroups] = useState({ undated: true, week: true });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [moved, setMoved] = useState<TaskRef | null>(null);
  const days = eachDayOfInterval({ start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }), end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }) });
  const live = tasks.filter(task => !task.deleted && !isArchived(task.project));
  // A weekly occurrence shows on a day only once it has one (#167).
  const occursOn = (task: Task, day: Date) => isWeekly(task) ? weekDayOf(task, weekOf(day)) === keyOf(day) : occurs(task.schedule, day);
  const refOn = (task: Task, day: Date) => ({ id: task.id, date: isWeekly(task) ? weekOf(day) : keyOf(day) });
  const itemsFor = (day: Date) => live.filter(task =>
    occursOn(task, day) && (showDone || !doneAt(task, refOn(task, day).date))
  );
  const undated = live.filter(task => task.schedule.repeat === "none" && !task.schedule.date && !task.done);
  const weekly = live.filter(task => isWeekly(task) && task.schedule.date <= keyOf(addDays(dateOf(thisWeek) ?? today, 6)) &&
    !weekDayOf(task, thisWeek) && !doneAt(task, thisWeek) && !skippedAt(task, thisWeek));
  // Previews of a one-off task and of a weekly occurrence move; a daily occurrence moves in
  // «Расписание» (#165).
  const draggable = (task: Task) => !isPhonePreview && !!moveTask && (task.schedule.repeat === "none" || isWeekly(task));
  const dragProps = (task: Task, ref: TaskRef) => draggable(task) ? {
    draggable: true,
    onDragStart: (event: DragEvent) => { event.dataTransfer.effectAllowed = "move"; setDrag({ ref, weekly: isWeekly(task) }); },
    onDragEnd: () => { setDrag(null); setOver(null); },
  } : {};
  function dropOn(day: string) {
    if (!drag || !moveTask) return;
    moveTask(drag.ref, day);
    setMoved({ id: drag.ref.id, date: day || drag.ref.date });
    setDrag(null);
    setOver(null);
  }
  const target = (key: string) => moveTask ? {
    onDragOver: (event: DragEvent) => { if (!drag) return; event.preventDefault(); setOver(key); },
    onDragLeave: () => setOver(current => current === key ? null : current),
    onDrop: () => dropOn(key === "undated" ? "" : key),
  } : undefined;
  const sideRow = (task: Task, ref: TaskRef) => (
    <button key={task.id} className={cn("calendar-side-task", moved?.id === task.id && "just-moved")} {...dragProps(task, ref)}
      onClick={() => actions.openTask(ref)}><ProjectDot project={task.project} /><span>{task.title}</span></button>
  );

  return (
    <section className="module-page calendar-page">
      <div className="module-heading">
        <div>
          {selectedDay && <Button variant="ghost" size="sm" className="-ml-2 mb-2" onClick={() => setSelectedDay(null)}><ArrowLeft /> К месяцу</Button>}
          <h1>{selectedDay ? format(selectedDay, "d MMMM", { locale: ru }) : monthLabel(month)}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Предыдущий месяц" onClick={() => { setMonth(addMonths(month, -1)); setSelectedDay(null); }}><ChevronLeft /></Button>
          <Button variant="secondary" size="sm" onClick={() => { setMonth(today); setSelectedDay(null); }}>Сегодня</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Следующий месяц" onClick={() => { setMonth(addMonths(month, 1)); setSelectedDay(null); }}><ChevronRight /></Button>
        </div>
      </div>
      <label className="calendar-filter"><Checkbox checked={showDone} onCheckedChange={value => setShowDone(value === true)} /> Показывать выполненные</label>
      {selectedDay ? (
        <div className="calendar-day-list">
          {itemsFor(selectedDay).map(task => <TaskRow key={task.id} item={{ task, date: refOn(task, selectedDay).date }} {...actions} />)}
          <Button variant="secondary" size="sm" className="mt-4" onClick={() => createTask(keyOf(selectedDay))}><Plus /> Добавить задачу</Button>
        </div>
      ) : (
        <div className={cn("calendar-layout", !isPhonePreview && moveTask && "has-side")}>
          <div className="month-scroller">
            <div className={cn("month-grid", drag && "is-dragging")}>
              {days.slice(0, 7).map(day => <div className="month-weekday" key={keyOf(day)}>{format(day, "EEEEEE", { locale: ru })}</div>)}
              {days.map(day => {
                const date = keyOf(day);
                const items = itemsFor(day);
                return (
                  <div className={cn("month-day", date === todayKey && "is-today", day.getMonth() !== month.getMonth() && "outside", over === date && "is-drop-target")} key={date} {...target(date)}>
                    <div className="flex items-center justify-between gap-1">
                      <Button variant="ghost" size="icon-xs" aria-label={`Задачи на ${dateLabel(date)}`} onClick={() => setSelectedDay(day)}>{day.getDate()}</Button>
                      <Button variant="ghost" size="icon-xs" aria-label={`Добавить задачу на ${dateLabel(date)}`} onClick={() => createTask(date)}><Plus /></Button>
                    </div>
                    {items.slice(0, 2).map(task => {
                      const ref = refOn(task, day);
                      return (
                        <button key={task.id} className={cn("month-task", doneAt(task, ref.date) && "line-through text-muted-foreground", moved?.id === task.id && moved.date === date && "just-moved")}
                          {...dragProps(task, ref)} onClick={() => actions.openTask(ref)}><ProjectDot project={task.project} /><span>{task.title}</span></button>
                      );
                    })}
                    {items.length > 2 && <Button variant="ghost" size="xs" onClick={() => setSelectedDay(day)}>Ещё {items.length - 2}</Button>}
                  </div>
                );
              })}
            </div>
          </div>
          {!isPhonePreview && moveTask && (
            <aside className="calendar-side" aria-label="Задачи без дня">
              <CalendarGroup title="Без даты" items={undated.length} open={groups.undated} over={over === "undated"} drop={target("undated")}
                toggle={() => setGroups(value => ({ ...value, undated: !value.undated }))}>
                {undated.length ? undated.map(task => sideRow(task, { id: task.id, date: "" })) : <p className="calendar-side-empty">Все задачи с датой</p>}
              </CalendarGroup>
              <CalendarGroup title="На этой неделе · день не выбран" items={weekly.length} open={groups.week}
                toggle={() => setGroups(value => ({ ...value, week: !value.week }))}>
                {weekly.length ? weekly.map(task => sideRow(task, { id: task.id, date: thisWeek })) : <p className="calendar-side-empty">Недельных дел без дня нет</p>}
              </CalendarGroup>
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
