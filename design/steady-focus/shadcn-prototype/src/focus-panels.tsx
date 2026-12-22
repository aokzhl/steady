import { useState, type CSSProperties } from "react";
import { addDays, endOfMonth, format, startOfMonth, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";
import { BarChart3, CircleAlert, Clock3, Coffee, Minus, Pause, Play, Plus, RotateCcw, Settings2, Square, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { findOccurrence } from "./workspace";
import { clockText, toolName, type Focus, type Tool } from "./focus-state";
import { dateOf, keyOf, projects, today, todayKey, type PomodoroPlan, type Task } from "./model";
import { isPhonePreview } from "./preview-platform";
import { PomodoroSettingsDialog } from "./pomodoro-settings";

function sessionStatus(focus: Focus) {
  const session = focus.session;
  if (!session) return "";
  if (session.phase === "break") return session.longBreak ? "Длинный отдых" : "Короткий отдых";
  if (session.tool === "stopwatch") return "Секундомер";
  return `Интервал ${session.interval} из ${session.plan.settings.count}`;
}

function TimeAdjustment({ focus }: { focus: Focus }) {
  const [value, setValue] = useState(5);
  const [open, setOpen] = useState(false);
  if (focus.session?.tool !== "pomodoro" || focus.session.phase !== "work") return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Изменить оставшееся время"><Settings2 /></Button></PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="w-62 p-3">
        <h3 className="text-sm font-semibold">Изменить остаток</h3>
        <div className="flex items-center gap-1.5">
          <Button variant="secondary" size="icon-sm" disabled={value <= -20} aria-label="Убавить минуту" onClick={() => setValue(old => old - 1)}><Minus /></Button>
          <Input type="number" min={-20} max={20} aria-label="Приращение, минуты" value={value} className="text-center" onChange={event => setValue(Math.max(-20, Math.min(20, Math.trunc(Number(event.target.value)) || 0)))} />
          <Button variant="secondary" size="icon-sm" disabled={value >= 20} aria-label="Прибавить минуту" onClick={() => setValue(old => old + 1)}><Plus /></Button>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>Новый остаток: {clockText(focus.seconds + value * 60)}</span>
          <Button size="sm" onClick={() => { focus.adjust(value); setOpen(false); }}>Применить</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function FocusActions({ focus, compact = false }: { focus: Focus; compact?: boolean }) {
  const session = focus.session;
  if (!session) return null;
  const running = session.since !== null;
  const action = running ? "Пауза" : session.ready ? session.phase === "break" ? "Начать отдых" : "Начать следующий интервал" : "Продолжить";
  return (
    <div className="focus-actions">
      <Button variant={compact ? "secondary" : "default"} size="sm" onClick={focus.toggle} aria-label={action}>{running ? <Pause /> : <Play />}<span>{action}</span></Button>
      {!compact && session.tool === "pomodoro" && session.plan.settings.count > 1 &&
        <Button variant="ghost" size="sm" onClick={focus.changePhase}><Coffee />{session.phase === "work" ? "Отдых" : session.interval >= session.plan.settings.count && session.resumeWork === null ? "Пропустить отдых" : "К работе"}</Button>}
      <Button variant="ghost" size={compact ? "icon-sm" : "sm"} onClick={focus.stop} aria-label="Стоп"><Square />{!compact && "Стоп"}</Button>
    </div>
  );
}

// #175: the session stays paused with its time until the write succeeds.
function SaveError({ focus, compact = false }: { focus: Focus; compact?: boolean }) {
  return (
    <div className={compact ? "save-error is-compact" : "save-error"} role="alert">
      <CircleAlert />
      <span>{compact ? "Не удалось сохранить сессию" : "Не удалось сохранить сессию. Повторите попытку."}</span>
      <Button size="sm" variant="secondary" onClick={focus.retrySave}>Повторить</Button>
    </div>
  );
}

// «Сбросить цикл: N из 4» (#173): the full pomodoros counted towards the long break.
export function CycleReset({ cycles, after, reset }: { cycles: number; after: number; reset: () => void }) {
  return (
    <Button type="button" variant="ghost" size="xs" className="cycle-reset" disabled={!cycles} onClick={reset}>
      <RotateCcw /> Сбросить цикл: {cycles} из {after}
    </Button>
  );
}

export function FocusShelf({ focus, openFocus }: { focus: Focus; openFocus: () => void }) {
  if (!focus.session) return null;
  return (
    <section className="focus-shelf" aria-label="Активная сессия фокуса">
      <Button variant="ghost" className="focus-owner" onClick={openFocus} title={focus.session.title}>
        <Timer /><span><strong>{focus.session.title}</strong><small>{sessionStatus(focus)}</small></span>
      </Button>
      <span className="focus-shelf-time tabular-nums">{clockText(focus.seconds)}</span>
      <TimeAdjustment focus={focus} />
      {focus.saveError && <SaveError focus={focus} compact />}
      <FocusActions focus={focus} compact />
    </section>
  );
}

export function FocusPanel({ tasks, taskId, setTaskId, focus, onTaskPlanChange, fullScreen = false }: {
  tasks: Task[]; taskId: string; setTaskId: (id: string) => void; focus: Focus;
  onTaskPlanChange: (id: string, plan: PomodoroPlan) => void;
  fullScreen?: boolean;
}) {
  const [mode, setMode] = useState<Tool>("pomodoro");
  const [showSettings, setShowSettings] = useState(false);
  const currentMode = focus.session?.tool ?? mode;
  const owner = focus.session ? focus.session.owner?.id || "" : taskId;
  const task = tasks.find(task => task.id === taskId && !task.deleted && !task.done);
  const plan = task?.pomodoro ?? focus.plan;
  const { settings } = plan;
    const session = focus.session;
  const seconds = session ? focus.seconds : currentMode === "pomodoro" ? settings.work * 60 : 0;
  const duration = session?.phase === "break"
    ? session.longBreak ? session.plan.settings.long : session.plan.settings.short
    : session?.plan.settings.work ?? settings.work;
  const progress = currentMode === "pomodoro" && session
    ? Math.max(0, Math.min(100, 100 * (1 - seconds / (duration * 60))))
    : 0;
  const status = isPhonePreview && currentMode === "stopwatch" ? "Активное время" :
    session ? sessionStatus(focus) : currentMode === "stopwatch" ? "Учёт активного времени" :
    settings.count === 1 ? `1 интервал · ${settings.work} мин` : `${settings.count} × ${settings.work} мин · отдых ${settings.short} / ${settings.long} мин`;

  function start() {
    focus.start(mode, task ? { id: task.id, date: findOccurrence(task, "all") } : null, task?.title, plan);
  }

  return (
    <section className="focus-page module-page">
      {!fullScreen && <div className="module-heading"><div>{!isPhonePreview && <p className="meta-line">Инструменты времени</p>}<h1>Фокус</h1></div></div>}
      <div className="focus-card" data-phase={session?.phase}
        data-paused={session?.since === null && !session.ready || undefined}>
        {!fullScreen && <Tabs value={currentMode} onValueChange={value => setMode(value as Tool)}>
          <TabsList className="h-9">
            <TabsTrigger disabled={!!focus.session} value="pomodoro"><Timer /> Помодоро</TabsTrigger>
            <TabsTrigger disabled={!!focus.session} value="stopwatch"><Clock3 /> Секундомер</TabsTrigger>
          </TabsList>
        </Tabs>}
        <div className="focus-dial flex items-center gap-2" style={isPhonePreview ? { "--dial-progress": `${progress}%` } as CSSProperties : undefined}>
          {isPhonePreview && <small>{session?.since === null && !session.ready ? "Пауза" : toolName(currentMode)}</small>}
          <div className="focus-clock tabular-nums">{clockText(seconds)}</div>
          {!isPhonePreview && <TimeAdjustment focus={focus} />}
          {isPhonePreview && <p className="ios-dial-caption">{status}</p>}
        </div>
        {isPhonePreview ? <div className="ios-adjust"><TimeAdjustment focus={focus} /></div> :
          <p className="text-sm text-muted-foreground">{status}</p>}
        {!isPhonePreview && currentMode === "pomodoro" && (!session || session.phase === "work") && settings.count > 1 &&
          <CycleReset cycles={focus.cycles} after={(session?.plan ?? plan).settings.after} reset={focus.resetCycle} />}
        {!isPhonePreview && focus.saveError && <SaveError focus={focus} />}
        {session ? <p className="focus-task-name max-w-full truncate text-sm">{session.title}</p> :
          <Select value={owner || "free"} onValueChange={id => setTaskId(id === "free" ? "" : id)}>
            <SelectTrigger aria-label="Задача для фокуса" className="w-full max-w-65"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="free">Без задачи</SelectItem>
              {tasks.filter(task => !task.deleted && !task.done).map(task => <SelectItem key={task.id} value={task.id}>{task.title}</SelectItem>)}
            </SelectContent>
          </Select>}
        {focus.session ? <FocusActions focus={focus} /> : (
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={start}><Play />Начать</Button>
            {currentMode === "pomodoro" && <Button variant="secondary" onClick={() => setShowSettings(true)}><Settings2 /> Параметры</Button>}
          </div>
        )}
      </div>
      {!fullScreen && !isPhonePreview && <FocusDay focus={focus} tasks={tasks} />}
      {showSettings && (
        <PomodoroSettingsDialog initialPlan={plan} taskTitle={task?.title} cycle={task ? undefined : { cycles: focus.cycles, reset: focus.resetCycle }}
          onClose={() => setShowSettings(false)} onSave={value => {
          if (task) onTaskPlanChange(task.id, value);
          else focus.setPlan(value);
          setShowSettings(false);
        }} />
      )}
    </section>
  );
}

const duration = (seconds: number) => seconds < 60 ? `${seconds} с` : `${Math.floor(seconds / 60)} мин`;

// Under the card of «Фокус» (#172, Q12 (#136)): today's saved results only, and the last five.
function FocusDay({ focus, tasks }: { focus: Focus; tasks: Task[] }) {
  const todays = focus.records.filter(record => record.day === todayKey);
  const total = todays.reduce((sum, record) => sum + record.seconds, 0);
  const byTool = (tool: Tool) => todays.filter(record => record.tool === tool).reduce((sum, record) => sum + record.seconds, 0);
  const last = [...focus.records].sort((a, b) => b.start - a.start).slice(0, 5);
  return (
    <div className="focus-day">
      <section className="focus-day-card" aria-label="Итог дня">
        <h2>Итог дня</h2>
        <strong className="tabular-nums">{duration(total)}</strong>
        <ul>
          <li><Timer /> Помодоро <span>{duration(byTool("pomodoro"))}</span></li>
          <li><Clock3 /> Секундомер <span>{duration(byTool("stopwatch"))}</span></li>
          <li>Полные помодоро <span>{todays.reduce((sum, record) => sum + record.pomodoros, 0)}</span></li>
        </ul>
      </section>
      <section className="focus-day-card" aria-label="Последние записи">
        <h2>Последние записи</h2>
        <ol>
          {last.map(record => (
            <li key={record.id}>
              <span className="truncate">{tasks.find(task => task.id === record.owner?.id)?.title ?? record.title ?? "Без задачи"}</span>
              <small>{toolName(record.tool)} · {record.day === todayKey ? "" : `${format(dateOf(record.day) ?? today, "d MMM", { locale: ru })}, `}{format(record.start, "HH:mm")}–{format(record.end, "HH:mm")}</small>
              <strong className="tabular-nums">{duration(record.seconds)}</strong>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export function ReportPanel({ tasks, focus, project, onProject: setProject }: { tasks: Task[]; focus: Focus; project: string; onProject: (project: string) => void }) {
  const [period, setPeriod] = useState("week");
  const [tool, setTool] = useState("all");
  const [view, setView] = useState("overview");

  const first = period === "day" ? today : period === "month" ? startOfMonth(today) : startOfWeek(today, { weekStartsOn: 1 });
  const last = period === "day" ? today : period === "month" ? endOfMonth(today) : addDays(first, 6);
  const records = focus.records.filter(record =>
    record.day >= keyOf(first) && record.day <= keyOf(last) &&
    (tool === "all" || record.tool === tool) &&
    (project === "all" || tasks.find(task => task.id === record.owner?.id)?.project === project));
  const total = records.reduce((sum, record) => sum + record.seconds, 0);
  const full = records.reduce((sum, record) => sum + record.pomodoros, 0);
  const rows = Array.from(new Set(records.map(record => record.owner?.id ?? ""))).map(id => ({
    id,
    title: tasks.find(task => task.id === id)?.title ?? records.find(record => (record.owner?.id ?? "") === id)?.title ?? "Без задачи",
    seconds: records.filter(record => (record.owner?.id ?? "") === id).reduce((sum, record) => sum + record.seconds, 0),
  })).sort((a, b) => b.seconds - a.seconds);

  return (
    <section className="module-page report-page">
      <div className="module-heading">
        <div><p className="meta-line">{format(first, "d MMM", { locale: ru })}{period !== "day" && ` — ${format(last, "d MMM", { locale: ru })}`}</p><h1>Отчёт</h1></div>
      </div>
      <div className="report-filters">
        <Tabs value={period} onValueChange={setPeriod}><TabsList><TabsTrigger value="day">День</TabsTrigger><TabsTrigger value="week">Неделя</TabsTrigger><TabsTrigger value="month">Месяц</TabsTrigger></TabsList></Tabs>
        <Select value={project} onValueChange={setProject}><SelectTrigger size="sm" aria-label="Проект отчёта"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Все проекты</SelectItem>{projects.map(item => <SelectItem value={item.id} key={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={tool} onValueChange={setTool}><SelectTrigger size="sm" aria-label="Инструмент отчёта"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Все инструменты</SelectItem><SelectItem value="pomodoro">Помодоро</SelectItem><SelectItem value="stopwatch">Секундомер</SelectItem></SelectContent>
        </Select>
      </div>
      <div className="report-card">
        <div><BarChart3 className="size-4 text-primary" /> <h2>Активное время</h2></div>
        <div className="report-stats"><strong>{duration(total)}</strong><span>Полные помодоро · {full}</span></div>
        <Tabs value={view} onValueChange={setView}><TabsList><TabsTrigger value="overview">Сводка</TabsTrigger><TabsTrigger value="timeline">Хронология</TabsTrigger></TabsList></Tabs>
        {records.length === 0 ? <p className="py-4 text-sm text-muted-foreground">За этот период записей нет.</p> : view === "overview" ?
          <ul className="report-rows">{rows.map(row => <li key={row.id}>
            <div className="flex justify-between gap-3"><span>{row.title}</span><strong>{duration(row.seconds)}</strong></div>
            <div aria-hidden className="report-progress"><i style={{ width: `${total ? row.seconds / total * 100 : 0}%` }} /></div>
          </li>)}</ul> :
          <ul className="report-rows">{records.map(record => (
            <li key={record.id}>
              <div className="flex justify-between gap-3"><span>{tasks.find(task => task.id === record.owner?.id)?.title ?? record.title}</span><strong>{duration(record.seconds)}</strong></div>
              <p className="text-xs text-muted-foreground">{format(dateOf(record.day) ?? today, "d MMM", { locale: ru })} · {format(record.start, "HH:mm:ss")} — {format(record.end, "HH:mm:ss")} · {toolName(record.tool)}</p>
            </li>
          ))}</ul>}
      </div>
    </section>
  );
}
