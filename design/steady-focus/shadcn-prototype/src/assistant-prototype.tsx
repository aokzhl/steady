// PROTOTYPE, throwaway: the interface of «Ассистент». See assistant-engine.ts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, FileText, History, Moon, Plus, Repeat, RotateCcw, ShieldCheck, Sparkles, Square, Sun, Trash2, WifiOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { dayOptions, scenarios, states, variants, type Assistant, type AssistantState, type Item, type Part, type Proposal, type Turn, type Variant } from "./assistant-engine";
import { canUndo, cardNames, chosenItems, isChange, timerView } from "./assistant-changes";
import { ChangeBody, ChatHistory, IconButton, Pick } from "./assistant-cards";
import { Complaint } from "./assistant-complaint";
import { activeProjects, dateLabel, projects, type Task } from "./model";
import { isPhonePreview } from "./preview-platform";
import { ProjectDot } from "./task-panels";
import "./assistant-prototype.css";

type Shared = { a: Assistant; tasks: Task[]; openTask: (id: string) => void };
type Context = { label: string; clear: () => void } | null;

function ProposalRow({ entry, value, edit }: { entry: Item; value: Proposal; edit: (patch: Partial<Item>) => void }) {
  const open = value.status === "pending";
  const editable = open && (value.verb === "create" || value.verb === "subtasks");
  const project = projects.find(one => one.id === entry.project)?.name ?? "Входящие";
  if (!open && !entry.on) return null;
  return <li className="as-row" data-off={!entry.on || undefined}>
    {open && <Checkbox checked={entry.on} aria-label={`Включить «${entry.title}»`} onCheckedChange={on => edit({ on: on === true })} />}
    <div className="as-row-body">
      {editable ? <input className="as-title-input" aria-label="Название" value={entry.title} onChange={event => edit({ title: event.target.value })} /> : <span className="as-title">{entry.title}</span>}
      {value.verb !== "subtasks" && <div className="as-meta">
        {value.verb === "move" && <><s>{dateLabel(entry.before ?? "", true)}</s><ArrowRight aria-label="станет" /></>}
        {open && value.verb !== "delete" ? <Pick label={dateLabel(entry.date, true) + (entry.time ? `, ${entry.time}` : "")} options={dayOptions} onPick={date => edit({ date })} /> :
          <span>{dateLabel(entry.date, true)}{entry.time && `, ${entry.time}`}</span>}
        {entry.repeat && <span><Repeat />по понедельникам</span>}
        {open && value.verb === "create" ? <Pick label={project} icon={<ProjectDot project={entry.project} />} options={[["Входящие", ""], ...activeProjects().map(one => [one.name, one.id] as [string, string])]} onPick={next => edit({ project: next })} /> :
          <span><ProjectDot project={entry.project} />{project}</span>}
      </div>}
      {!!entry.children?.length && <ul className="as-children">{entry.children.map(child => <li key={child}>{child}</li>)}</ul>}
    </div>
  </li>;
}

// Why a card is out of date; a time tool runs on this Mac only, so its session is the reason.
const staleText = (value: Proposal) => isChange(value) ? "Данные изменились на другом устройстве" : "Задачи изменились на другом устройстве";

// Without the consent a past chat is read only: nothing in it may send anything.
const reading = (a: Assistant) => a.state === "consent";

