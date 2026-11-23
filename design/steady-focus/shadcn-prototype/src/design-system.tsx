import { useEffect, useId, useState, type ReactNode } from "react";
import { Activity, Coffee, LoaderCircle, Pause, Plus, Search, Timer, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import tokens from "./design-tokens-platforms.json";
import { dateLabel, emptySchedule, focusDefaults, priorities, projects, type PomodoroPlan } from "./model";
import { PomodoroSettingsDialog } from "./pomodoro-settings";
import { PriorityFlag, ProjectDot, SchedulePicker } from "./task-panels";
import "./design-system.css";

const guide = "../../../docs/design/steady-design-system.md";
const roles: Record<string, string> = {
  background: "Фон", workspace: "Рабочая область", card: "Карточки", popover: "Всплывающие панели",
  foreground: "Основной текст", "muted-foreground": "Вторичный текст", primary: "Основное действие",
  "primary-foreground": "Текст на акценте", secondary: "Вторичное действие", accent: "Наведение",
  active: "Выбранный элемент", ring: "Фокус клавиатуры", destructive: "Внимание и удаление",
  "status-pause": "Пауза", "status-rest": "Отдых",
};
const typeNames = {
  caption: "Подпись", label: "Метка поля", body: "Основной текст",
  heading: "Заголовок панели", screen: "Заголовок экрана", timer: "Таймер",
};
const patternCards = [
  ["Задачи", "Создание, черновик, детали, чекбокс выполнения и действия со строкой.", "задачи"],
  ["Проекты и метки", "Выбор контекста, вложенные задачи и независимые выполнения.", "проекты-и-метки"],
  ["Календарь и расписание", "Выбор дня, пустой день, «Ещё N», правка даты и повтора.", "календарь-и-расписание"],
  ["Фокус", "Настройка, запуск, пауза, отдых, сворачивание и остановка одной сессии.", "фокус"],
  ["Отчёт", "Сводка, хронология, фильтры и отсутствие результатов за период.", "отчёт"],
  ["Профиль и тема", "Гостевой режим, выбор темы и системные сценарии аккаунта.", "профиль-и-тема"],
] as const;

function Sample({ title, children }: { title: string; children: ReactNode }) {
  return <article className="design-example"><h3>{title}</h3>{children}</article>;
}

export function DesignSystem() {
  const fieldId = useId();
  const dialogFieldId = useId();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [checked, setChecked] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [title, setTitle] = useState("Подготовить первый экран лендинга");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [schedule, setSchedule] = useState(emptySchedule);
  const [pomodoroOpen, setPomodoroOpen] = useState(false);
  const [plan, setPlan] = useState<PomodoroPlan>({ settings: focusDefaults, autoBreak: false, autoNext: false });

  useEffect(() => {
    document.documentElement.dataset.colorTheme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const themeValues: Record<string, string> = tokens.colors[theme];

  return (
    <TooltipProvider delayDuration={250}>
      <main className="design-system">
        <header className="design-system-header">
          <div className="brand"><span className="brand-icon"><Activity /></span>Steady</div>
          <h1>Дизайн-система</h1>
          <p>Вариант A для macOS и общие правила для макетов iPhone и Android.</p>
          <div className="design-action-row">
            <Button variant="secondary" asChild><a href={guide}>Документация</a></Button>
            <Button variant="ghost" asChild>
              <a download="steady-design-tokens.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(tokens, null, 2))}`}>Скачать токены</a>
            </Button>
          </div>
        </header>
        <Tabs defaultValue="foundations" className="design-catalog">
          <TabsList aria-label="Разделы дизайн-системы" className="design-catalog-tabs">
            <TabsTrigger value="foundations">Основы</TabsTrigger>
            <TabsTrigger value="components">Компоненты</TabsTrigger>
            <TabsTrigger value="patterns">Сценарии</TabsTrigger>
            <TabsTrigger value="platforms">Платформы</TabsTrigger>
          </TabsList>

          <TabsContent value="foundations" className="design-catalog-page">
            <section aria-labelledby="palette-heading">
              <div className="design-section-heading">
                <h2 id="palette-heading">Палитра</h2>
                <Select value={theme} onValueChange={value => setTheme(value === "light" ? "light" : "dark")}>
                  <SelectTrigger aria-label="Тема каталога"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="dark">Тёмная</SelectItem><SelectItem value="light">Светлая</SelectItem></SelectContent>
                </Select>
              </div>
              <ul className="design-swatches">
                {Object.entries(roles).map(([role, label]) => (
                  <li key={role}>
                    <span className="design-swatch" style={{ background: `var(--${role})` }} />
                    <div><strong>{label}</strong><code>{themeValues[role]}</code><code>--{role}</code></div>
                  </li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="design-metrics-heading">
              <h2 id="design-metrics-heading">Типографика, размеры и движение</h2>
              <div className="design-component-grid">
                <Sample title="Типографические роли">
                  <div className="design-type-scale">
                    {Object.entries(tokens.typography).map(([role, type]) => (
                      <div key={role}>
                        <span style={{ fontSize: `var(--type-${role})`, lineHeight: `var(--leading-${role})`, fontWeight: `var(--weight-${role})` }}>
                          {role === "timer" ? "25:00" : typeNames[role as keyof typeof typeNames]}
                        </span>
                        <code>{type.size}/{type.lineHeight} · {type.weight}</code>
                      </div>
                    ))}
                  </div>
                </Sample>
                <Sample title="Отступы и поверхности">
                  <div className="design-spacing">
                    {Object.entries(tokens.spacing).map(([name, size]) => <div key={name}><i style={{ width: `var(--${name})` }} /><code>{size} px</code></div>)}
                  </div>
                  <p>Окно, карточка и всплывающая панель используют отдельные роли фона. Радиус карточки {tokens.dimensions["surface-radius"]} px, диалога {tokens.dimensions["dialog-radius"]} px.</p>
                  <p>Короткая реакция {tokens.motion["motion-quick"]} мс, раскрытие навигации {tokens.motion["motion-disclosure"]} мс, появление фокуса {tokens.motion["motion-focus-in"]} мс. Системное уменьшение движения действует на переходы.</p>
                </Sample>
              </div>
            </section>
          </TabsContent>

          <TabsContent value="components" className="design-catalog-page">
            <section aria-labelledby="components-heading">
              <h2 id="components-heading">Компоненты</h2>
              <div className="design-component-grid">
                <Sample title="Кнопки и обратная связь">
                  <div className="design-action-row">
                    <Dialog open={dialogOpen} onOpenChange={next => { setDialogOpen(next); if (next) setDraft(""); }}>
                      <DialogTrigger asChild><Button><Plus />Новая задача</Button></DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Новая задача</DialogTitle>
                          <DialogDescription>Задача появится в примере строки.</DialogDescription>
                        </DialogHeader>
                        <form className="design-example-form" onSubmit={event => {
                          event.preventDefault();
                          if (!draft.trim()) return;
                          setTitle(draft.trim()); setChecked(false); setDeleted(false); setDialogOpen(false);
                        }}>
                          <label htmlFor={dialogFieldId}>Название</label>
                          <Input id={dialogFieldId} value={draft} onChange={event => setDraft(event.target.value)} required />
                          <DialogFooter>
                            <DialogClose asChild><Button type="button" variant="ghost">Отмена</Button></DialogClose>
                            <Button type="submit" disabled={!draft.trim()}>Создать</Button>
                          </DialogFooter>
                        </form>
                      </DialogContent>
                    </Dialog>
                    <Button variant="secondary" disabled={!deleted} onClick={() => { setDeleted(false); setMessage("Задача восстановлена"); }}>Восстановить</Button>
                    <Dialog>
                      <DialogTrigger asChild><Button variant="destructive" disabled={deleted}><Trash2 />Удалить</Button></DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Удалить задачу?</DialogTitle>
                          <DialogDescription>Задачу можно будет восстановить.</DialogDescription>
                        </DialogHeader>
                        <DialogFooter>
                          <DialogClose asChild><Button variant="ghost">Отмена</Button></DialogClose>
                          <DialogClose asChild><Button variant="destructive" onClick={() => { setDeleted(true); setMessage("Задача перемещена в «Удалённые»"); }}>Удалить задачу</Button></DialogClose>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                    <Button variant="secondary" disabled>Недоступно</Button>
                    <Button aria-busy="true" disabled><LoaderCircle className="animate-spin" />Сохранение</Button>
                  </div>
                  <p>Используйте главное действие для основного шага. Загрузка временно блокирует повторную отправку.</p>
                </Sample>

                <Sample title="Поля и сообщения">
                  <label className="design-field" htmlFor={fieldId}>Название <Input id={fieldId} placeholder="Например, подготовить макет" /></label>
                  <label className="design-field">Заметка<Textarea placeholder="Уточнения к задаче…" /></label>
                  <label className="design-field">Ошибка ввода<Input aria-invalid="true" aria-describedby="design-field-error" defaultValue=" " /></label>
                  <p className="design-error" id="design-field-error">Введите название задачи.</p>
                </Sample>

                <Sample title="Строка задачи и метки">
                  {deleted ? <p>Задача в «Удалённых».</p> : <label className="design-example-task" data-done={checked}>
                    <Checkbox checked={checked} onCheckedChange={value => setChecked(value === true)} aria-label="Отметить задачу выполненной" />
                    <span>{title}</span><PriorityFlag priority="high" />
                  </label>}
                  <div className="design-action-row"><Badge variant="secondary">дизайн</Badge><Badge variant="secondary">важное</Badge></div>
                  <div className="design-action-row">
                    {projects.map(project => <span className="design-status" key={project.id}><ProjectDot project={project.id} />{project.name}</span>)}
                  </div>
                  <div className="design-action-row">
                    {priorities.map(([id, name]) => <span className="design-status" key={id}><PriorityFlag priority={id} />{name}</span>)}
                  </div>
                </Sample>

                <Sample title="Выбор, меню и состояния">
                  <Tabs defaultValue="pomodoro">
                    <TabsList aria-label="Инструмент"><TabsTrigger value="pomodoro">Помодоро</TabsTrigger><TabsTrigger value="stopwatch">Секундомер</TabsTrigger></TabsList>
                    <TabsContent value="pomodoro">Осталось <strong>25:00</strong></TabsContent>
                    <TabsContent value="stopwatch">Прошло <strong>00:00</strong></TabsContent>
                  </Tabs>
                  <label className="switch-line">Автоматический отдых<Switch /></label>
                  <div className="design-action-row">
                    <Select defaultValue="inbox">
                      <SelectTrigger aria-label="Проект"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="inbox">Входящие</SelectItem><SelectItem value="studio">Студия</SelectItem></SelectContent>
                    </Select>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost">Действия</Button></DropdownMenuTrigger>
                      <DropdownMenuContent><DropdownMenuItem onSelect={() => setMessage("Задача отмечена как выполненная")}>Выполнить</DropdownMenuItem></DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <div className="design-action-row">
                    <span className="design-status" data-status="active"><Timer />Работа</span>
                    <span className="design-status" data-status="paused"><Pause />Пауза</span>
                    <span className="design-status" data-status="rest"><Coffee />Отдых</span>
                  </div>
                </Sample>

                <Sample title="Расписание и поиск">
                  <div className="design-action-row">
                    <SchedulePicker value={schedule} onChange={setSchedule} />
                    <Tooltip>
                      <TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label="Поиск задач" onClick={() => setSearchOpen(true)}><Search /></Button></TooltipTrigger>
                      <TooltipContent>Поиск задач</TooltipContent>
                    </Tooltip>
                  </div>
                  <p>{dateLabel(schedule.date, true)}</p>
                  <CommandDialog open={searchOpen} onOpenChange={setSearchOpen} title="Поиск задач" description="Поиск по демонстрационному списку">
                    <CommandInput placeholder="Найти задачу…" />
                    <CommandList><CommandEmpty>Ничего не найдено</CommandEmpty>
                      {[title, "Проверить расписание"].map(text => <CommandItem key={text} onSelect={() => { setMessage(text); setSearchOpen(false); }}>{text}</CommandItem>)}
                    </CommandList>
                  </CommandDialog>
                </Sample>

                <Sample title="Всплывающая панель и инспектор">
                  <div className="design-action-row">
                    <Popover>
                      <PopoverTrigger asChild><Button variant="secondary">Открыть панель</Button></PopoverTrigger>
                      <PopoverContent aria-label="Фильтр отчёта"><label className="switch-line">Только выполненные<Switch /></label></PopoverContent>
                    </Popover>
                    <Sheet>
                      <SheetTrigger asChild><Button variant="ghost">Открыть инспектор</Button></SheetTrigger>
                      <SheetContent><SheetHeader><SheetTitle>Детали задачи</SheetTitle><SheetDescription>{title}</SheetDescription></SheetHeader></SheetContent>
                    </Sheet>
                  </div>
                  <p>На мобильных экранах детали задачи выезжают снизу, а меню и небольшие фильтры остаются привязаны к кнопке.</p>
                </Sample>
              </div>
              <p className="design-feedback" role="status">{message}</p>
            </section>
          </TabsContent>

          <TabsContent value="patterns" className="design-catalog-page">
            <section aria-labelledby="patterns-heading">
              <h2 id="patterns-heading">Сценарии</h2>
              <div className="design-component-grid">
                <Sample title="Параметры помодоро">
                  <p>Утверждённый мобильный вариант. Работа, отдых и автопереходы видны сразу.</p>
                  <Button className="w-fit" onClick={() => setPomodoroOpen(true)}><Timer />Настроить помодоро</Button>
                  <p role="status">{`${plan.settings.count} × ${plan.settings.work} мин`}</p>
                  {pomodoroOpen && <PomodoroSettingsDialog compact launch taskTitle={title} initialPlan={plan}
                    onClose={() => setPomodoroOpen(false)} onSave={value => { setPlan(value); setPomodoroOpen(false); }} />}
                </Sample>
                {patternCards.map(([name, description, anchor]) => (
                  <Sample title={name} key={anchor}><p>{description}</p><a href={`${guide}#${anchor}`}>Правила сценария</a></Sample>
                ))}
              </div>
            </section>
          </TabsContent>

          <TabsContent value="platforms" className="design-catalog-page">
            <section aria-labelledby="platforms-heading">
              <h2 id="platforms-heading">Платформы</h2>
              <div className="design-component-grid">
                {([
                  ["macOS", "steady.html", "Панель разделов, списки, рабочая область и инспектор. В узком окне детали открываются поверх списка."],
                  ["iPhone", "steady-ios.html", "Плавающая навигация и компактный таймер. Рабочая сессия открывается на весь экран."],
                  ["Android", "steady-android.html", "Навигация у нижнего края. Верхняя капсула раскрывает команды для текущей сессии."],
                ] as const).map(([name, href, description]) => (
                  <Sample title={name} key={name}>
                    <p>{description}</p>
                    <p>Целевая область основных действий в нативном клиенте {tokens.platforms[name].controlTarget} {tokens.platforms[name].unit}.</p>
                    <Button variant="secondary" className="w-fit" asChild><a href={href}>Открыть макет {name}</a></Button>
                  </Sample>
                ))}
              </div>
            </section>
          </TabsContent>
        </Tabs>
      </main>
    </TooltipProvider>
  );
}
