import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { addDays } from "date-fns";
import { Activity, ArrowLeft, BarChart3, CalendarDays, Command as CommandIcon, LayoutGrid, ListChecks, PanelLeftClose, PanelLeftOpen, PanelRight, Plus, Search, Timer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { FocusPanel, FocusShelf, PomodoroSettingsDialog, ReportPanel } from "./focus-panels";
import { useFocus, type Tool } from "./focus-state";
import { completionPatch, demoTasks, doneAt, keyOf, newTask, projects, today, todayKey, type PomodoroPlan, type Task, type TaskRef } from "./model";
import { useStoredState } from "./storage";
import { ProjectDot, TaskDetails, TaskForm } from "./task-panels";
import { DeskWorkspace, findOccurrence, MonthWorkspace, scopedTasks, Sidebar } from "./workspace";
import "./index.css";

const modules = [
  ["tasks", "Задачи", ListChecks],
  ["calendar", "Календарь", CalendarDays],
  ["focus", "Фокус", Timer],
  ["report", "Отчёт", BarChart3],
] as const;
type Module = (typeof modules)[number][0];

function ModuleNav({ current, onChange, iconOnly = false }: { current: Module; onChange: (module: Module) => void; iconOnly?: boolean }) {
  return (
    <nav className={cn("module-nav", iconOnly && "module-nav-icons")} aria-label="Разделы Steady">
      {modules.map(([id, label, Icon]) => {
        const trigger = <Button
          key={id} variant="ghost" size={iconOnly ? "icon" : "sm"} className="module-button"
          aria-label={label} aria-current={current === id ? "page" : undefined} onClick={() => onChange(id)}
        ><Icon />{!iconOnly && <span>{label}</span>}</Button>;
        return iconOnly ? <Tooltip key={id}><TooltipTrigger asChild>{trigger}</TooltipTrigger><TooltipContent side="right">{label}</TooltipContent></Tooltip> : trigger;
      })}
    </nav>
  );
}

function ModuleSurface({ show, children }: { show: boolean; children: ReactNode }) {
  return <div className="module-surface" hidden={!show}>{children}</div>;
}

function contextualDate(scope: string) {
  if (scope === "today") return todayKey;
  if (scope === "tomorrow") return keyOf(addDays(today, 1));
  return "";
}

function App() {
  const [module, setModule] = useStoredState<Module>("module", "tasks");
  const [tasks, setTasks] = useStoredState("tasks", demoTasks);
  const [scope, setScope] = useStoredState("scope", "all");
  const [selected, setSelected] = useStoredState<TaskRef | null>("selected", { id: "landing", date: todayKey });
  const [sidebarHidden, setSidebarHidden] = useStoredState("sidebar-hidden", false);
  const [draft, setDraft] = useStoredState<Task | null>("draft", null);
  const [focusTask, setFocusTask] = useState("");
  const [pomodoroOwner, setPomodoroOwner] = useState<TaskRef | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [wide, setWide] = useState(() => innerWidth >= 1080);
  const [notice, setNotice] = useState<{ label: string; undo?: () => void } | null>(null);
  const focus = useFocus();

  const activeTask = tasks.find(task => task.id === selected?.id);
  const pomodoroTask = pomodoroOwner && tasks.find(task => task.id === pomodoroOwner.id && !task.deleted);
  const docked = wide && (module === "tasks" || createOpen || (module === "calendar" && detailsOpen));
  const searching = globalSearch || module !== "tasks"
    ? tasks.filter(task => !task.deleted).map(task => ({ task, date: findOccurrence(task, "all") }))
    : scopedTasks(tasks, scope);
  const uniqueSearchRows = searching.filter(({ task }, index) => searching.findIndex(item => item.task.id === task.id) === index);

  useEffect(() => {
    const media = matchMedia("(min-width: 1080px)");
    const update = () => setWide(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(null), 5500);
    return () => clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || (!event.metaKey && !event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setGlobalSearch(false);
        setSearchOpen(open => !open);
      }
      if (key === "n") {
        event.preventDefault();
        if (!createOpen && !document.querySelector("[role=dialog][data-state=open]")) createTask();
      }
    }
    addEventListener("keydown", keydown);
    return () => removeEventListener("keydown", keydown);
  }, [scope, draft, createOpen]);

  function selectModule(next: Module) {
    setModule(next);
    setDetailsOpen(false);
    setCreateOpen(false);
  }

  function selectScope(next: string) {
    setScope(next);
    selectModule("tasks");
    const nextTasks = scopedTasks(tasks, next);
    if (!nextTasks.some(item => item.task.id === selected?.id && item.date === selected.date)) {
      const first = nextTasks[0];
      setSelected(first ? { id: first.task.id, date: first.date } : null);
    }
  }

  function openTask(ref: TaskRef) {
    setSelected(ref);
    setDetailsOpen(true);
    setCreateOpen(false);
  }

  function updateTask(id: string, patch: Partial<Task>) {
    setTasks(items => items.map(task => task.id === id ? { ...task, ...patch } : task));
  }

  function markDone(ref: TaskRef, done: boolean) {
    const task = tasks.find(item => item.id === ref.id);
    if (!task) return;
    if (done && focus.session?.owner?.id === ref.id && (task.schedule.repeat === "none" || focus.session.owner.date === ref.date)) focus.stop();
    updateTask(task.id, completionPatch(task, ref.date, done));
  }

  function deleteTask(task: Task) {
    if (focus.session?.owner?.id === task.id) {
      focus.stop();
    }
    updateTask(task.id, { deleted: true });
    setDetailsOpen(false);
    setSelected(null);
    setNotice({ label: "Задача перемещена в «Удалённые»", undo: () => updateTask(task.id, { deleted: false }) });
  }

  function contextualTask(title: string, date?: string) {
    const task = newTask(title);
    return {
      ...task,
      project: projects.some(project => project.id === scope) ? scope : "",
      tags: scope.startsWith("tag:") ? [scope.slice(4)] : [],
      schedule: { ...task.schedule, date: date ?? contextualDate(scope) },
    };
  }

  function createTask(date?: string) {
    if (!draft) setDraft(contextualTask("", date));
    setCreateOpen(true);
    setDetailsOpen(false);
  }

  function saveTask(task: Task, immediate = false) {
    const saved = { ...task, title: task.title.trim() };
    setTasks(current => [...current, saved]);
    if (!immediate) setDraft(null);
    if (module === "tasks" && !scopedTasks([saved], scope).length) setScope(saved.project || (saved.schedule.date ? "all" : "inbox"));
    const ref = { id: saved.id, date: findOccurrence(saved, "all") };
    if (immediate) setSelected(ref); else openTask(ref);
    setNotice({
      label: "Задача создана",
      undo: () => {
        setTasks(items => items.filter(item => item.id !== saved.id));
        setSelected(current => current?.id === saved.id ? null : current);
      },
    });
  }

  function startTool(ref: TaskRef, tool: Tool, plan?: PomodoroPlan, remember = false) {
    const task = tasks.find(item => item.id === ref.id);
    if (!task || task.deleted) return;
    setPomodoroOwner(null);
    if (focus.start(tool, ref, task.title, plan ?? task.pomodoro)) {
      if (tool === "pomodoro" && plan && remember) updateTask(task.id, { pomodoro: plan });
      setDetailsOpen(false);
      setNotice({ label: tool === "pomodoro" ? "Помодоро началось" : "Секундомер запущен" });
    } else selectModule("focus");
  }

  function configurePomodoro(ref: TaskRef) {
    if (focus.session) selectModule("focus");
    else setPomodoroOwner(ref);
  }

  const activeRef = activeTask && selected ? {
    id: selected.id,
    date: activeTask.schedule.repeat === "none" ? activeTask.schedule.date : selected.date || findOccurrence(activeTask, "all"),
  } : null;
  const workspace = {
    tasks, scope, onScope: selectScope, selected, openTask, createTask, sidebarHidden, startTool, configurePomodoro, quickDate: contextualDate(scope),
    setDone: markDone, restoreTask: (id: string) => updateTask(id, { deleted: false }),
    quickAdd: (title: string) => saveTask(contextualTask(title), true),
  };
  const details = activeTask && activeRef && (
    <TaskDetails key={activeTask.id} task={activeTask} occurrence={activeRef} done={doneAt(activeTask, activeRef.date)}
      update={patch => {
        if (patch.deleted) deleteTask(activeTask);
        else {
          updateTask(activeTask.id, patch);
          if (patch.schedule) setSelected({ id: activeTask.id, date: findOccurrence({ ...activeTask, schedule: patch.schedule }, "all") });
        }
      }}
      toggleDone={() => markDone(activeRef, !doneAt(activeTask, activeRef.date))}
      start={tool => startTool(activeRef, tool)}
      configure={() => configurePomodoro(activeRef)}
      records={focus.records.filter(record => record.owner?.id === activeTask.id)}
    />
  );
  const form = createOpen && draft && (
    <TaskForm draft={draft} update={patch => setDraft(current => current ? { ...current, ...patch } : current)} cancel={() => setCreateOpen(false)} save={() => saveTask(draft)} />
  );

  return (
    <TooltipProvider delayDuration={350}>
      <div className="preview-scene">
        <div className={cn("app-shell", docked && "has-inspector", sidebarHidden && "sidebar-hidden", focus.session && "has-session")}>
          <header className="titlebar">
            <div className="window-dots" aria-hidden><i /><i /><i /></div>
            <div className="brand"><span className="brand-icon"><Activity /></span><span>Steady</span></div>
            <div className="top-actions">
              <Button variant="ghost" size="icon-sm" className="sidebar-toggle" aria-label={sidebarHidden ? "Показать боковую панель" : "Скрыть боковую панель"} onClick={() => setSidebarHidden(value => !value)}>
                {sidebarHidden ? <PanelLeftOpen /> : <PanelLeftClose />}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => { setGlobalSearch(false); setSearchOpen(true); }} aria-label="Поиск">
                <Search /><span className="sr-only md:not-sr-only">Поиск</span><kbd className="app-kbd"><CommandIcon /> K</kbd>
              </Button>
              {module !== "tasks" && <Button size="icon-sm" onClick={() => createTask()} aria-label="Новая задача"><Plus /></Button>}
            </div>
          </header>
          <aside className="rail"><ModuleNav current={module} onChange={selectModule} iconOnly /></aside>
          {!sidebarHidden && <Sidebar scope={scope} onScope={selectScope} tasks={tasks} />}
          <main className="workspace">
            <ModuleSurface show={module === "tasks"}><DeskWorkspace {...workspace} /></ModuleSurface>
            <ModuleSurface show={module === "calendar"}><MonthWorkspace {...workspace} /></ModuleSurface>
            <ModuleSurface show={module === "focus"}><FocusPanel tasks={tasks} taskId={focusTask} setTaskId={setFocusTask} focus={focus} onTaskPlanChange={(id, pomodoro) => updateTask(id, { pomodoro })} /></ModuleSurface>
            <ModuleSurface show={module === "report"}><ReportPanel tasks={tasks} focus={focus} /></ModuleSurface>
          </main>
          {docked && (
            <aside className="inspector" aria-label="Инспектор">
              <div className="inspector-label"><PanelRight /> {createOpen ? "Новая задача" : "Детали"}
                {(createOpen || (module === "calendar" && detailsOpen)) && <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Закрыть панель" onClick={() => { setCreateOpen(false); setDetailsOpen(false); }}><X /></Button>}
              </div>
              {form || details || <div className="empty-state"><LayoutGrid /><h2>Выберите задачу</h2></div>}
            </aside>
          )}
          <FocusShelf focus={focus} openFocus={() => selectModule("focus")} />
          <div className="mobile-modules"><ModuleNav current={module} onChange={selectModule} /></div>
        </div>
        {notice && <div className="app-notice" role="status">{notice.label}{notice.undo && <Button size="xs" variant="ghost" onClick={() => { notice.undo?.(); setNotice(null); }}>Отменить</Button>}</div>}
      </div>
      <Sheet open={!docked && (createOpen || (detailsOpen && !!details))} onOpenChange={open => {
        if (!open) { setDetailsOpen(false); setCreateOpen(false); }
      }}>
        <SheetContent showCloseButton={false} className="w-full gap-0 overflow-y-auto sm:max-w-[430px]">
          <SheetHeader className="flex-row items-center gap-2 border-b">
            <Button variant="ghost" size="icon-sm" aria-label="Назад" onClick={() => { setDetailsOpen(false); setCreateOpen(false); }}><ArrowLeft /></Button>
            <SheetTitle>{createOpen ? "Новая задача" : "Детали задачи"}</SheetTitle>
            <SheetDescription className="sr-only">Расписание, приоритет, метки, подзадачи и заметка</SheetDescription>
          </SheetHeader>
          {form || details}
        </SheetContent>
      </Sheet>
      {pomodoroOwner && pomodoroTask && (
        <PomodoroSettingsDialog
          initialPlan={pomodoroTask.pomodoro ?? focus.plan}
          taskTitle={pomodoroTask.title}
          launch
          onClose={() => setPomodoroOwner(null)}
          onSave={(plan, remember) => startTool(pomodoroOwner, "pomodoro", plan, remember)}
        />
      )}
      <CommandDialog open={searchOpen} onOpenChange={setSearchOpen} title="Поиск задач" description="Введите название, заметку или метку">
        <CommandInput placeholder="Найти задачу…" />
        <CommandList>
          <CommandEmpty>Ничего не найдено</CommandEmpty>
          <CommandGroup heading={globalSearch ? "Все задачи" : "Задачи"}>
            {uniqueSearchRows.map(({ task, date }) => (
              <CommandItem key={task.id} value={task.title} keywords={[task.note, ...task.tags]} onSelect={() => {
                setSearchOpen(false);
                if (module === "tasks" && !scopedTasks([task], scope).length) setScope(task.done ? "done" : "all");
                openTask({ id: task.id, date });
              }}><ProjectDot project={task.project} />{task.title}</CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
        {!globalSearch && <div className="border-t p-2"><Button variant="ghost" size="sm" onClick={() => setGlobalSearch(true)}>Искать во всех задачах</Button></div>}
      </CommandDialog>
    </TooltipProvider>
  );
}

document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")!).render(<App />);