export function ProposalCard({ turn, value: own, a, tasks, openTask }: { turn: Turn; value: Proposal } & Shared) {
  const value: Proposal = reading(a) && (own.status === "pending" || own.status === "stale") ? { ...own, status: "cancelled" } : own;
  const [title, verb, done] = cardNames(value);
  const { session } = a.world.focus;
  const { gone, busy } = timerView(value, session);
  const status = gone ? "stale" : value.status;
  const change = isChange(value);
  const single = change && value.items.length < 2;
  const op = value.items.length === 1 ? value.items[0].op : undefined;
  const count = !change || value.verb === "catalog" ? (value.status === "pending" ? chosenItems(value, a.world.labels) : value.items.filter(entry => entry.on)).length : 1;
  const danger = value.verb === "delete" || op === "label-delete";
  const hint = value.verb === "delete" ? "Можно вернуть из «Удалённых»" : op === "project-archive" ? "Можно вернуть из архива" : value.timer?.action === "stop" ? "Время сохранится в отчёте" : null;
  const parent = tasks.find(task => task.id === value.parent)?.title;
  return <section className="as-card" data-status={status} data-verb={value.verb} aria-label={title}>
    <header>{danger && <Trash2 />}<b>{title}</b>{!single && <small>{parent ? `«${parent}»` : value.items.length}</small>}</header>
    {value.source && value.status === "pending" && <p className="as-warning"><CircleAlert />Ассистент предложил это, прочитав заметку «{value.source}». Если вы об этом не просили, нажмите «Не надо».</p>}
    {change ? <ChangeBody value={value} edit={(id, patch) => a.editItem(turn.id, id, patch)} a={a} /> : <ul>{value.items.map(entry => <ProposalRow key={entry.id} entry={entry} value={value} edit={patch => a.editItem(turn.id, entry.id, patch)} />)}</ul>}
    {status === "pending" && <footer>
      {busy ? busy.owner && <Button size="sm" variant="secondary" onClick={() => openTask(busy.owner!.id)}>К текущей задаче</Button> :
        <Button size="sm" variant={danger ? "destructive" : "default"} disabled={!count} onClick={() => a.apply(turn.id)}>{verb}{count > 1 && ` ${count}`}</Button>}
      <Button size="sm" variant="ghost" onClick={() => a.cancel(turn.id)}>Не надо</Button>
      {hint && <small>{hint}</small>}
    </footer>}
    {status === "applied" && <footer className="as-done"><Check />{done}{!single && `: ${count}`}{canUndo(value, session) && !reading(a) && <Button size="sm" variant="ghost" onClick={() => a.undo(turn.id)}>Отменить</Button>}</footer>}
    {status === "cancelled" && <footer className="as-muted">{value.closed && "Закрыто новым сообщением. "}Ничего не изменилось</footer>}
    {status === "stale" && <footer className="as-stale"><CircleAlert /><span>{gone ?? staleText(value)}</span>{!gone && <Button size="sm" variant="secondary" onClick={() => a.refresh(turn.id)}>Обновить</Button>}</footer>}
  </section>;
}

function PartView({ part, turn, ...shared }: { part: Part; turn: Turn } & Shared) {
  const { a, tasks, openTask } = shared;
  if (part.kind === "text") return <p className="as-text">{part.text}</p>;
  if (part.kind === "proposal") return <ProposalCard turn={turn} value={part} {...shared} />;
  if (part.kind === "error") return <div className="as-error"><CircleAlert /><span>{part.text}</span>{!reading(a) && <Button size="sm" variant="secondary" onClick={() => a.retry(turn.id)}>Повторить</Button>}</div>;
  if (part.kind === "choices") return part.chosen === undefined && !reading(a) ? <div className="as-choices">{part.options.map(option =>
    <Button key={option} size="sm" variant="secondary" onClick={() => a.send(option)}>{option}</Button>)}</div> : null;
  if (part.kind === "tasks") return <section className="as-card"><header><b>{part.title}</b><small>{part.ids.length}</small></header>
    <ul>{part.ids.flatMap(id => tasks.find(task => task.id === id) ?? []).map(task => <li key={task.id}><button className="as-row as-link" onClick={() => openTask(task.id)}>
      <ProjectDot project={task.project} /><span className="as-row-body"><span className="as-title">{task.title}</span><span className="as-meta">{dateLabel(task.schedule.date, true)}</span></span><ChevronRight /></button></li>)}</ul></section>;
  if (part.kind === "notes") return <>{part.hits.map(hit => {
    const [before, after] = hit.quote.split(hit.match);
    return <section className="as-card" key={hit.task}><button className="as-row as-link" onClick={() => openTask(hit.task)}><FileText />
      <span className="as-row-body"><span className="as-quote">{before}<mark>{hit.match}</mark>{after}</span><span className="as-meta">Заметка задачи «{tasks.find(task => task.id === hit.task)?.title}»</span></span><ChevronRight /></button>
      <footer className="as-muted">{hit.why}</footer></section>;
  })}</>;
  const hours = (minutes: number) => minutes < 60 ? `${minutes} мин` : `${Math.floor(minutes / 60)} ч ${minutes % 60 ? `${minutes % 60} мин` : ""}`;
  return <section className="as-card"><header><b>Фокус, 16–20 ноября</b><small>{hours(part.total)}</small></header>
    <ul className="as-bars">{part.rows.map(row => <li key={row.title}><span>{row.title}</span><b>{hours(row.minutes)}</b><i style={{ width: `${row.minutes / part.rows[0].minutes * 100}%` }} /></li>)}</ul></section>;
}

