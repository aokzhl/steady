import { useState } from "react";
import { addDays, addMonths, endOfMonth, format, startOfMonth, startOfWeek } from "date-fns";
import { ru } from "date-fns/locale";
import { BarChart3, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CloudUpload, Hash, History, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { toolName, type Focus, type FocusRecord, type Tool } from "./focus-state";
import { keyOf, projects, tags, today, type Task } from "./model";
import { isPhonePreview } from "./preview-platform";
import { labelChoice, PhoneLabelSheet } from "./workspace";

type Period = "day" | "week" | "month";
type Group = "tasks" | "projects" | "tools";
type EmptyKind = "history" | "period" | "filters" | "error";

const duration = (seconds: number) => {
  if (seconds < 60) return `${seconds} с`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return hours ? `${hours} ч ${minutes} мин` : `${minutes} мин`;
};
const plural = (count: number, one: string, few: string, many: string) =>
  count % 10 === 1 && count % 100 !== 11 ? one : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? few : many;

function range(period: Period, shift: number) {
  if (period === "day") { const day = addDays(today, shift); return [day, day]; }
  if (period === "month") { const month = addMonths(today, shift); return [startOfMonth(month), endOfMonth(month)]; }
  const first = addDays(startOfWeek(today, { weekStartsOn: 1 }), shift * 7);
  return [first, addDays(first, 6)];
}

// Four empty states that read apart (#186); the texts are a proposal for the PR.
const emptyTexts: Record<EmptyKind, [string, string, typeof History]> = {
  history: ["Записей пока нет", "Запустите помодоро или секундомер у задачи — время появится здесь.", History],
  period: ["За этот период записей нет", "Перейдите к другому периоду стрелками или нажмите «Сегодня».", BarChart3],
  filters: ["Нет записей по выбранным фильтрам", "Измените проект, метки или инструмент.", SearchX],
  error: ["Не удалось прочитать записи", "Данные на месте. Повторите попытку.", CircleAlert],
};

function ReportEmpty({ kind, reset }: { kind: EmptyKind; reset?: () => void }) {
  const [title, hint, Icon] = emptyTexts[kind];
  return (
    <div className={cn("report-empty", kind === "error" && "is-error")}>
      <Icon />
      <div><strong>{title}</strong><p>{hint}</p></div>
      {kind === "filters" && <Button variant="secondary" size="sm" onClick={reset}>Сбросить фильтры</Button>}
      {kind === "error" && <Button variant="secondary" size="sm">Повторить</Button>}
    </div>
  );
}

export function ReportPanel({ tasks, focus, project, onProject: setProject }: { tasks: Task[]; focus: Focus; project: string; onProject: (project: string) => void }) {
  const [period, setPeriod] = useState<Period>("week");
  const [shift, setShift] = useState(0);
  const [tool, setTool] = useState("all");
  const [labels, setLabels] = useState<string[]>([]);
  const [match, setMatch] = useState<"any" | "all">("any");
  const [group, setGroup] = useState<Group>("tasks");
  const [view, setView] = useState("overview");
  const [first, last] = range(period, shift);
  const taskOf = (record: FocusRecord) => tasks.find(task => task.id === record.owner?.id);
  // A subtask's result belongs to the project of its parent; labels are the subtask's own (#187).
  const labelsOf = (record: FocusRecord) => {
    const task = taskOf(record);
    const child = task?.subtasks.find(item => item.id === record.owner?.child);
    return record.owner?.child ? child?.tags ?? [] : task?.tags ?? [];
  };
  const inPeriod = focus.records.filter(record => record.day >= keyOf(first) && record.day <= keyOf(last));
  const records = inPeriod.filter(record =>
    (tool === "all" || record.tool === tool) &&
    (project === "all" || (taskOf(record)?.project ?? "") === (project === "inbox" ? "" : project)) &&
    (!labels.length || (match === "all" ? labels.every(label => labelsOf(record).includes(label)) : labels.some(label => labelsOf(record).includes(label)))));
  const total = records.reduce((sum, record) => sum + record.seconds, 0);
  const full = records.reduce((sum, record) => sum + record.pomodoros, 0);
  const pending = focus.records.filter(record => record.delivery === "pending").length;
  const showStates = new URLSearchParams(location.search).has("report-states");
  const empty: EmptyKind | null = !focus.records.length ? "history" : !inPeriod.length ? "period" : !records.length ? "filters" : null;
  const resetFilters = () => { setTool("all"); setProject("all"); setLabels([]); };

  const byTools = (items: FocusRecord[]) => (["pomodoro", "stopwatch"] as Tool[])
    .map(item => [toolName(item), items.filter(record => record.tool === item).reduce((sum, record) => sum + record.seconds, 0)] as const)
    .filter(([, seconds]) => seconds).map(([name, seconds]) => `${name} ${duration(seconds)}`).join(" · ");
  const sum = (items: FocusRecord[]) => items.reduce((value, record) => value + record.seconds, 0);
  type Row = { id: string; title: string; seconds: number; detail: string; children?: Row[] };
  const rows: Row[] = group === "tools"
    ? (["pomodoro", "stopwatch"] as Tool[]).map(item => records.filter(record => record.tool === item))
      .filter(items => items.length).map(items => ({ id: items[0].tool, title: toolName(items[0].tool), seconds: sum(items), detail: `${items.length} ${plural(items.length, "запись", "записи", "записей")}` }))
    : group === "projects"
      ? [...new Set(records.map(record => record.owner ? taskOf(record)?.project ?? "" : "none"))].map(id => {
          const items = records.filter(record => (record.owner ? taskOf(record)?.project ?? "" : "none") === id);
          return { id, title: id === "none" ? "Без задачи" : projects.find(item => item.id === id)?.name ?? "Входящие", seconds: sum(items), detail: byTools(items) };
        })
      : [...new Set(records.map(record => record.owner?.id ?? ""))].map(id => {
          // Subtasks under their parent: the parent's total takes their work once (#187).
          const items = records.filter(record => (record.owner?.id ?? "") === id);
          const task = tasks.find(item => item.id === id);
          const children = [...new Set(items.filter(record => record.owner?.child).map(record => record.owner!.child!))].map(child => {
            const own = items.filter(record => record.owner?.child === child);
            return { id: child, title: task?.subtasks.find(item => item.id === child)?.title ?? own[0].title, seconds: sum(own), detail: byTools(own) };
          });
          return { id, title: task?.title ?? items[0].title ?? "Без задачи", seconds: sum(items), detail: byTools(items), children };
        });
  rows.sort((a, b) => b.seconds - a.seconds);

  // The timeline: results with their rest and pauses, and completion moments without a duration (#186).
  const checks = tasks.flatMap(task => Object.entries(task.checkedAt ?? {}).map(([, moment]) => ({ task, moment })))
    .filter(({ moment }) => moment >= first.getTime() && moment < addDays(last, 1).getTime() && tool === "all" && project === "all" && !labels.length);
  const timeline: { at: number; record?: FocusRecord; check?: { task: Task; moment: number } }[] = [
    ...records.map(record => ({ at: record.start, record })),
    ...checks.map(check => ({ at: check.moment, check })),
  ].sort((a, b) => a.at - b.at);

  const labelsButton = (
    <Button variant={labels.length ? "secondary" : "outline"} size="sm" className="report-labels"><Hash />{labels.length ? labelChoice(labels, match) : "Метки"}<ChevronDown /></Button>
  );
  const rangeLabel = `${format(first, "d MMM", { locale: ru })}${period !== "day" ? ` — ${format(last, "d MMM", { locale: ru })}` : ""}`;
  return (
    <section className="module-page report-page">
      <div className="module-heading">
        <div>
          <div className="report-range">
            <Button variant="ghost" size="icon-xs" aria-label="Предыдущий период" onClick={() => setShift(value => value - 1)}><ChevronLeft /></Button>
            <p className="meta-line">{rangeLabel}</p>
            <Button variant="ghost" size="icon-xs" aria-label="Следующий период" onClick={() => setShift(value => value + 1)}><ChevronRight /></Button>
            <Button variant="secondary" size="xs" disabled={!shift} onClick={() => setShift(0)}>Сегодня</Button>
          </div>
          <h1>Отчёт</h1>
        </div>
        {/* #185: results that wait for Focus, with a retry that does not stop local work. */}
        {pending > 0 && (
          <div className="report-pending" role="status">
            <CloudUpload /><span>{pending} {plural(pending, "результат ожидает", "результата ожидают", "результатов ожидают")} отправки</span>
            <Button variant="ghost" size="xs">Повторить</Button>
          </div>
        )}
      </div>
      <div className="report-filters">
        <Tabs value={period} onValueChange={value => { setPeriod(value as Period); setShift(0); }}><TabsList><TabsTrigger value="day">День</TabsTrigger><TabsTrigger value="week">Неделя</TabsTrigger><TabsTrigger value="month">Месяц</TabsTrigger></TabsList></Tabs>
        <Select value={project} onValueChange={setProject}><SelectTrigger size="sm" aria-label="Проект отчёта"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Все проекты</SelectItem>
            <SelectItem value="inbox">Входящие</SelectItem>
            {projects.map(item => <SelectItem value={item.id} key={item.id}>{item.name}{item.archived ? " · архив" : ""}</SelectItem>)}
          </SelectContent>
        </Select>
        {isPhonePreview ? (
          <PhoneLabelSheet selected={labels} match={match} setMatch={setMatch} button={labelsButton}
            toggle={tag => setLabels(current => current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag])} />
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{labelsButton}</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-44">
              {tags.map(tag => (
                <DropdownMenuCheckboxItem key={tag} checked={labels.includes(tag)} onSelect={event => event.preventDefault()}
                  onCheckedChange={() => setLabels(current => current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag])}>#{tag}</DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!isPhonePreview && labels.length > 1 && (
          <Tabs value={match} onValueChange={value => setMatch(value as "any" | "all")}><TabsList><TabsTrigger value="any">Любая</TabsTrigger><TabsTrigger value="all">Все</TabsTrigger></TabsList></Tabs>
        )}
        <Select value={tool} onValueChange={setTool}><SelectTrigger size="sm" aria-label="Инструмент отчёта"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Все инструменты</SelectItem><SelectItem value="pomodoro">Помодоро</SelectItem><SelectItem value="stopwatch">Секундомер</SelectItem></SelectContent>
        </Select>
      </div>
      {showStates ? (
        // `?report-states` shows the four empty states together for the reference of #186.
        <div className="report-states">
          {(Object.keys(emptyTexts) as EmptyKind[]).map(kind => (
            <div className="report-card" key={kind}><ReportEmpty kind={kind} reset={resetFilters} /></div>
          ))}
        </div>
      ) : (
        <div className="report-card">
          <div><BarChart3 className="size-4 text-primary" /> <h2>Активное время</h2></div>
          <div className="report-stats"><strong>{duration(total)}</strong><span>Полные помодоро · {full}</span></div>
          <div className="report-views">
            <Tabs value={view} onValueChange={setView}><TabsList><TabsTrigger value="overview">Сводка</TabsTrigger><TabsTrigger value="timeline">Хронология</TabsTrigger></TabsList></Tabs>
            {view === "overview" && (
              <Tabs value={group} onValueChange={value => setGroup(value as Group)}>
                <TabsList aria-label="Группировка"><TabsTrigger value="tasks">Задачи</TabsTrigger><TabsTrigger value="projects">Проекты</TabsTrigger><TabsTrigger value="tools">Инструменты</TabsTrigger></TabsList>
              </Tabs>
            )}
          </div>
          {empty ? <ReportEmpty kind={empty} reset={resetFilters} /> : view === "overview" ?
            <ul className="report-rows">{rows.map(row => <li key={row.id}>
              <div className="flex justify-between gap-3"><span>{row.title}</span><strong>{duration(row.seconds)}</strong></div>
              {row.detail && <small className="report-detail">{row.detail}</small>}
              <div aria-hidden className="report-progress"><i style={{ width: `${total ? row.seconds / total * 100 : 0}%` }} /></div>
              {row.children?.map(child => (
                <div className="report-child" key={child.id}>
                  <div className="flex justify-between gap-3"><span>{child.title}</span><span>{duration(child.seconds)}</span></div>
                  <small className="report-detail">{child.detail}</small>
                </div>
              ))}
            </li>)}</ul> :
            <ul className="report-rows">{timeline.map(item => item.record ? (
              <li key={item.record.id}>
                <div className="flex justify-between gap-3">
                  <span>{item.record.owner?.child ? <span className="text-muted-foreground">{taskOf(item.record)?.title} › </span> : null}{item.record.owner?.child ? taskOf(item.record)?.subtasks.find(child => child.id === item.record?.owner?.child)?.title : taskOf(item.record)?.title ?? item.record.title}</span>
                  <strong>{duration(item.record.seconds)}</strong>
                </div>
                <p className="text-xs text-muted-foreground">{format(item.record.start, "d MMM", { locale: ru })} · {format(item.record.start, "HH:mm")} — {format(item.record.end, "HH:mm")} · {toolName(item.record.tool)}</p>
                {item.record.rest || item.record.paused ? (
                  <p className="report-detail">{[item.record.rest && `Отдых ${duration(item.record.rest)}`, item.record.paused && `пауза ${duration(item.record.paused)}`].filter(Boolean).join(" · ")}</p>
                ) : null}
              </li>
            ) : item.check && (
              <li key={`${item.check.task.id}:${item.at}`} className="report-check">
                <div className="flex items-center gap-2"><Check /><span>{item.check.task.title}</span></div>
                <p className="text-xs text-muted-foreground">{format(item.at, "d MMM", { locale: ru })} · {format(item.at, "HH:mm")} · выполнено</p>
              </li>
            ))}</ul>}
        </div>
      )}
    </section>
  );
}
