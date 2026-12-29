// PROTOTYPE, throwaway: the screens of «Ассистент» added by #332. See assistant-changes.ts.
import { Fragment, useId, useState, type ComponentProps, type ReactNode } from "react";
import { ArrowRight, ChevronDown, ChevronLeft, CircleAlert, Hash, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { plural } from "./account-dialog";
import { catalogName, fromTasks, labelTasks, paletteName, projectTasks, takenLabel, timerView, type Change } from "./assistant-changes";
import type { Assistant, AssistantState, Chat, Item, Proposal } from "./assistant-engine";
import { projectName } from "./catalog";
import { toolName } from "./focus-state";
import { projectPalette } from "./model";
import { planSummary, ProjectDot } from "./task-panels";
import { taskCount } from "./workspace";

export function IconButton({ label, tip = label, ...props }: { label: string; tip?: string } & ComponentProps<typeof Button>) {
  return <Tooltip><TooltipTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={label} {...props} /></TooltipTrigger><TooltipContent>{tip}</TooltipContent></Tooltip>;
}

export function Pick({ label, options, onPick, icon }: { label: string; options: [string, string, ReactNode?][]; onPick: (value: string) => void; icon?: ReactNode }) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><button className="as-pick">{icon}{label}<ChevronDown /></button></DropdownMenuTrigger>
    <DropdownMenuContent align="start">{options.map(([name, value, mark]) => <DropdownMenuItem key={name} onSelect={() => onPick(value)}>{mark}{name}</DropdownMenuItem>)}</DropdownMenuContent>
  </DropdownMenu>;
}

const Swatch = ({ color }: { color?: string | null }) => <span className={color ? "palette-dot" : "palette-dot is-empty"} style={color ? { background: `var(--${color})` } : undefined} />;
const colorOptions: [string, string, ReactNode][] = [...projectPalette.map(([token, name]) => [name, token, <Swatch color={token} />] as [string, string, ReactNode]), ["Без цвета", "", <Swatch />]];

function CatalogRow({ entry, value, edit, a }: { entry: Item; value: Proposal; edit: (patch: Partial<Item>) => void; a: Assistant }) {
  const open = value.status === "pending";
  const many = value.items.length > 1;
  const { tasks, labels } = a.world;
  const { op, target = "" } = entry;
  const takenId = useId();
  const [counted] = useState(() => op?.startsWith("label") ? labelTasks(tasks, target) : projectTasks(tasks, target));
  if (!open && !entry.on) return null;
  const taken = open ? takenLabel(entry, labels) : undefined;
  const label = op?.startsWith("label");
  const rename = op === "project-rename" || op === "label-rename";
  const editable = open && (rename || op === "project-create" || op === "label-create");
  const colored = op === "project-create" || op === "project-color";
  const mark = label ? <Hash /> : op === "project-create" ? null : <ProjectDot project={target} />;
  return <li className="as-row" data-off={!entry.on || undefined}>
    {open && many && <Checkbox checked={entry.on} aria-label={`Включить «${entry.title}»`} onCheckedChange={on => edit({ on: on === true })} />}
    <div className="as-row-body">
      <div className="as-name">{mark}{rename && <><s>{entry.before}</s><ArrowRight aria-label="станет" /></>}
        {editable ? <input className="as-title-input" aria-label="Название" aria-invalid={!!taken || undefined} aria-describedby={taken ? takenId : undefined} value={entry.title} onChange={event => edit({ title: event.target.value })} /> : <span className="as-title">{entry.title}</span>}</div>
      {taken ? <p className="as-taken" id={takenId}><CircleAlert />Метка «{taken}» уже есть. Выберите другое название.</p> : <div className="as-meta">
        {many && <span>{catalogName(op!)}</span>}
        {op === "project-color" && <><s><Swatch color={entry.beforeColor} />{paletteName(entry.beforeColor)}</s><ArrowRight aria-label="станет" /></>}
        {colored && (open ? <Pick label={paletteName(entry.color)} icon={<Swatch color={entry.color} />} options={colorOptions} onPick={color => edit({ color: color || null })} /> :
          <span><Swatch color={entry.color} />{paletteName(entry.color)}</span>)}
        {rename && <span>{taskCount(counted)}</span>}
        {op === "project-archive" && <span>{taskCount(counted)} {plural(counted, "скроется", "скроются", "скроются")} из общих списков и календаря</span>}
        {op === "project-restore" && <span>Задачи снова появятся в общих списках и календаре</span>}
        {op === "label-delete" && <span>Снимется с {fromTasks(counted)}, сами задачи останутся</span>}
      </div>}
    </div>
  </li>;
}

function Changes({ changes }: { changes: Change[] }) {
  return <dl className="as-changes">{changes.map(({ label, before, after }) => <Fragment key={label}><dt>{label}</dt>
    <dd>{before && <><s>{before}</s><ArrowRight aria-label="станет" /></>}<span>{after}</span></dd></Fragment>)}</dl>;
}

const TaskLine = ({ id, title, children, a }: { id?: string; title: string; children?: ReactNode; a: Assistant }) => {
  const project = a.world.tasks.find(task => task.id === id)?.project ?? "";
  return <div className="as-row"><div className="as-row-body"><span className="as-title">{title}</span>
    {(children || id) && <div className="as-meta">{children}{id && <span><ProjectDot project={project} />{projectName(project)}</span>}</div>}</div></div>;
};

