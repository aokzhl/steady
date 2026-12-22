import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  addDays, addMonths, addYears, eachDayOfInterval, endOfMonth, endOfWeek, format,
  startOfMonth, startOfWeek, startOfYear,
} from "date-fns";
import { ru } from "date-fns/locale";
import {
  Activity, ArrowLeft, CalendarDays, CalendarRange, CalendarSearch, ChevronDown, ChevronLeft, ChevronRight,
  Coffee, Grid3X3, List, Menu, Pause, Plus, Search, Timer,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { AndroidFocusChip } from "./android-preview";
import { clockText, type Focus } from "./focus-state";
import { dateLabel, doneAt, keyOf, occurs, projectColor, projects, today, todayKey, type Task } from "./model";
import { isAndroidPreview } from "./preview-platform";
import { monthLabel } from "./task-panels";
import { TaskRow, type RowActions } from "./workspace";

function PhoneIsland({ focus, openFocus }: { focus: Focus; openFocus?: () => void }) {
  const session = focus.session;
  const paused = session?.since === null;
  const resting = session?.phase === "break";
  const Icon = paused ? Pause : resting ? Coffee : Timer;
  const status = session?.ready ? "Ожидание" : paused ? "Пауза" : resting ? "Отдых" : "Фокус";
  const time = clockText(focus.seconds);
  const appearance = paused ? "paused" : resting ? "rest" : "active";
  const readout = <><Icon aria-hidden="true" /><i aria-hidden="true" /><span>{time}</span></>;

  return (
    <div className="ios-system-area">
      {!session ? <div className="ios-island ios-island-idle" aria-hidden="true"><i /></div> :
        openFocus ? (
          <button className="ios-island" data-status={appearance}
            onClick={openFocus} aria-label={`Открыть фокус: ${status}, ${time}`}>{readout}</button>
        ) : <div className="ios-island" data-status={appearance} aria-hidden="true">{readout}</div>}
    </div>
  );
}

export function PhoneHeader({ focus, openFocus, openLists, openSearch, page }: {
  focus: Focus;
  openFocus: () => void;
  openLists: () => void;
  openSearch: () => void;
  page?: { title: string; onBack: () => void };
}) {
  return (
    <header className="ios-header">
      {isAndroidPreview ? <AndroidFocusChip focus={focus} openFocus={openFocus} /> :
        <PhoneIsland focus={focus} openFocus={openFocus} />}
      {page ? <div className="ios-toolbar phone-settings-toolbar">
        <Button variant="ghost" size="icon" aria-label="Назад" onClick={page.onBack}><ArrowLeft /></Button>
        <h1>{page.title}</h1>
      </div> : <div className="ios-toolbar">
        <Button variant="ghost" size="icon" aria-label="Списки и проекты" onClick={openLists}><Menu /></Button>
        <div className="brand"><span className="brand-icon"><Activity /></span>Steady</div>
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
          {isAndroidPreview ? <AndroidFocusChip focus={focus} /> : <PhoneIsland focus={focus} />}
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

const views = [
  ["list", "Список", List],
  ["year", "Год", Grid3X3],
  ["month", "Месяц", CalendarDays],
  ["week", "Неделя", CalendarRange],
  ["three", "3 дня", CalendarRange],
  ["day", "День", CalendarDays],
] as const;
type CalendarView = (typeof views)[number][0];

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

export function PhoneCalendar({ tasks, createTask, ...actions }: RowActions & {
  tasks: Task[];
  createTask: (date: string) => void;
}) {
  const [view, setView] = useState<CalendarView>("month");
  const [date, setDate] = useState(today);
  const [threeDayStart, setThreeDayStart] = useState(today);
  const [showDone, setShowDone] = useState(false);
  const [, modeLabel, ModeIcon] = views.find(([id]) => id === view) ?? views[2];
  const dateKey = keyOf(date);
  const year = view === "year";
  const month = view === "month";
  const threeDays = view === "three";
  const day = view === "day";
  const week = eachDayOfInterval({ start: startOfWeek(date, weekOptions), end: endOfWeek(date, weekOptions) });
  const agendaDays = view === "week" ? week :
    threeDays ? [threeDayStart, addDays(threeDayStart, 1), addDays(threeDayStart, 2)] : [date];
  const gridDays = month ? monthDays(date) : threeDays ? agendaDays : week;
  const heading = year ? date.getFullYear() : day ? format(date, "d MMMM", { locale: ru }) : monthLabel(date);

  function tasksFor(day: Date) {
    return tasks.filter(task => !task.deleted && occurs(task.schedule, day) &&
      (showDone || !doneAt(task, keyOf(day))));
  }

  function navigate(step: number) {
    if (year) setDate(value => addYears(value, step));
    else if (month) setDate(value => addMonths(value, step));
    else if (threeDays) {
      const next = addDays(threeDayStart, step * 3);
      setThreeDayStart(next);
      setDate(next);
    } else setDate(value => addDays(value, step * (day ? 1 : 7)));
  }

  function dateButton(day: Date) {
    const key = keyOf(day);
    const items = tasksFor(day);
    const outside = month && day.getMonth() !== date.getMonth();
    return (
      <button key={key} className="ios-date" data-outside={outside || undefined} aria-current={key === todayKey ? "date" : undefined}
        aria-pressed={key === dateKey} aria-label={eventDayLabel(day)} onClick={() => setDate(day)}>
        <span>{day.getDate()}</span>
        <span className="ios-date-dots" aria-hidden="true">{items.slice(0, 3).map(task =>
          <i className="project-dot" style={{ background: projectColor(task.project) ?? "var(--muted-foreground)" }} key={task.id} />)}</span>
      </button>
    );
  }

  return (
    <section className="module-page ios-calendar">
      <div className="ios-calendar-heading">
        <div><p className="meta-line">Календарь</p><h1>{heading}</h1></div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label={`Вид календаря: ${modeLabel}`} className="ios-view-button"><ModeIcon /><ChevronDown /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="ios-calendar-menu">
            <DropdownMenuRadioGroup value={view} onValueChange={value => {
              if (value === "three") setThreeDayStart(date);
              setView(value as CalendarView);
            }}>
              {views.map(([id, label, Icon]) =>
                <DropdownMenuRadioItem value={id} key={id}><Icon />{label}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={showDone} onCheckedChange={setShowDone}>Показывать выполненные</DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="ios-calendar-controls">
        <Button variant="ghost" size="icon" aria-label="Предыдущий период" onClick={() => navigate(-1)}><ChevronLeft /></Button>
        <Button variant="ghost" onClick={() => { setDate(today); setThreeDayStart(today); }}><CalendarSearch />Сегодня</Button>
        <Button variant="ghost" size="icon" aria-label="Следующий период" onClick={() => navigate(1)}><ChevronRight /></Button>
      </div>
      {year ? (
        <div className="ios-year-grid">
          {Array.from({ length: 12 }, (_, index) => {
            const first = addMonths(startOfYear(date), index);
            return <button key={index} aria-label={monthLabel(first)} onClick={() => {
              setDate(first.getMonth() === today.getMonth() && first.getFullYear() === today.getFullYear() ? today : first);
              setView("month");
            }}>
              <strong>{format(first, "LLL", { locale: ru })}</strong>
              <span className="ios-year-days" aria-hidden="true">
                {monthDays(first).map(day => {
                  const inMonth = day.getMonth() === index;
                  return <span key={keyOf(day)} data-today={inMonth && keyOf(day) === todayKey || undefined}
                    data-has-tasks={inMonth && tasksFor(day).length > 0 || undefined}>{inMonth ? day.getDate() : ""}</span>;
                })}
              </span>
            </button>;
          })}
        </div>
      ) : (
        <>
          {!day && <div className="ios-date-grid" data-three={threeDays || undefined}>
            {(threeDays ? gridDays : weekdays).map(day =>
              <span className="ios-weekday" key={keyOf(day)}>{format(day, "EEEEEE", { locale: ru })}</span>)}
            {gridDays.map(dateButton)}
          </div>}
          {agendaDays.map(day => {
            const items = tasksFor(day);
            if (!items.length && keyOf(day) !== dateKey) return null;
            return <section key={keyOf(day)} className="ios-agenda">
              <h2>{keyOf(day) === todayKey ? "Сегодня" : dateLabel(keyOf(day))}<span>{format(day, "EEEE", { locale: ru })}</span></h2>
              {items.length ? items.map(task =>
                <TaskRow key={task.id} item={{ task, date: keyOf(day) }} {...actions} />) :
                <p className="ios-agenda-empty">На этот день задач нет</p>}
            </section>;
          })}
        </>
      )}
      {!year && <PhoneNewTask onClick={() => createTask(dateKey)} />}
    </section>
  );
}
