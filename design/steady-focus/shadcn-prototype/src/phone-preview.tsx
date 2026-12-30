import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";
import {
  Activity, ArrowLeft, CalendarSearch, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Coffee, Menu, Pause, Plus, Search,
  SlidersHorizontal, Timer,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { AndroidFocusChip } from "./android-preview";
import { clockText, type Focus } from "./focus-state";
import { dateLabel, dateOf, doneAt, isArchived, isWeekly, keyOf, occurs, projectColor, projects, skippedAt, thisWeek, today, todayKey, weekDayOf, weekOf, type Task } from "./model";
import { isAndroidPreview } from "./preview-platform";
import { monthLabel } from "./task-panels";
import { TaskRow, type RowActions } from "./workspace";

// The Dynamic Island belongs to the system: the app draws nothing in it (M3 (#136)).
function PhoneIsland() {
  return <div className="ios-system-area"><div className="ios-island ios-island-idle" aria-hidden="true"><i /></div></div>;
}

// The session of the iPhone shows as a capsule in the header of the app (#220, M3 (#136)): the time
// and the state, «Повторить» while its result is not saved (#226).
export function PhoneSessionCapsule({ focus, openFocus }: { focus: Focus; openFocus: () => void }) {
  const session = focus.session;
  if (!session) return null;
  const paused = session.since === null;
  const resting = session.phase === "break";
  const time = clockText(focus.seconds);
  if (focus.saveError) return (
    <button className="ios-session-capsule" data-status="error" onClick={focus.retrySave}
      aria-label={`Не удалось сохранить сессию, ${time}. Повторить`}><CircleAlert aria-hidden="true" /><span>Повторить</span></button>
  );
  const Icon = paused ? Pause : resting ? Coffee : Timer;
  const status = session.ready ? "Ожидание" : paused ? "Пауза" : resting ? "Отдых" : "Фокус";
  return (
    <button className="ios-session-capsule" data-status={paused ? "paused" : resting ? "rest" : "active"}
      onClick={openFocus} aria-label={`Открыть фокус: ${status}, ${time}`}><Icon aria-hidden="true" /><span>{time}</span></button>
  );
}

export function PhoneHeader({ focus, openFocus, openLists, openSearch, page }: {
  focus: Focus;
  openFocus: () => void;
  openLists: () => void;
  openSearch: () => void;
  page?: { title: string; onBack: () => void; busy?: boolean };
}) {
  return (
    <header className="ios-header">
      {isAndroidPreview ? <AndroidFocusChip focus={focus} openFocus={openFocus} /> : <PhoneIsland />}
      {page ? <div className="ios-toolbar phone-settings-toolbar">
        <Button variant="ghost" size="icon" aria-label="Назад" disabled={page.busy} onClick={page.onBack}><ArrowLeft /></Button>
        <h1>{page.title}</h1>
      </div> : <div className="ios-toolbar">
        <Button variant="ghost" size="icon" aria-label="Списки и проекты" onClick={openLists}><Menu /></Button>
        {!isAndroidPreview && focus.session ? <PhoneSessionCapsule focus={focus} openFocus={openFocus} /> :
          <div className="brand"><span className="brand-icon"><Activity /></span>Steady</div>}
        <Button variant="ghost" size="icon" aria-label="Поиск" onClick={openSearch}><Search /></Button>
      </div>}
    </header>
  );
}

export function PhoneFocusScreen({ children, focus, open, onOpenChange }: {
  children: ReactNode;
  focus: Focus;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const returnFocus = useRef<HTMLElement | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="ios-focus-screen" showCloseButton={false} data-session={!!focus.session}
        onPointerDownOutside={event => event.preventDefault()}
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          const menuTriggerId = active?.closest("[role=menu]")?.getAttribute("aria-labelledby");
          const trigger = menuTriggerId ? document.getElementById(menuTriggerId) : active;
          returnFocus.current = trigger instanceof HTMLElement ? trigger : null;
        }}
        onCloseAutoFocus={event => {
          if (!returnFocus.current?.isConnected) return;
          event.preventDefault();
          returnFocus.current.focus({ preventScroll: true });
        }}>
        <header className="ios-header">
          {isAndroidPreview ? <AndroidFocusChip focus={focus} /> : <PhoneIsland />}
          <div className="ios-toolbar">
            <DialogClose asChild>
              <Button variant="ghost" size="icon" aria-label="Свернуть фокус"><ChevronDown /></Button>
            </DialogClose>
            <DialogTitle>Фокус</DialogTitle>
          </div>
          <DialogDescription className="sr-only">Таймер текущей задачи</DialogDescription>
        </header>
        <div className="ios-focus-body">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

export function PhoneNewTask({ onClick }: { onClick: () => void }) {
  return <Button className="ios-add" size="icon" aria-label="Новая задача" onClick={onClick}><Plus /></Button>;
}

// The MVP create sheet of the phone (#147): a title and «Готово». The task goes to the day and
// project of the list, which the line under the field names like the Mac quick add. «Подробнее»
// opens the full form with the same draft (M9 (#136)).
export function PhoneQuickCreate({ draft, update, save, more }: {
  draft: Task;
  update: (patch: Partial<Task>) => void;
  save: () => void;
  more: () => void;
}) {
  const titleId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const project = projects.find(item => item.id === draft.project);
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), []);
  return (
    <form className="task-details ios-quick-create" onSubmit={event => {
      event.preventDefault();
      if (draft.title.trim()) save();
    }}>
      <label className="setting-label" htmlFor={titleId}>
        Название
        <Input ref={titleRef} id={titleId} placeholder="Что нужно сделать?" value={draft.title}
          onChange={event => update({ title: event.target.value })} />
      </label>
      <div className="ios-quick-create-footer">
        <span className="ios-quick-create-context">{project?.name ?? "Входящие"} · {dateLabel(draft.schedule.date, true)}</span>
        <Button type="button" variant="ghost" className="ml-auto" onClick={more}>Подробнее</Button>
        <Button type="submit" disabled={!draft.title.trim()}>Готово</Button>
      </div>
    </form>
  );
}