/* What a card of #332 shows between its title and its buttons. */
export function ChangeBody({ value, edit, a }: { value: Proposal; edit: (id: string, patch: Partial<Item>) => void; a: Assistant }) {
  const { tasks, focus } = a.world;
  if (value.verb === "catalog") return <ul>{value.items.map(entry => <CatalogRow key={entry.id} entry={entry} value={value} edit={patch => edit(entry.id, patch)} a={a} />)}</ul>;
  if (value.verb === "settings") return <Changes changes={value.changes!} />;
  if (value.verb === "repeat") return <><TaskLine id={value.task} title={tasks.find(task => task.id === value.task)?.title ?? ""} a={a} />
    <Changes changes={value.changes!} />{value.changes![0].before !== "Не повторяется" && <p className="as-note">Прошлые дни, отметки, пропуски и переносы не изменятся</p>}</>;
  const timer = value.timer!;
  const { busy } = timerView(value, focus.session);
  const own = tasks.find(task => task.id === timer.task)?.pomodoro;
  return <>{busy && <p className="as-warning"><CircleAlert /><span>Уже идёт {toolName(busy.tool).toLowerCase()} «{busy.title}». Остановите эту сессию, чтобы начать новую.</span></p>}
    <TaskLine id={timer.task} title={timer.title} a={a}>{timer.action === "start" && timer.tool === "pomodoro" && <span>{planSummary(own ?? focus.plan)}</span>}</TaskLine></>;
}

/* Asks before something that cannot be brought back, like «Удалить черновик?» of the mockup. */
function Ask({ title, text, verb, cancel, danger = true, onDone, onClose, children }: {
  title: string; text: string; verb: string; cancel: string; danger?: boolean; onDone: () => void; onClose: () => void; children?: ReactNode;
}) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent showCloseButton={false} className="max-w-sm gap-3 p-5">
      <DialogTitle className="text-base">{title}</DialogTitle>
      <DialogDescription>{text}</DialogDescription>
      {children}
      <div className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>{cancel}</Button>
        <Button type="button" variant={danger ? "destructive" : "default"} size="sm" onClick={() => { onDone(); onClose(); }}>{verb}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

/* «Прошлые чаты» takes the place of the talk. */
export function ChatHistory({ a, back }: { a: Assistant; back: () => void }) {
  const [asked, setAsked] = useState<Chat | null>(null);
  return <div className="as-history">
    <header><IconButton label="Вернуться к чату" onClick={back}><ChevronLeft /></IconButton><h2>Прошлые чаты</h2></header>
    {a.chats.length ? <ul>{a.chats.map(chat => <li key={chat.id}>
      <button className="as-chat" aria-current={chat.id === a.chat || undefined} onClick={() => { a.openChat(chat.id); back(); }}><span>{chat.title}</span><small>{chat.id === a.chat ? "Открыт сейчас" : chat.date}</small></button>
      <IconButton label={`Удалить чат «${chat.title}»`} tip="Удалить чат" onClick={() => setAsked(chat)}><Trash2 /></IconButton></li>)}</ul> :
      <p className="as-muted">Прошлых чатов нет</p>}
    {asked && <Ask title="Удалить чат?" text={`«${asked.title}» исчезнет на всех устройствах, вернуть его нельзя. Задачи не изменятся.`} verb="Удалить" cancel="Оставить"
      onDone={() => a.deleteChat(asked.id)} onClose={() => setAsked(null)} />}
  </div>;
}

/* The section of «Настройки». */
export function AssistantSettings({ access, a, turnOn }: { access: AssistantState; a: Assistant; turnOn: () => void }) {
  const [asking, setAsking] = useState(false);
  const [wipe, setWipe] = useState(false);
  const wipeId = useId();
  if (access === "guest" || access === "beta") return <p className="as-setting-off">{access === "guest" ? "Доступно после входа в аккаунт" : "Пока доступен только участникам беты"}</p>;
  const on = access !== "consent";
  const count = a.chats.length;
  return <>
    <div className="settings-line"><span>{on ? "Включён" : "Отключён"}</span>
      <Button type="button" variant="outline" size="sm" onClick={() => { if (on) { setWipe(false); setAsking(true); } else turnOn(); }}>{on ? "Отключить…" : "Включить…"}</Button></div>
    <p className="text-xs text-muted-foreground">{on ? "Сообщения, задачи, заметки, проекты и результаты фокуса отправляются OpenRouter и провайдеру модели" : "Ваши данные никуда не отправляются"}</p>
    {asking && <Ask title="Отключить Ассистента?" text="Данные сразу перестанут отправляться, поисковый индекс удалится. Задачи и заметки останутся." cancel="Отмена" danger={wipe}
      verb={wipe ? "Отключить и удалить" : "Отключить"} onDone={() => a.disable(wipe)} onClose={() => setAsking(false)}>
      {count > 0 && <div className="as-wipe"><Checkbox id={wipeId} checked={wipe} onCheckedChange={value => setWipe(value === true)} />
        <label htmlFor={wipeId}>Удалить историю чатов<small>{wipe ? `${count} ${plural(count, "чат исчезнет", "чата исчезнут", "чатов исчезнут")}, вернуть их нельзя` : `${count} ${plural(count, "чат останется", "чата останутся", "чатов останутся")} в аккаунте`}</small></label></div>}
    </Ask>}
  </>;
}