function Consent({ a, close, accept = a.accept }: { a: Assistant; close: () => void; accept?: () => void }) {
  return <div className="as-consent"><ShieldCheck /><h2>Ассистенту нужны ваши задачи</h2>
    <p>Чтобы отвечать и готовить изменения, он отправляет данные стороннему ИИ.</p>
    <dl><dt>Что отправляется</dt><dd>Ваши сообщения, задачи, заметки, проекты и результаты фокуса</dd>
      <dt>Кому</dt><dd>OpenRouter и провайдеру модели. Используем только тех, кто не хранит данные</dd>
      <dt>Что он меняет</dt><dd>Ничего без вашего нажатия</dd></dl>
    <div><Button onClick={accept}>Разрешить</Button><Button variant="ghost" onClick={close}>Не сейчас</Button></div>
    <small>Отключить можно в настройках в любой момент</small></div>;
}

/* In place of the input while a past chat is read without the consent. */
function ReadOnly({ ask }: { ask: () => void }) {
  return <div className="as-composer"><div className="as-readonly"><span>Ассистент отключён. Чтобы писать, нужно ваше согласие.</span>
    <Button size="sm" variant="secondary" onClick={ask}>Включить…</Button></div></div>;
}

function Working({ a }: { a: Assistant }) {
  return a.status && a.status !== "Пишу" ? <p className="as-working" role="status"><Sparkles />{a.status}…</p> : null;
}

function Composer({ a, context, autoFocus }: { a: Assistant; context: Context; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (autoFocus) input.current?.focus({ preventScroll: true }); }, [autoFocus]);
  const blocked = a.state === "offline" ? "Нет сети. Ассистент ответит, когда она появится, задачи работают как обычно." :
    a.state === "limit" ? "Дневной лимит исчерпан. Ассистент снова ответит завтра." : null;
  const submit = () => { if (text.trim() && !a.status) { a.send(text); setText(""); } };
  return <div className="as-composer">
    {blocked && <p className="as-blocked" role="status">{a.state === "offline" ? <WifiOff /> : <CircleAlert />}{blocked}</p>}
    <form onSubmit={event => { event.preventDefault(); submit(); }}>
      {context && <span className="as-context">Вижу: {context.label}<button type="button" aria-label="Не показывать Ассистенту" onClick={context.clear}><X /></button></span>}
      <textarea ref={input} rows={1} value={text} disabled={!!blocked} placeholder="Спросите или попросите…" aria-label="Сообщение Ассистенту" onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && !isPhonePreview && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }} />
      {a.status ? <Button type="button" size="icon-sm" variant="secondary" aria-label="Остановить" onClick={a.stop}><Square /></Button> :
        <Button type="submit" size="icon-sm" aria-label="Отправить" disabled={!text.trim() || !!blocked}><ArrowUp /></Button>}
    </form>
  </div>;
}

function Hello({ a }: { a: Assistant }) {
  return <div className="as-hello"><h2>Чем помочь?</h2><p>Найду, посчитаю и подготовлю изменения. Применяете их вы.</p>
    <ul>{scenarios.slice(0, 4).map(([id, phrase]) => <li key={id}><button disabled={a.state !== "ready" && a.state !== "error" && a.state !== "stale"} onClick={() => a.send(phrase)}>{phrase}</button></li>)}</ul></div>;
}

const staged = (part: Part) => part.kind !== "text" && part.kind !== "choices" && part.kind !== "error";
const stageName = (part: Part) => part.kind === "proposal" ? cardNames(part)[0] : part.kind === "tasks" ? part.title : part.kind === "notes" ? "Найдено в заметках" : "Отчёт";

