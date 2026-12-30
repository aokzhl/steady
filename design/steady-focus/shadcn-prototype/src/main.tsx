import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { addDays } from "date-fns";
import { Activity, ArrowLeft, ChevronRight as ChevronRightIcon, BarChart3, CalendarDays, Command as CommandIcon, Ellipsis, LayoutGrid, ListChecks, PanelLeftClose, PanelLeftOpen, PanelRight, Plus, Search, Settings, Sparkles, Timer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { DeletedElsewhere, guestTasks } from "./account-deletion";
import { AccountMenu } from "./account-dialog";
import { applyTheme, type Theme } from "./settings-dialog";
import { DesignSystem } from "./design-system";
import { MenuBarDemo, menuBarStates, type MenuBarState } from "./menubar-demo";
import { FocusPanel, FocusShelf } from "./focus-panels";
import { ReportPanel } from "./report-panel";
import { useFocus, type Tool } from "./focus-state";
import { PomodoroSettingsDialog } from "./pomodoro-settings";
import { PhoneCalendar, PhoneFocusScreen, PhoneHeader, PhoneSessionCapsule, PhoneNewTask, PhoneQuickCreate } from "./phone-preview";
import { PhoneSettings, settingsParents, settingsTitles, type SettingsPage } from "./phone-settings";
import { addDays as shiftDays, startOfWeek } from "date-fns";
import { completionPatch, focusDefaults, isWeekly, skipPatch, weekOf, demoLabels, demoProjects, demoTasks, doneAt, keyOf, newTask, projects, syncCatalog, today, todayKey, type PomodoroPlan, type Project, type Subtask, type Task, type TaskRef } from "./model";
import { readPreviewStorage, useStoredState } from "./storage";
import { sameLabel, type CatalogActions } from "./catalog";
import { ChildDetails, FocusBusy, ProjectDot, TaskDetails, TaskForm } from "./task-panels";
import { scopeName, DeskWorkspace, findOccurrence, isGeneralScope, MonthWorkspace, noFilter, scopedTasks, Sidebar, type ListFilter } from "./workspace";
import { assistantPreview, emptyStorage, isAndroidPreview, isPhonePreview, minimalCreate } from "./preview-platform";
import { assistantTasks, useAssistant, variants, type AssistantState, type Variant } from "./assistant-engine";
import { AssistantSettings } from "./assistant-cards";
import { AssistantBar, AssistantPanel, AssistantStage, PrototypeSwitcher, hasStage } from "./assistant-prototype";
import "./index.css";
import "./phone-preview.css";
import "./android-preview.css";

const primaryModules = [
  ["tasks", "Задачи", ListChecks],
  ["calendar", "Календарь", CalendarDays],
  ["focus", "Фокус", Timer],
] as const;
const reportModule = ["report", "Отчёт", BarChart3] as const;
const modules = [...primaryModules, reportModule] as const;
type Module = (typeof modules)[number][0] | "settings";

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

function PhoneModuleNav({ current, onChange, openAssistant }: {
  current: Module;
  onChange: (module: Module) => void;
  openAssistant?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const nav = useRef<HTMLElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [reportId, reportLabel, ReportIcon] = reportModule;

  useEffect(() => {
    if (!expanded) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setExpanded(false);
      more.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);

  function selectExtra(next: Module) {
    setExpanded(false);
    more.current?.focus({ preventScroll: true });
    onChange(next);
  }

  return (
    <nav ref={nav} className="ios-nav" aria-label="Разделы Steady" data-expanded={expanded}>
      <div className="ios-nav-primary">
        {primaryModules.map(([id, label, Icon]) => (
          <Button key={id} variant="ghost" className="ios-nav-button" title={label} aria-label={label}
            aria-current={current === id ? "page" : undefined} onClick={() => { setExpanded(false); onChange(id); }}>
            <Icon aria-hidden="true" />
          </Button>
        ))}
        {openAssistant && <Button variant="ghost" className="ios-nav-button" aria-label="Ассистент" onClick={openAssistant}><Sparkles aria-hidden="true" /></Button>}
        <Button ref={more} variant="ghost" className="ios-nav-button" aria-label="Ещё"
          aria-controls={panelId} aria-expanded={expanded} data-current={!expanded && (current === reportId || current === "settings") || undefined}
          onClick={() => setExpanded(open => !open)}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </div>
      <div className="ios-nav-extra" id={panelId} inert={!expanded}>
        <div className="ios-nav-secondary">
          <Button variant="ghost" className="ios-nav-button" title={reportLabel} aria-label={reportLabel}
            aria-current={current === reportId ? "page" : undefined} onClick={() => selectExtra(reportId)}>
            <ReportIcon aria-hidden="true" /><span>{reportLabel}</span>
          </Button>
          <Button variant="ghost" className="ios-nav-button" title="Настройки" aria-label="Настройки"
            aria-current={current === "settings" ? "page" : undefined} onClick={() => selectExtra("settings")}>
            <Settings aria-hidden="true" /><span>Настройки</span>
          </Button>
        </div>
      </div>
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
  const [tasks, setTasks] = useStoredState("tasks", emptyStorage ? [] : assistantPreview ? assistantTasks(demoTasks) : demoTasks);
  const [catalogProjects, setProjects] = useStoredState<Project[]>("projects", demoProjects);
  const [labels, setLabels] = useStoredState<string[]>("labels", demoLabels);
  syncCatalog(catalogProjects, labels);
  const [filter, setFilter] = useStoredState<ListFilter>("filter", noFilter);
  const [expanded, setExpanded] = useStoredState<string[]>("expanded", []);
  const [reportProject, setReportProject] = useState("all");
  const [scope, setScope] = useStoredState("scope", "all");
  const [selected, setSelected] = useStoredState<TaskRef | null>("selected", emptyStorage ? null : { id: "landing", date: todayKey });
  const [sidebarHidden, setSidebarHidden] = useStoredState("sidebar-hidden", false);
  const [draft, setDraft] = useStoredState<Task | null>("draft", null);
  const [focusTask, setFocusTask] = useState("");
  const [taskFocusOpen, setTaskFocusOpen] = useState(false);
  const [pomodoroOwner, setPomodoroOwner] = useState<TaskRef | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>("main");
  // The account, the profile name and the theme of «Настройки» (M15 (#136)); the capture seeds them.
  const [account, setAccount] = useStoredState<string | null>("account", assistantPreview ? "demo@example.com" : null);
  const [profileName, setProfileName] = useStoredState("profile-name", "");
  const [theme, setTheme] = useStoredState<Theme>("theme", assistantPreview ? (new URLSearchParams(location.search).get("theme") === "light" ? "light" : "dark") : "system");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [beforeSettings, setBeforeSettings] = useState<Module>("tasks");
  const [globalSearch, setGlobalSearch] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // «Подробнее» of the minimal sheet turns it into the full form (M9 (#136)).
  const [fullForm, setFullForm] = useState(false);
  const [wide, setWide] = useState(() => innerWidth >= 1080);
  const [notice, setNotice] = useState<{ label: string; undo?: () => void } | null>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const focus = useFocus();
  const taskPomodoroActive = focus.session?.tool === "pomodoro" && !!focus.session.owner;
  const focusPanel = {
    tasks, focus, taskId: focusTask, setTaskId: setFocusTask,
    onTaskPlanChange: (id: string, pomodoro: PomodoroPlan) => updateTask(id, { pomodoro }),
  };

  const activeTask = tasks.find(task => task.id === selected?.id);
  // PROTOTYPE: «Ассистент».
  const [variant, setVariantState] = useState<Variant>(() => {
    const asked = new URLSearchParams(location.search).get("variant") ?? "A";
    return asked in variants ? asked as Variant : "A";
  });
  const a = useAssistant({
    world: () => ({
      tasks, setTasks, projects: catalogProjects, setProjects, labels, setLabels, focus, profileName, setProfileName, theme, setTheme,
      // The card has its own «Отменить», so the notice of the menu is left out.
      catalog: { ...catalog, deleteLabel: dropLabel }, view: { filter, scope }, setView: view => { setFilter(view.filter); setScope(view.scope); },
    }),
    closes: variant === "A",
  });
  // A guest and an account outside the beta see «Ассистент» in the settings only.
  const access: AssistantState = account ? a.state : "guest";
  const hasAssistant = assistantPreview && access !== "guest" && access !== "beta";
  const [assistantOpen, setAssistantOpen] = useState(assistantPreview);
  const [assistantTab, setAssistantTab] = useState(true);
  const [stageTurn, setStageTurn] = useState<string | null>(null);
  const [contextOff, setContextOff] = useState("");
  /** The task whose details have opened the chat on the phone. */
  const [askedTask, setAskedTask] = useState<string | null>(null);
  const lastTurn = a.turns.at(-1);
  const lastStage = hasStage(lastTurn) ? lastTurn?.id ?? null : null;
  useEffect(() => { if (lastStage) setStageTurn(lastStage); }, [lastStage]);
  const setVariant = (next: Variant) => {
    setVariantState(next);
    const url = new URL(location.href);
    url.searchParams.set("variant", next);
    history.replaceState(null, "", url);
  };
  useEffect(() => { if (assistantPreview) applyTheme(theme); }, [theme]);
  const showAssistant = () => { setAssistantOpen(true); setAssistantTab(true); };
  const sidePanel = hasAssistant && assistantOpen && variant !== "C" && !isPhonePreview;
  const stage = sidePanel && variant === "B" ? a.turns.find(turn => turn.id === stageTurn && hasStage(turn)) : undefined;
  const seen = askedTask ? `задача «${askedTask}»` : module === "tasks" && selected && (!isPhonePreview || detailsOpen) && activeTask && !activeTask.deleted ? `задача «${activeTask.title}»` : module === "tasks" ? scopeName(scope) : modules.find(([id]) => id === module)?.[1] ?? "";
  const assistantShared = {
    a, tasks,
    context: contextOff === seen ? null : { label: seen, clear: () => setContextOff(seen) },
    close: () => { setAssistantOpen(false); setAskedTask(null); },
    openTask: (id: string) => {
      const task = tasks.find(entry => entry.id === id);
      if (!task) return;
      setModule("tasks"); setScope("all"); setStageTurn(null); setAssistantTab(false);
      openTask({ id, date: findOccurrence(task, "all") });
    },
  };
  const guest = {
    tasks: tasks.filter(task => !task.deleted).length,
    results: focus.records.length,
    settings: JSON.stringify(focus.plan.settings) !== JSON.stringify(focusDefaults),
  };
  const settings = {
    profileName, setProfileName, theme, setTheme,
    plan: focus.plan, setPlan: focus.setPlan, cycles: focus.cycles, resetCycle: focus.resetCycle,
    assistant: assistantPreview ? (close: () => void) => <AssistantSettings access={access} a={a} turnOn={() => { close(); showAssistant(); }} /> : undefined,
  };
  // The account of this device is gone (#390): its data go too, and the guest comes back with their own.
  // `account-deleted-elsewhere` in the preview storage opens the app as it learns that from sso.
  const [goneAccount, setGoneAccount] = useState<string | null>(null);
  function forgetAccount() {
    focus.forget();
    setAccount(null); setProfileName("");
    setTasks(guestTasks()); setProjects([]); setLabels([]); setDraft(null);
    setFilter(noFilter); setScope("today"); setSelected(null); setDetailsOpen(false);
  }
  useEffect(() => {
    if (!account || !readPreviewStorage("account-deleted-elsewhere", false)) return;
    setGoneAccount(account);
    forgetAccount();
  }, []);
  const onImport = () => setNotice({ label: "Гостевые данные перенесены в аккаунт" });
  const pomodoroTask = pomodoroOwner && tasks.find(task => task.id === pomodoroOwner.id && !task.deleted);
  const docked = !isPhonePreview && wide && (sidePanel || module === "tasks" || createOpen || (module === "calendar" && detailsOpen));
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
    if (isPhonePreview) workspaceRef.current?.scrollTo(0, 0);
  }, [module, scope]);

  useEffect(() => {
    if (taskFocusOpen && !taskPomodoroActive) setTaskFocusOpen(false);
  }, [taskFocusOpen, taskPomodoroActive]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || (!event.metaKey && !event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === "j" && hasAssistant) {
        event.preventDefault();
        setAssistantOpen(open => !open);
        setAssistantTab(true);
      }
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
  }, [scope, draft, createOpen, hasAssistant]);

  function selectModule(next: Module) {
    if (next === "settings" && module !== "settings") {
      setBeforeSettings(module);
      setSettingsPage("main");
    }
    setModule(next);
    setDetailsOpen(false);
    setCreateOpen(false);
  }

  function settingsBack() {
    if (settingsPage === "main") selectModule(beforeSettings);
    // The new password that the deletion asked for goes back to it.
    else setSettingsPage(settingsPage === "reset" && account ? "delete" : settingsParents[settingsPage] ?? "main");
  }

  function openPhoneFocus() {
    if (taskPomodoroActive) setTaskFocusOpen(true);
    else selectModule("focus");
  }

  // #160: a general list resets the labels and the period, a label opens with itself in the filter,
  // and the period stays between projects and labels.
  function selectScope(next: string) {
    setScope(next);
    if (isGeneralScope(next)) setFilter(noFilter);
    else setFilter(current => ({ ...current, labels: next.startsWith("tag:") ? [next.slice(4)] : [], match: "any" }));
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

  function setSkipped(ref: TaskRef, skipped: boolean) {
    const task = tasks.find(item => item.id === ref.id);
    if (task) updateTask(task.id, skipPatch(task, ref.date, skipped));
  }

  // A drop in the calendar (#169): a one-off task changes its day, a weekly occurrence takes a day
  // of its week or none; the notice undoes the move.
  function moveTask(ref: TaskRef, day: string) {
    const task = tasks.find(item => item.id === ref.id);
    if (!task) return;
    if (isWeekly(task)) {
      if (day && weekOf(new Date(day + "T00:00")) !== ref.date) {
        setNotice({ label: "Недельное дело можно перенести только на день его недели (пн–вс)" });
        return;
      }
      setWeekDay(task, ref.date, day);
    } else if (task.schedule.repeat === "none") {
      updateTask(task.id, { schedule: { ...task.schedule, date: day, time: day ? task.schedule.time : "" } });
    } else return;
    setNotice({ label: "Перенесено", undo: () => updateTask(task.id, { schedule: task.schedule, weekDays: task.weekDays }) });
  }

  function setWeekDay(task: Task, week: string, day: string) {
    const { [week]: _previous, ...weekDays } = task.weekDays ?? {};
    updateTask(task.id, { weekDays: day ? { ...weekDays, [week]: day } : weekDays });
  }

  function setChildDone(task: Task, child: string, done: boolean) {
    updateTask(task.id, { subtasks: task.subtasks.map(item => item.id === child ? { ...item, done } : item) });
  }

  function updateChild(task: Task, child: string, patch: Partial<Subtask> | null) {
    if (!patch) {
      updateTask(task.id, { subtasks: task.subtasks.filter(item => item.id !== child) });
      setSelected({ id: task.id, date: selected?.date ?? "" });
      setNotice({ label: "Подзадача перемещена в «Удалённые»", undo: () => updateTask(task.id, { subtasks: task.subtasks }) });
    } else updateTask(task.id, { subtasks: task.subtasks.map(item => item.id === child ? { ...item, ...patch } : item) });
  }

  function dropLabel(name: string) {
    const drop = (own: string[] = []) => own.filter(label => label !== name);
    setLabels(items => drop(items));
    setTasks(items => items.map(task => ({ ...task, tags: drop(task.tags), subtasks: task.subtasks.map(child => child.tags ? { ...child, tags: drop(child.tags) } : child) })));
    setFilter(current => ({ ...current, labels: drop(current.labels) }));
    if (scope === `tag:${name}`) selectScope("all");
  }

  const catalog: CatalogActions = {
    createProject: (name, color = null) => setProjects(items => [...items, { id: crypto.randomUUID(), name, color }]),
    renameProject: (id, name) => setProjects(items => items.map(item => item.id === id ? { ...item, name } : item)),
    setProjectColor: (id, color) => setProjects(items => items.map(item => item.id === id ? { ...item, color } : item)),
    archiveProject: (id, archived) => setProjects(items => items.map(item => item.id === id ? { ...item, archived } : item)),
    renameLabel: (name, next) => {
      if (labels.some(label => label !== name && sameLabel(label, next))) {
        setNotice({ label: `Метка «${next}» уже есть` });
        return;
      }
      const swap = (own: string[] = []) => own.map(label => label === name ? next : label);
      setLabels(items => swap(items));
      setTasks(items => items.map(task => ({ ...task, tags: swap(task.tags), subtasks: task.subtasks.map(child => child.tags ? { ...child, tags: swap(child.tags) } : child) })));
      setFilter(current => ({ ...current, labels: swap(current.labels) }));
      if (scope === `tag:${name}`) setScope(`tag:${next}`);
    },
    deleteLabel: name => {
      const before = { tasks, labels };
      dropLabel(name);
      setNotice({ label: "Метка удалена", undo: () => { setLabels(before.labels); setTasks(before.tasks); } });
    },
    createLabel: name => {
      const existing = labels.find(label => sameLabel(label, name));
      if (existing) return existing;
      setLabels(items => [...items, name]);
      return name;
    },
  };

  // The project line of #188: the active time of the week and its full pomodoros.
  const weekStart = keyOf(startOfWeek(today, { weekStartsOn: 1 }));
  const weekEnd = keyOf(shiftDays(startOfWeek(today, { weekStartsOn: 1 }), 6));
  const projectRecords = focus.records.filter(record => record.day >= weekStart && record.day <= weekEnd &&
    tasks.find(task => task.id === record.owner?.id)?.project === scope);
  const projectSummary = projects.some(project => project.id === scope) ? {
    seconds: projectRecords.reduce((sum, record) => sum + record.seconds, 0),
    pomodoros: projectRecords.reduce((sum, record) => sum + record.pomodoros, 0),
  } : undefined;

  function deleteTask(task: Task) {
    if (focus.session?.owner?.id === task.id) {
      focus.stop();
    }
    updateTask(task.id, { deleted: true, deletedAt: Date.now() });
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
    // The minimal sheet has no way to discard a draft, so it always starts on the current list.
    if (!draft || minimalCreate) setDraft(contextualTask("", date));
    setFullForm(false);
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
      if (isPhonePreview && tool === "pomodoro") {
        setTaskFocusOpen(true);
        return;
      }
      setDetailsOpen(false);
      if (isPhonePreview) selectModule("focus");
      else setNotice({ label: tool === "pomodoro" ? "Помодоро началось" : "Секундомер запущен" });
    } else if (isPhonePreview) openPhoneFocus();
    else selectModule("focus");
  }

  function configurePomodoro(ref: TaskRef) {
    if (focus.session) {
      if (isPhonePreview) openPhoneFocus();
      else selectModule("focus");
    } else setPomodoroOwner(ref);
  }

  const activeRef = activeTask && selected ? {
    id: selected.id,
    date: activeTask.schedule.repeat === "none" ? activeTask.schedule.date : selected.date || findOccurrence(activeTask, "all"),
  } : null;
  const workspace = {
    tasks, scope, onScope: selectScope, selected: isPhonePreview && !detailsOpen ? null : selected, openTask, createTask, sidebarHidden, startTool, configurePomodoro, quickDate: contextualDate(scope),
    setDone: markDone, restoreTask: (id: string) => updateTask(id, { deleted: false }),
    quickAdd: (title: string) => saveTask(contextualTask(title), true),
    filter, onFilter: setFilter, actions: catalog, expanded, setChildDone, projectSummary, setSkipped, moveTask,
    toggleExpanded: (id: string) => setExpanded(items => items.includes(id) ? items.filter(item => item !== id) : [...items, id]),
    openReport: (project: string) => { setReportProject(project); selectModule("report"); },
  };
  const activeChild = activeTask && selected?.child ? activeTask.subtasks.find(child => child.id === selected.child) : undefined;
  const details = activeTask && activeRef && (activeChild ? (
    <ChildDetails key={activeChild.id} task={activeTask} child={activeChild} createLabel={catalog.createLabel} generalPlan={focus.plan}
      update={patch => updateChild(activeTask, activeChild.id, patch)}
      openParent={() => setSelected({ id: activeTask.id, date: selected?.date ?? "" })}
      start={tool => startTool(activeRef, tool)} configure={() => configurePomodoro(activeRef)} />
  ) : (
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
      records={focus.records.filter(record => record.owner?.id === activeTask.id && !record.owner.child)}
      createLabel={catalog.createLabel}
      generalPlan={focus.plan}
      openChild={child => openTask({ id: activeTask.id, date: selected?.date ?? "", child })}
      toggleSkip={() => setSkipped(activeRef, !activeTask.skipped?.includes(activeRef.date))}
      onWeekDay={day => setWeekDay(activeTask, activeRef.date, day)}
    />
  ));
  const form = createOpen && draft && (minimalCreate && !fullForm ? (
    <PhoneQuickCreate draft={draft} update={patch => setDraft(current => current ? { ...current, ...patch } : current)}
      save={() => { saveTask(draft, true); setDraft(null); setCreateOpen(false); }} more={() => setFullForm(true)} />
  ) : (
    <TaskForm draft={draft} update={patch => setDraft(current => current ? { ...current, ...patch } : current)} cancel={() => setCreateOpen(false)} save={() => saveTask(draft)}
      discard={() => setDraft(contextualTask(""))} createLabel={catalog.createLabel} generalPlan={focus.plan} />
  ));

  return (
    <TooltipProvider delayDuration={350}>
      <FocusBusy.Provider value={focus.session ? {
        title: focus.session.title,
        goTo: () => {
          const owner = focus.session?.owner;
          if (!owner) return selectModule("focus");
          selectModule("tasks");
          if (!scopedTasks(tasks, scope).some(item => item.task.id === owner.id)) setScope("all");
          openTask(owner);
        },
      } : null}>
      <div className="preview-scene">
        <div className={cn("app-shell", docked && "has-inspector", sidePanel && docked && "has-assistant", sidebarHidden && "sidebar-hidden", focus.session && "has-session")}>
          {isPhonePreview ? <PhoneHeader
            focus={focus} openFocus={openPhoneFocus}
            openLists={() => setListsOpen(true)}
            openSearch={() => { setGlobalSearch(false); setSearchOpen(true); }}
            page={module === "settings" ? { title: settingsTitles[settingsPage], onBack: settingsBack, busy: settingsBusy } : undefined}
          /> : <header className="titlebar">
            <div className="window-dots" aria-hidden><i /><i /><i /></div>
            <div className="brand"><span className="brand-icon"><Activity /></span><span>Steady</span></div>
            <div className="top-actions">
              <Button variant="ghost" size="icon-sm" className="sidebar-toggle" aria-label={sidebarHidden ? "Показать боковую панель" : "Скрыть боковую панель"} onClick={() => setSidebarHidden(value => !value)}>
                {sidebarHidden ? <PanelLeftOpen /> : <PanelLeftClose />}
              </Button>
              {hasAssistant && <Button variant="ghost" size="sm" aria-pressed={assistantOpen} onClick={() => assistantOpen ? setAssistantOpen(false) : showAssistant()}><Sparkles />Ассистент<kbd className="app-kbd"><CommandIcon /> J</kbd></Button>}
              <AccountMenu account={account} setAccount={setAccount} guest={guest} onImport={onImport} onDelete={forgetAccount} session={focus.session} settings={settings} />
              <Button variant="ghost" size="sm" onClick={() => { setGlobalSearch(false); setSearchOpen(true); }} aria-label="Поиск">
                <Search /><span className="sr-only md:not-sr-only">Поиск</span><kbd className="app-kbd"><CommandIcon /> K</kbd>
              </Button>
              {module !== "tasks" && <Button size="icon-sm" onClick={() => createTask()} aria-label="Новая задача"><Plus /></Button>}
            </div>
          </header>}
          {!isPhonePreview && <aside className="rail"><ModuleNav current={module} onChange={selectModule} iconOnly /></aside>}
          {!isPhonePreview && !sidebarHidden && <Sidebar scope={scope} onScope={selectScope} tasks={tasks} actions={catalog} />}
          <main className="workspace" ref={workspaceRef}>
            {stage && <AssistantStage turn={stage} {...assistantShared} close={() => setStageTurn(null)} />}
            <div hidden={!!stage} className="contents">
            <ModuleSurface show={module === "tasks"}><DeskWorkspace {...workspace} /></ModuleSurface>
            <ModuleSurface show={module === "calendar"}>{isPhonePreview ? <PhoneCalendar {...workspace} /> : <MonthWorkspace {...workspace} />}</ModuleSurface>
            <ModuleSurface show={module === "focus"}><FocusPanel {...focusPanel} /></ModuleSurface>
            <ModuleSurface show={module === "report"}><ReportPanel tasks={tasks} focus={focus} project={reportProject} onProject={setReportProject} /></ModuleSurface>
            {isPhonePreview && <ModuleSurface show={module === "settings"}>
              <PhoneSettings page={settingsPage} onPageChange={setSettingsPage} account={account} setAccount={setAccount} {...settings}
                guest={guest} onImport={onImport} onDelete={forgetAccount} onBusy={setSettingsBusy} session={focus.session} pending={focus.records.filter(record => record.delivery === "pending").length} />
            </ModuleSurface>}
            </div>
          </main>
          {sidePanel && (assistantTab || !docked) && <AssistantPanel variant={variant} {...assistantShared} docked={docked} stage={setStageTurn}
            header={<div className="as-tabs"><button aria-pressed={false} onClick={() => setAssistantTab(false)}>Детали</button><button aria-pressed>Ассистент</button></div>} />}
          {hasAssistant && assistantOpen && isPhonePreview && <AssistantPanel variant={variant} {...assistantShared}
            session={<PhoneSessionCapsule focus={focus} openFocus={() => { setAssistantOpen(false); openPhoneFocus(); }} />} />}
          {hasAssistant && assistantOpen && variant === "C" && !isPhonePreview && <AssistantBar {...assistantShared} />}
          {docked && !(sidePanel && assistantTab) && (
            <aside className="inspector" aria-label="Инспектор">
              {sidePanel && <div className="as-head"><div className="as-tabs"><button aria-pressed>Детали</button><button aria-pressed={false} onClick={() => setAssistantTab(true)}>Ассистент</button></div></div>}
              <div className="inspector-label"><PanelRight /> {createOpen ? "Новая задача" : "Детали"}
                {(createOpen || (module === "calendar" && detailsOpen)) && <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Закрыть панель" onClick={() => { setCreateOpen(false); setDetailsOpen(false); }}><X /></Button>}
              </div>
              {form || details || <div className="empty-state"><LayoutGrid /><h2>Выберите задачу</h2></div>}
            </aside>
          )}
          {isPhonePreview ? module === "tasks" && !["done", "trash"].includes(scope) && <PhoneNewTask onClick={() => createTask()} /> :
            <FocusShelf focus={focus} openFocus={() => selectModule("focus")} />}
          {isPhonePreview ? <PhoneModuleNav current={module} onChange={selectModule} openAssistant={hasAssistant ? showAssistant : undefined} /> :
            <div className="mobile-modules"><ModuleNav current={module} onChange={selectModule} /></div>}
        </div>
        {notice && <div className="app-notice" role="status">{notice.label}{notice.undo && <Button size="xs" variant="ghost" onClick={() => { notice.undo?.(); setNotice(null); }}>Отменить</Button>}</div>}
      </div>
      {assistantPreview && <PrototypeSwitcher variant={variant} setVariant={setVariant} a={a} open={showAssistant} state={access}
        setState={next => { setAccount(next === "guest" ? null : account ?? "demo@example.com"); a.setState(next === "guest" ? "ready" : next); }} light={theme === "light"} toggleTheme={() => setTheme(theme === "light" ? "dark" : "light")} />}
      {isPhonePreview && <Sheet open={listsOpen} onOpenChange={setListsOpen}>
        <SheetContent side="left" showCloseButton={false} className="ios-drawer">
          <SheetHeader className="flex-row items-center justify-between">
            <SheetTitle>Списки и проекты</SheetTitle>
            <SheetDescription className="sr-only">Выберите список, проект или метку</SheetDescription>
            <Button variant="ghost" size="icon" aria-label="Закрыть списки" onClick={() => setListsOpen(false)}><X /></Button>
          </SheetHeader>
          <Sidebar scope={scope} tasks={tasks} actions={catalog} onScope={next => { selectScope(next); setListsOpen(false); }} />
        </SheetContent>
      </Sheet>}
      <Sheet open={!docked && (createOpen || (detailsOpen && !!details))} onOpenChange={open => {
        if (!open) { setDetailsOpen(false); setCreateOpen(false); }
      }}>
        <SheetContent side={isPhonePreview ? "bottom" : "right"} showCloseButton={false}
          className={isPhonePreview ? "ios-task-sheet gap-0" : "w-full gap-0 overflow-y-auto sm:max-w-[430px]"}
          onOpenAutoFocus={isPhonePreview && !createOpen ? event => {
            event.preventDefault();
            if (event.target instanceof HTMLElement) event.target.focus();
          } : undefined}>
          <SheetHeader className="flex-row items-center gap-2 border-b">
            <Button variant="ghost" size="icon-sm" aria-label="Назад" onClick={() => { setDetailsOpen(false); setCreateOpen(false); }}><ArrowLeft /></Button>
            <SheetTitle>{createOpen ? "Новая задача" : "Детали задачи"}</SheetTitle>
            {/* The chat about the open task: the bar with «Ассистент» is under this sheet. */}
            {isPhonePreview && hasAssistant && !createOpen && <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Спросить Ассистента о задаче" onClick={() => { showAssistant(); setAskedTask(activeTask?.title ?? null); setDetailsOpen(false); }}><Sparkles /></Button>}
            <SheetDescription className="sr-only">{createOpen && minimalCreate && !fullForm ? "Название новой задачи" : "Расписание, приоритет, метки, подзадачи и заметка"}</SheetDescription>
          </SheetHeader>
          {form || details}
        </SheetContent>
      </Sheet>
      {goneAccount && <DeletedElsewhere email={goneAccount} onClose={() => setGoneAccount(null)} />}
      {pomodoroOwner && pomodoroTask && (
        <PomodoroSettingsDialog
          initialPlan={pomodoroTask.pomodoro ?? focus.plan}
          taskTitle={pomodoroTask.title}
          launch
          onClose={() => setPomodoroOwner(null)}
          onSave={(plan, remember) => startTool(pomodoroOwner, "pomodoro", plan, remember)}
        />
      )}
      <CommandDialog open={searchOpen} onOpenChange={setSearchOpen} title="Поиск задач" description="Введите название, заметку или метку"
        filter={(value, search, keywords = []) => [value, ...keywords].some(text => text.toLocaleLowerCase("ru-RU").includes(search.toLocaleLowerCase("ru-RU"))) ? 1 : 0}>
        <CommandInput placeholder="Найти задачу…" />
        <CommandList>
          <CommandEmpty>
            <p>Ничего не найдено</p>
            {!globalSearch && <p className="mt-1 text-xs text-muted-foreground">В этом списке совпадений нет. Попробуйте искать во всех задачах.</p>}
          </CommandEmpty>
          <CommandGroup heading={globalSearch ? "Все задачи" : "Задачи"}>
            {uniqueSearchRows.map(({ task, date }) => (
              <CommandItem key={task.id} value={task.title} keywords={[task.note, ...task.tags]} onSelect={() => {
                setSearchOpen(false);
                if (module === "tasks" && !scopedTasks([task], scope).length) setScope(task.done ? "done" : "all");
                openTask({ id: task.id, date });
              }}><ProjectDot project={task.project} />{task.title}</CommandItem>
            ))}
            {/* A matching subtask comes with its parent as the path (#162). */}
            {uniqueSearchRows.flatMap(({ task, date }) => task.subtasks.map(child => (
              <CommandItem key={`${task.id}:${child.id}`} value={`subtask:${child.id}`} keywords={[child.title, child.note ?? ""]} onSelect={() => {
                setSearchOpen(false);
                if (module === "tasks" && !scopedTasks([task], scope).length) setScope(task.done ? "done" : "all");
                openTask({ id: task.id, date, child: child.id });
              }}><ProjectDot project={task.project} /><span className="search-path"><span>{task.title}</span><ChevronRightIcon /><span>{child.title}</span></span></CommandItem>
            )))}
          </CommandGroup>
        </CommandList>
        {!globalSearch && <div className="border-t p-2"><Button variant="ghost" size="sm" onClick={() => setGlobalSearch(true)}>Искать во всех задачах</Button></div>}
      </CommandDialog>
      {isPhonePreview && <PhoneFocusScreen focus={focus} open={taskFocusOpen && taskPomodoroActive} onOpenChange={setTaskFocusOpen}>
        <FocusPanel {...focusPanel} fullScreen />
      </PhoneFocusScreen>}
      </FocusBusy.Provider>
    </TooltipProvider>
  );
}

document.documentElement.classList.add("dark");
if (isPhonePreview) {
  document.documentElement.classList.add("phone-preview", isAndroidPreview ? "android-preview" : "ios-preview");
  document.title = isAndroidPreview ? "Steady · Макет Android" : "Steady · Макет iPhone";
}
const designSystem = import.meta.env.MODE === "design-system";
if (designSystem) document.title = "Steady · Дизайн-система";
// `?demo=<state>` opens the menu bar and notch demo of #179–#181 instead of the window.
const menuBarDemo = new URLSearchParams(location.search).get("demo") as MenuBarState | null;
const showMenuBar = !isPhonePreview && !!menuBarDemo && menuBarStates.includes(menuBarDemo);
if (showMenuBar) document.title = "Steady · Строка меню и вырез";
createRoot(document.getElementById("root")!).render(designSystem ? <DesignSystem /> : showMenuBar ? <MenuBarDemo state={menuBarDemo!} /> : <App />);
