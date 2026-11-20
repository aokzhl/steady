import { useId, useState } from "react";
import { addDays, endOfMonth, format, startOfMonth, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";
import { BarChart3, Clock3, Coffee, Minus, Pause, Play, Plus, Settings2, Square, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { findOccurrence } from "./workspace";
import { clockText, toolName, type Focus, type Tool } from "./focus-state";
import { dateOf, keyOf, projects, today, todayKey, type FocusSettings, type PomodoroPlan, type Task } from "./model";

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

function FocusActions({ focus, compact = false }: { focus: Focus; compact?: boolean }) {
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

export function FocusShelf({ focus, openFocus }: { focus: Focus; openFocus: () => void }) {
  if (!focus.session) return null;
  return (
    <section className="focus-shelf" aria-label="Активная сессия фокуса">
      <Button variant="ghost" className="focus-owner" onClick={openFocus} title={focus.session.title}>
        <Timer /><span><strong>{focus.session.title}</strong><small>{sessionStatus(focus)}</small></span>
      </Button>
      <span className="focus-shelf-time tabular-nums">{clockText(focus.seconds)}</span>
      <TimeAdjustment focus={focus} />
      <FocusActions focus={focus} compact />
    </section>
  );
}

export function FocusPanel({ tasks, taskId, setTaskId, focus, onTaskPlanChange }: {
  tasks: Task[]; taskId: string; setTaskId: (id: string) => void; focus: Focus;
  onTaskPlanChange: (id: string, plan: PomodoroPlan) => void;
}) {
  const [mode, setMode] = useState<Tool>("pomodoro");
  const [showSettings, setShowSettings] = useState(false);
  const currentMode = focus.session?.tool ?? mode;
  const owner = focus.session ? focus.session.owner?.id || "" : taskId;
  const task = tasks.find(task => task.id === taskId && !task.deleted && !task.done);
  const plan = task?.pomodoro ?? focus.plan;
  const { settings } = plan;

  function start() {
    focus.start(mode, task ? { id: task.id, date: findOccurrence(task, "all") } : null, task?.title, plan);
  }

  return (
    <section className="focus-page module-page">
      <div className="module-heading"><div><p className="meta-line">Инструменты времени</p><h1>Фокус</h1></div></div>
      <div className="focus-card">
        <Tabs value={currentMode} onValueChange={value => setMode(value as Tool)}>
          <TabsList className="h-9">
            <TabsTrigger disabled={!!focus.session} value="pomodoro"><Timer /> Помодоро</TabsTrigger>
            <TabsTrigger disabled={!!focus.session} value="stopwatch"><Clock3 /> Секундомер</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2">
          <div className="focus-clock tabular-nums">{clockText(focus.session ? focus.seconds : currentMode === "pomodoro" ? settings.work * 60 : 0)}</div>
          <TimeAdjustment focus={focus} />
        </div>
        <p className="text-sm text-muted-foreground">
          {focus.session ? sessionStatus(focus) : currentMode === "stopwatch" ? "Учёт активного времени" :
            settings.count === 1 ? `1 интервал · ${settings.work} мин` : `${settings.count} × ${settings.work} мин · отдых ${settings.short} / ${settings.long} мин`}
        </p>
        {focus.session ? <p className="max-w-full truncate text-sm">{focus.session.title}</p> :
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
      {showSettings && (
        <PomodoroSettingsDialog initialPlan={plan} taskTitle={task?.title} onClose={() => setShowSettings(false)} onSave={value => {
          if (task) onTaskPlanChange(task.id, value);
          else focus.setPlan(value);
          setShowSettings(false);
        }} />
      )}
    </section>
  );
}

export function PomodoroSettingsDialog({ initialPlan, taskTitle, launch = false, onClose, onSave }: {
  initialPlan: PomodoroPlan; taskTitle?: string; launch?: boolean; onClose: () => void;
  onSave: (plan: PomodoroPlan, remember: boolean) => void;
}) {
  const [draft, setDraft] = useState(initialPlan);
  const [remember, setRemember] = useState(false);
  const formId = useId();

  function change(field: keyof FocusSettings, value: string) {
    setDraft(previous => ({ ...previous, settings: { ...previous.settings, [field]: Number(value) } }));
  }

  return (
      <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
        <DialogContent className="max-h-[calc(100dvh-24px)] overflow-auto">
          <DialogHeader>
            <DialogTitle>Параметры помодоро</DialogTitle>
            <DialogDescription className={taskTitle ? "break-words" : "sr-only"}>{taskTitle ?? "Количество интервалов, длительность работы и отдыха"}</DialogDescription>
          </DialogHeader>
          <form id={formId} className="space-y-4" onSubmit={event => {
            event.preventDefault();
            onSave(draft, remember);
          }}>
            <div className="grid grid-cols-2 gap-3">
              <label className="setting-label">Интервалов<Input type="number" required min="1" max="99" value={draft.settings.count || ""} onChange={event => change("count", event.target.value)} /></label>
              <label className="setting-label">Работа, мин<Input type="number" required min="1" max="180" value={draft.settings.work || ""} onChange={event => change("work", event.target.value)} /></label>
            </div>
            {draft.settings.count > 1 && <>
              <div className="grid grid-cols-2 gap-3">
                <label className="setting-label">Короткий отдых, мин<Input type="number" required min="1" max="60" value={draft.settings.short || ""} onChange={event => change("short", event.target.value)} /></label>
                <label className="setting-label">Длинный отдых, мин<Input type="number" required min="1" max="120" value={draft.settings.long || ""} onChange={event => change("long", event.target.value)} /></label>
              </div>
              <label className="setting-label">Длинный отдых после N интервалов<Input type="number" required min="1" max="12" value={draft.settings.after || ""} onChange={event => change("after", event.target.value)} /></label>
              <label className="switch-line">Автоматически начинать отдых<Switch checked={draft.autoBreak} onCheckedChange={autoBreak => setDraft(current => ({ ...current, autoBreak }))} /></label>
              <label className="switch-line">Автоматически начинать следующий фокус<Switch checked={draft.autoNext} onCheckedChange={autoNext => setDraft(current => ({ ...current, autoNext }))} /></label>
            </>}
            {launch && <label className="flex cursor-pointer items-start gap-2 text-sm"><Checkbox checked={remember} onCheckedChange={value => setRemember(value === true)} /> Запомнить параметры для этой задачи</label>}
          </form>
          <DialogFooter><Button variant="ghost" onClick={onClose}>Отмена</Button><Button type="submit" form={formId}>{launch ? "Начать помодоро" : "Сохранить"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
  );
}

const duration = (seconds: number) => seconds < 60 ? `${seconds} с` : `${Math.floor(seconds / 60)} мин`;

export function ReportPanel({ tasks, focus }: { tasks: Task[]; focus: Focus }) {
  const [period, setPeriod] = useState("week");
  const [tool, setTool] = useState("all");
  const [project, setProject] = useState("all");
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