/* The talk. `cards` puts the results inline (A); otherwise a line points at the stage (B). */
function Talk({ cards, stage, ...shared }: Shared & { cards: boolean; stage?: (turn: string) => void }) {
  const { a } = shared;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.parentElement?.scrollTo({ top: end.current.offsetTop, behavior: "smooth" }); }, [a.turns, a.status]);
  return <div className="as-talk">
    {!a.turns.length && <Hello a={a} />}
    {a.turns.map((turn, at) => <article key={turn.id}><p className="as-user">{turn.user}</p>
      {turn.parts.map((part, index) => cards || !staged(part) ? <PartView key={index} part={part} turn={turn} {...shared} /> :
        <button key={index} className="as-pointer" onClick={() => stage?.(turn.id)}>{!isPhonePreview && <ArrowLeft />}<b>{stageName(part)}</b>
          <span>{part.kind !== "proposal" ? "" : { pending: "ждёт решения", applied: "готово", cancelled: "отменено", stale: "устарело" }[part.status]}</span></button>)}
      {turn.stopped && <p className="as-muted">Остановлено</p>}
      {/* Under every answer that has come to its end, also in a chat open for reading. */}
      {turn.parts.length > 0 && !(a.status && at === a.turns.length - 1) && <Complaint turn={turn} a={a} />}</article>)}
    <Working a={a} /><div ref={end} />
  </div>;
}

function ChatMenu({ a }: { a: Assistant }) {
  return <><DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="Прошлые чаты"><History /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">{["План на неделю · вчера", "Покупки к празднику · 17 нояб.", "Разбор интервью · 12 нояб."].map(name => <DropdownMenuItem key={name}>{name}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
    <Button size="icon-sm" variant="ghost" aria-label="Новый чат" onClick={a.reset}><Plus /></Button></>;
}

export function AssistantPanel({ variant, context, close, header, session, stage, docked, ...shared }: Shared & {
  variant: Variant; context: Context; close: () => void; header?: ReactNode; /** The running session in the header of the phone. */ session?: ReactNode; stage?: (turn: string) => void; docked?: boolean;
}) {
  const { a } = shared;
  // The chosen variant lists the past chats in the panel, on the phone over the whole screen (#332, the phone specification).
  const listed = variant === "A";
  const [history, setHistory] = useState(false);
  // «Включить…» of a chat open for reading; the consent then returns to this chat.
  const [asking, setAsking] = useState(false);
  const pending = [...a.turns].reverse().find(turn => turn.parts.some(part => part.kind === "proposal" && part.status === "pending"));
  const value = pending?.parts.find(part => part.kind === "proposal");
  // The phone in B: the decision takes the place of the input.
  const decide = isPhonePreview && variant === "B" && value && pending && !a.status;
  return <aside className={cn("as-panel", isPhonePreview && "as-phone")} data-variant={variant} data-docked={docked || undefined} aria-label="Ассистент">
    <header className="as-head">{header ?? <><Button size="icon" variant="ghost" aria-label="Закрыть Ассистента" onClick={close}>{variant === "C" ? <ChevronDown /> : <ChevronLeft />}</Button><h2>Ассистент</h2>{session}</>}
      <span className="as-head-actions">{listed ? <>
        <IconButton label="Прошлые чаты" aria-pressed={history} onClick={() => setHistory(!history)}><History /></IconButton>
        <IconButton label="Новый чат" onClick={() => { a.openChat(null); setHistory(false); }}><Plus /></IconButton></> : <ChatMenu a={a} />}{!isPhonePreview && <Button size="icon-sm" variant="ghost" aria-label="Закрыть Ассистента" onClick={close}><X /></Button>}</span></header>
    {listed && history ? <ChatHistory a={a} back={() => { setHistory(false); setAsking(false); }} /> : reading(a) && (!a.turns.length || asking) ? <Consent a={a} close={close} accept={() => { a.accept(); setAsking(false); }} /> : <><Talk {...shared} cards={isPhonePreview ? !decide : variant === "A"} stage={stage} />
      {decide ? <div className="as-decide"><ProposalCard turn={pending} value={value} {...shared} /></div> : reading(a) ? <ReadOnly ask={() => setAsking(true)} /> : <Composer a={a} context={context} autoFocus={!isPhonePreview} />}</>}
  </aside>;
}