const weekOptions = { weekStartsOn: 1 } as const;
const weekdays = eachDayOfInterval({ start: startOfWeek(today, weekOptions), end: endOfWeek(today, weekOptions) });

function monthDays(month: Date) {
  return eachDayOfInterval({
    start: startOfWeek(startOfMonth(month), weekOptions),
    end: endOfWeek(endOfMonth(month), weekOptions),
  });
}

function eventDayLabel(date: Date) {
  return format(date, "d MMMM yyyy", { locale: ru });
}

// The calendar of the phone MVP is a month with the chosen day under it (M6 (#136)); the menu of the
// view keeps «Показывать выполненные» only. Under the day: open tasks without a day and this week's
// weekly occurrences without a day (#221), moved by «Расписание», not by dragging (M7).
export function PhoneCalendar({ tasks, createTask, ...actions }: RowActions & {
  tasks: Task[];
  createTask: (date: string) => void;
}) {
  const [date, setDate] = useState(today);
  const [showDone, setShowDone] = useState(false);
  const [groups, setGroups] = useState({ undated: true, week: true });
  const dateKey = keyOf(date);
  const live = tasks.filter(task => !task.deleted && !isArchived(task.project));
  const undated = live.filter(task => task.schedule.repeat === "none" && !task.schedule.date && !task.done);
  const weekly = live.filter(task => isWeekly(task) && task.schedule.date <= keyOf(addDays(dateOf(thisWeek) ?? today, 6)) &&
    !weekDayOf(task, thisWeek) && !doneAt(task, thisWeek) && !skippedAt(task, thisWeek));

  // A weekly occurrence shows on a day only once it has one (#167).
  function tasksFor(day: Date) {
    return live.filter(task => (isWeekly(task) ? weekDayOf(task, weekOf(day)) === keyOf(day) : occurs(task.schedule, day)) &&
      (showDone || !doneAt(task, isWeekly(task) ? weekOf(day) : keyOf(day))));
  }

  function dateButton(day: Date) {
    const key = keyOf(day);
    const items = tasksFor(day);
    const outside = day.getMonth() !== date.getMonth();
    return (
      <button key={key} className="ios-date" data-outside={outside || undefined} aria-current={key === todayKey ? "date" : undefined}
        aria-pressed={key === dateKey} aria-label={eventDayLabel(day)} onClick={() => setDate(day)}>
        <span>{day.getDate()}</span>
        <span className="ios-date-dots" aria-hidden="true">{items.slice(0, 3).map(task =>
          <i className="project-dot" style={{ background: projectColor(task.project) ?? "var(--muted-foreground)" }} key={task.id} />)}</span>
      </button>
    );
  }

  const items = tasksFor(date);
  const group = (id: keyof typeof groups, title: string, rows: Task[], refDate: string, empty: string) => (
    <section className="ios-agenda ios-calendar-group">
      <h2><button className="group-heading ios-group-toggle" aria-expanded={groups[id]} onClick={() => setGroups(value => ({ ...value, [id]: !value[id] }))}>
        <span>{title}</span><small>{rows.length}</small><ChevronDown />
      </button></h2>
      {groups[id] && (rows.length ? rows.map(task => <TaskRow key={task.id} item={{ task, date: refDate }} {...actions} />) :
        <p className="ios-agenda-empty">{empty}</p>)}
    </section>
  );

  return (
    <section className="module-page ios-calendar">
      <div className="ios-calendar-heading">
        <div><p className="meta-line">Календарь</p><h1>{monthLabel(date)}</h1></div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label="Вид календаря" className="ios-view-button"><SlidersHorizontal /><ChevronDown /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="ios-calendar-menu">
            <DropdownMenuCheckboxItem checked={showDone} onCheckedChange={setShowDone}>Показывать выполненные</DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="ios-calendar-controls">
        <Button variant="ghost" size="icon" aria-label="Предыдущий месяц" onClick={() => setDate(value => addMonths(value, -1))}><ChevronLeft /></Button>
        <Button variant="ghost" onClick={() => setDate(today)}><CalendarSearch />Сегодня</Button>
        <Button variant="ghost" size="icon" aria-label="Следующий месяц" onClick={() => setDate(value => addMonths(value, 1))}><ChevronRight /></Button>
      </div>
      <div className="ios-date-grid">
        {weekdays.map(day => <span className="ios-weekday" key={keyOf(day)}>{format(day, "EEEEEE", { locale: ru })}</span>)}
        {monthDays(date).map(dateButton)}
      </div>
      <section className="ios-agenda">
        <h2>{dateKey === todayKey ? "Сегодня" : dateLabel(dateKey)}<span>{format(date, "EEEE", { locale: ru })}</span></h2>
        {items.length ? items.map(task =>
          <TaskRow key={task.id} item={{ task, date: isWeekly(task) ? weekOf(date) : dateKey }} {...actions} />) :
          <p className="ios-agenda-empty">На этот день задач нет</p>}
      </section>
      {group("undated", "Без даты", undated, "", "Все задачи с датой")}
      {group("week", "На этой неделе · день не выбран", weekly, thisWeek, "Недельных дел без дня нет")}
      <PhoneNewTask onClick={() => createTask(dateKey)} />
    </section>
  );
}
