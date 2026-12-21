import { useState, type ReactNode } from "react";
import { addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";
import { Archive, ArrowLeft, CalendarDays, CalendarRange, ChevronDown, ChevronLeft, ChevronRight, CircleDot, Hash, Inbox, Layers, List, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { Tool } from "./focus-state";
import { checkedMoment, dateLabel, dateOf, doneAt, keyOf, occurs, projects, tags, today, todayKey, type Task, type TaskRef } from "./model";
import { monthLabel, PriorityFlag, ProjectDot, TaskMeta, ToolMenu } from "./task-panels";
import { isPhonePreview } from "./preview-platform";

const periods = [
  ["all", "Все задачи", Layers],
  ["today", "Сегодня", CircleDot],
  ["tomorrow", "Завтра", CalendarDays],
  ["next", "Следующие 7 дней", CalendarRange],
  ["inbox", "Входящие", Inbox],
] as const;
const bottomItems = [["done", "Выполненные", Archive], ["trash", "Удалённые", Trash2]] as const;
type RowItem = { task: Task; date: string };
const tomorrow = keyOf(addDays(today, 1));
const weekDays = Array.from({ length: 7 }, (_, index) => addDays(today, index));

export function scopeName(scope: string) {
  return [...periods, ...bottomItems].find(([id]) => id === scope)?.[1] ??
    projects.find(project => project.id === scope)?.name ??
    (scope.startsWith("tag:") ? `#${scope.slice(4)}` : "Все задачи");
}

export function findOccurrence(task: Task, scope: string) {
  if (task.schedule.repeat === "none" || !task.schedule.date) return task.schedule.date;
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
  const live = tasks.filter(task => !task.deleted);
  const range = dayRanges[scope];
  const items: RowItem[] = range ? live.flatMap(task => {
    const [from, to] = range;
    if (task.schedule.repeat === "none") {
      const date = task.schedule.date;
      const inRange = date >= from && date <= to;
      const overdue = scope === "today" && !task.done && date && date < todayKey;
      return inRange || overdue ? [{ task, date }] : [];
    }
    const open = findOccurrence(task, scope);
    const done = task.completedDates.filter(date => date >= from && date <= to);
    return [...(open ? [open] : []), ...done].map(date => ({ task, date }));
  }) : live.filter(task =>
    !(task.done && task.schedule.repeat === "none") && (
      scope === "all" || (scope === "inbox" && !task.project) ||
      (scope.startsWith("tag:") ? task.tags.includes(scope.slice(4)) : task.project === scope))
  ).flatMap(task => {
    const date = findOccurrence(task, scope);
    return date || task.schedule.repeat === "none" ? [{ task, date }] : [];
  });
  const day = (date: string) => date || "9999-99-99";
  const time = (item: RowItem) => item.task.schedule.time || "99:99";
  return items.sort((a, b) =>
    day(a.date).localeCompare(day(b.date)) || time(a).localeCompare(time(b)) ||
    (created.get(a.task.id) ?? 0) - (created.get(b.task.id) ?? 0)
  );
}

export const openCount = (items: RowItem[]) => items.filter(item => !doneAt(item.task, item.date)).length;

type ScopeProps = { scope: string; onScope: (scope: string) => void };

export function Sidebar({ scope, onScope, tasks }: ScopeProps & { tasks: Task[] }) {
  return (
    <aside className="sidebar desktop-sidebar" aria-label="Списки и проекты">
      <nav className="sidebar-nav" aria-label="Списки">
        {periods.map(([id, name, Icon]) => (
          <Button key={id} variant="ghost" aria-current={scope === id ? "page" : undefined} onClick={() => onScope(id)} className="side-link">
            <Icon /> <span>{name}</span><small>{openCount(scopedTasks(tasks, id)) || ""}</small>
          </Button>
        ))}
      </nav>
      <section className="side-group">
        <h2>Проекты</h2>
        {projects.map(project => (
          <Button key={project.id} variant="ghost" aria-current={scope === project.id ? "page" : undefined} onClick={() => onScope(project.id)} className="side-link">
            <ProjectDot project={project.id} /><span>{project.name}</span>
          </Button>
        ))}
      </section>
      <section className="side-group">
        <h2>Метки</h2>
        {tags.map(tag => (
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
        {projects.map(project => <DropdownMenuItem key={project.id} onSelect={() => onScope(project.id)}><ProjectDot project={project.id} />{project.name}</DropdownMenuItem>)}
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
  openTask: (ref: TaskRef) => void;
  setDone: (ref: TaskRef, done: boolean) => void;
  restoreTask: (id: string) => void;
  startTool: (ref: TaskRef, tool: Tool) => void;
  configurePomodoro: (ref: TaskRef) => void;
};
type WorkspaceProps = ScopeProps & RowActions & {
  tasks: Task[]; createTask: (date?: string) => void; quickAdd: (title: string) => void; quickDate: string; sidebarHidden: boolean;
};

export function TaskRow({ item, selected, openTask, setDone, restoreTask, startTool, configurePomodoro }: RowActions & { item: RowItem }) {
  const { task, date } = item;
  const ref = { id: task.id, date };
  const active = selected?.id === task.id && (task.schedule.repeat === "none" || selected.date === date);
  const done = doneAt(task, date);
  return (
    <div className={cn("task-row", active && "selected")}>
      {task.deleted ?
        <Button variant="ghost" size="icon-xs" aria-label={`Восстановить: ${task.title}`} onClick={() => restoreTask(task.id)}><RotateCcw /></Button> :
        <Checkbox checked={done} onCheckedChange={value => setDone(ref, value === true)} aria-label={`Выполнено: ${task.title}`} />}
      <button className="task-open" onClick={() => openTask(ref)} aria-current={active ? "true" : undefined}>
        <span className={cn("task-title", done && "line-through text-muted-foreground")}>{task.title}</span>
        <TaskMeta task={task} date={date} />
      </button>
      {task.priority !== "none" && <PriorityFlag priority={task.priority} />}
      {!task.deleted && !done && <ToolMenu iconOnly label={task.title} start={tool => startTool(ref, tool)} configure={() => configurePomodoro(ref)} />}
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
function EmptyList({ scope, storageEmpty }: { scope: string; storageEmpty: boolean }) {
  const dayHint = isPhonePreview ? "Добавьте задачу кнопкой ＋" : undefined;
  const [title, hint] =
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

export function DeskWorkspace(props: WorkspaceProps) {
  const { scope, tasks, createTask, onScope, quickAdd, quickDate, sidebarHidden } = props;
  const [quick, setQuick] = useState("");
  const project = projects.find(project => project.id === scope);
  const visible = scopedTasks(tasks, scope);
  const overdue = scope === "today" ? visible.filter(item => item.date < todayKey && item.task.schedule.repeat === "none") : [];
  const remaining = visible.filter(item => !overdue.includes(item));
  const inbox = { id: "", name: "Входящие" };
  const orderedProjects = isPhonePreview ? [inbox, ...projects] : [...projects, inbox];
  const grouped = (scope === "all" || scope === "today") && orderedProjects.map(project => ({
    ...project, items: remaining.filter(item => item.task.project === project.id),
  })).filter(group => group.items.length);
  const row = (item: RowItem) => <TaskRow key={`${item.task.id}:${item.date}`} item={item} {...props} />;

  return (
    <div className="desk-workspace">
      <header className="workspace-heading">
        <div>
          <div className={cn("mobile-scopes mb-4", sidebarHidden && "visible-scopes")}><ScopeMenu scope={scope} onScope={onScope} /></div>
          <div className="meta-line">{project && <ProjectDot project={project.id} />}{project ? "Проект" : format(today, "EEEE, d MMMM", { locale: ru })}</div>
          <h1>{scopeName(scope)}</h1>
        </div>
        <Button size="sm" className="workspace-add" aria-label="Новая задача" onClick={() => createTask()}><Plus /> <span>Новая задача</span></Button>
      </header>
      <div className="desk-content">
        {scope !== "trash" && scope !== "done" && (
          <form className="quick-add" onSubmit={event => { event.preventDefault(); if (quick.trim()) { quickAdd(quick.trim()); setQuick(""); } }}>
            <Plus />
            <Input id="quick-task" aria-label="Быстро добавить задачу" placeholder="Добавить задачу…" value={quick} onChange={event => setQuick(event.target.value)} />
            <span className="quick-context">{project?.name ?? "Входящие"} · {dateLabel(quickDate, true)}</span>
            {quick.trim() && <Button type="submit" size="xs">Добавить</Button>}
          </form>
        )}
        {!visible.length && <EmptyList scope={scope} storageEmpty={!tasks.some(task => !task.deleted)} />}
        {overdue.length > 0 && <TaskGroup title="Просроченные" count={overdue.length}>{overdue.map(row)}</TaskGroup>}
        {grouped ? grouped.map(group => (
          <TaskGroup key={group.id} title={group.name} count={openCount(group.items)}
            glyph={isPhonePreview && !group.id ? undefined : <ProjectDot project={group.id} />}>{group.items.map(row)}</TaskGroup>
        )) : remaining.map(row)}
      </div>
    </div>
  );
}

export function MonthWorkspace({ tasks, createTask, ...actions }: RowActions & { tasks: Task[]; createTask: (date?: string) => void }) {
  const [month, setMonth] = useState(today);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [showDone, setShowDone] = useState(false);
  const days = eachDayOfInterval({ start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }), end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }) });
  const itemsFor = (day: Date) => tasks.filter(task =>
    !task.deleted && occurs(task.schedule, day) && (showDone || !doneAt(task, keyOf(day)))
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
          {itemsFor(selectedDay).map(task => <TaskRow key={task.id} item={{ task, date: keyOf(selectedDay) }} {...actions} />)}
          <Button variant="secondary" size="sm" className="mt-4" onClick={() => createTask(keyOf(selectedDay))}><Plus /> Добавить задачу</Button>
        </div>
      ) : (
        <div className="month-scroller">
          <div className="month-grid">
            {days.slice(0, 7).map(day => <div className="month-weekday" key={keyOf(day)}>{format(day, "EEEEEE", { locale: ru })}</div>)}
            {days.map(day => {
              const date = keyOf(day);
              const items = itemsFor(day);
              return (
                <div className={cn("month-day", date === todayKey && "is-today", day.getMonth() !== month.getMonth() && "outside")} key={date}>
                  <div className="flex items-center justify-between gap-1">
                    <Button variant="ghost" size="icon-xs" aria-label={`Задачи на ${dateLabel(date)}`} onClick={() => setSelectedDay(day)}>{day.getDate()}</Button>
                    <Button variant="ghost" size="icon-xs" aria-label={`Добавить задачу на ${dateLabel(date)}`} onClick={() => createTask(date)}><Plus /></Button>
                  </div>
                  {items.slice(0, 2).map(task => (
                    <button key={task.id} className={cn("month-task", doneAt(task, date) && "line-through text-muted-foreground")} onClick={() => actions.openTask({ id: task.id, date })}><ProjectDot project={task.project} /><span>{task.title}</span></button>
                  ))}
                  {items.length > 2 && <Button variant="ghost" size="xs" onClick={() => setSelectedDay(day)}>Ещё {items.length - 2}</Button>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