/* B on the Mac: the result fills the workspace instead of a bubble. */
export function AssistantStage({ turn, close, ...shared }: Shared & { turn: Turn; close: () => void }) {
  return <section className="as-stage"><Button variant="ghost" size="sm" onClick={close}><ChevronLeft />К списку</Button>
    <p className="meta-line">Ассистент</p><h1>{stageName(turn.parts.find(staged)!)}</h1><p className="as-stage-user">{turn.user}</p>
    {turn.parts.filter(staged).map((part, index) => <PartView key={index} part={part} turn={turn} {...shared} />)}</section>;
}
export const hasStage = (turn?: Turn) => !!turn?.parts.some(staged);

/* C on the Mac: one line and the last answer over any screen. */
export function AssistantBar({ context, close, ...shared }: Shared & { context: Context; close: () => void }) {
  const { a } = shared;
  const [back, setBack] = useState(0);
  useEffect(() => setBack(0), [a.turns.length]);
  const turn = a.turns[a.turns.length - 1 - back];
  return <aside className="as-bar" aria-label="Ассистент">
    {a.state === "consent" ? <div className="as-bar-answer"><Consent a={a} close={close} /></div> : <>
      {(turn || a.status) && <div className="as-bar-answer"><header><span className="as-user">{turn?.user}</span>
        {a.turns.length > 1 && <span className="as-steps"><Button size="icon-xs" variant="ghost" aria-label="Раньше" disabled={back >= a.turns.length - 1} onClick={() => setBack(back + 1)}><ChevronLeft /></Button>{a.turns.length - back} из {a.turns.length}
          <Button size="icon-xs" variant="ghost" aria-label="Позже" disabled={!back} onClick={() => setBack(back - 1)}><ChevronRight /></Button></span>}
        <Button size="icon-xs" variant="ghost" aria-label="Закрыть Ассистента" onClick={close}><X /></Button></header>
        <div>{turn?.parts.map((part, index) => <PartView key={turn.id + index} part={part} turn={turn} {...shared} />)}<Working a={a} /></div></div>}
      {!turn && <div className="as-bar-hints">{scenarios.slice(0, 4).map(([id, phrase, name]) => <Button key={id} size="sm" variant="secondary" title={phrase} onClick={() => a.send(phrase)}>{name}</Button>)}</div>}
      <Composer a={a} context={context} autoFocus /></>}
  </aside>;
}

export function PrototypeSwitcher({ variant, setVariant, a, open, light, toggleTheme, state, setState }: { state: AssistantState; setState: (state: AssistantState) => void; light: boolean; toggleTheme: () => void; variant: Variant; setVariant: (variant: Variant) => void; a: Assistant; open: () => void }) {
  const keys = Object.keys(variants) as Variant[];
  const step = (by: number) => setVariant(keys[(keys.indexOf(variant) + by + keys.length) % keys.length]);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, [contenteditable], [role=menu], [role=dialog]") || event.metaKey || event.altKey) return;
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
    }
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  return <div className="as-switcher" role="toolbar" aria-label="Управление прототипом">
    <button aria-label="Предыдущий вариант" onClick={() => step(-1)}><ChevronLeft /></button><b>{variant}<span> · {variants[variant]}</span></b>
    <button aria-label="Следующий вариант" onClick={() => step(1)}><ChevronRight /></button>
    <DropdownMenu><DropdownMenuTrigger asChild><button>Сценарий<ChevronDown /></button></DropdownMenuTrigger><DropdownMenuContent>{scenarios.map(([id, phrase, name]) =>
      <DropdownMenuItem key={id} onSelect={() => { open(); a.send(phrase); }}>{name}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
    <DropdownMenu><DropdownMenuTrigger asChild><button>{states[state]}<ChevronDown /></button></DropdownMenuTrigger><DropdownMenuContent>{(Object.keys(states) as AssistantState[]).map(id =>
      <DropdownMenuItem key={id} onSelect={() => { open(); setState(id); }}>{states[id]}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
    <button aria-label={light ? "Тёмная тема" : "Светлая тема"} onClick={toggleTheme}>{light ? <Moon /> : <Sun />}</button>
    <button aria-label="Начать заново" title="Начать заново" onClick={() => location.reload()}><RotateCcw /></button>
  </div>;
}
