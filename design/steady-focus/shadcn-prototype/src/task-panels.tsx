import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { addDays, format } from "date-fns";
import { ru } from "date-fns/locale";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  Flag,
  Folder,
  Hash,
  ListChecks,
  Play,
  Plus,
  Repeat2,
  RotateCcw,
  Settings2,
  SkipForward,
  Undo2,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { type FocusRecord, type Tool, toolName } from "./focus-state";
import {
  dateLabel,
  dateOf,
  emptySchedule,
  isArchived,
  isWeekly,
  mvpRepeats,
  skippedAt,
  weekDayOf,
  weekLabel,
  weekOf,
  keyOf,
  occurs,
  parseDateInput,
  activeProjects,
  priorities,
  projectColor,
  projects,
  repeatLabels,
  today,
  todayKey,
  type PomodoroPlan,
  type Priority,
  type Repeat,
  type RepeatUnit,
  type Schedule,
  type Subtask,
  type Task,
  type TaskRef,
} from "./model";
import { NoteEditor, NoteStatusLabel } from "./note-editor";
import { PomodoroSettingsDialog } from "./pomodoro-settings";
import { LabelPicker } from "./catalog";
import { isPhonePreview } from "./preview-platform";

export function ProjectDot({ project }: { project: string }) {
  const color = projectColor(project);
  // A project without a colour shows a ring; «Входящие» keep the muted dot (#158).
  const uncoloured = !color && projects.some((item) => item.id === project);
  return (
    <span
      aria-hidden
      className={cn("project-dot", uncoloured && "is-uncoloured")}
      style={
        {
          "--project-color": color ?? "var(--muted-foreground)",
        } as CSSProperties
      }
    />
  );
}

// Up to two labels in a row, then «+N» (#159).
export function LabelBadges({ labels }: { labels: string[] }) {
  return (
    <>
      {labels.slice(0, 2).map((tag) => (
        <Badge key={tag} variant="secondary" className="task-tag">
          {tag}
        </Badge>
      ))}
      {labels.length > 2 && (
        <Badge variant="secondary" className="task-tag" title={labels.slice(2).join(", ")}>
          +{labels.length - 2}
        </Badge>
      )}
    </>
  );
}

export function PriorityFlag({ priority }: { priority: Priority }) {
  const item = priorities.find(([id]) => id === priority) ?? priorities[0];
  return (
    <Flag
      aria-hidden
      className="size-4"
      style={{
        color: item[2],
        fill:
          priority === "none"
            ? "none"
            : "color-mix(in srgb, currentColor 23%, transparent)",
      }}
    />
  );
}

function PriorityPicker({
  value,
  onChange,
}: {
  value: Priority;
  onChange: (value: Priority) => void;
}) {
  const label = priorities.find(([id]) => id === value)?.[1];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label={`Приоритет: ${label}`}
          title={label}
        >
          <PriorityFlag priority={value} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-46">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(item) => onChange(item as Priority)}
        >
          {priorities.map(([id, name]) => (
            <DropdownMenuRadioItem key={id} value={id}>
              <PriorityFlag priority={id} />
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The occurrence a series opens with (#165–#167): a day moves only this occurrence, the repeat and
// the time change the series from its source day; a weekly occurrence takes a day of its week.
export type ScheduleOccurrence = { source: string; week?: string; day?: string };

const weekOutside = "Недельное дело можно перенести только на день его недели (пн–вс)";

export function SchedulePicker({
  value,
  onChange,
  occurrence,
  onWeekDay,
}: {
  value: Schedule;
  onChange: (value: Schedule) => void;
  occurrence?: ScheduleOccurrence;
  onWeekDay?: (day: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const week = value.repeat === "week" ? occurrence?.week : undefined;
  const [weekDay, setWeekDay] = useState(occurrence?.day ?? "");
  const [weekError, setWeekError] = useState(false);
  const series = !!occurrence && value.repeat !== "none";
  // The day of a daily occurrence: the grid starts on it, a new one moves only this occurrence.
  const [occurrenceDay, setOccurrenceDay] = useState(occurrence?.source ?? "");
  const [month, setMonth] = useState(dateOf(value.date) ?? today);
  const [panel, setPanel] = useState<"time" | "repeat" | null>(null);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState<{ text: string; error: boolean } | null>(null);
  const exactDates = draft.repeat === "custom" && draft.customMode === "dates";
  const selected = exactDates ? undefined : week ? dateOf(weekDay) : series ? dateOf(occurrenceDay) : dateOf(draft.date);
  const canSave =
    !manual?.error &&
    !(exactDates && draft.dates.length === 0) &&
    !(
      draft.repeat === "custom" &&
      !exactDates &&
      draft.ending === "date" &&
      (!draft.until || draft.until < draft.date)
    );
  const [useDialog, setUseDialog] = useState(
    () => isPhonePreview || matchMedia("(max-width: 1079px)").matches,
  );
  useEffect(() => {
    if (isPhonePreview) return;
    const media = matchMedia("(max-width: 1079px)");
    const update = () => setUseDialog(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  function setDate(date: Date | undefined) {
    const dateKey = date ? keyOf(date) : "";
    if (week) {
      // A weekly occurrence stays in its week (#167); outside it the grid explains why.
      const inWeek = !date || weekOf(date) === week;
      setWeekError(!inWeek);
      if (inWeek) setWeekDay(dateKey);
      setManual(null);
      return;
    }
    if (series) {
      if (date) {
        setOccurrenceDay(dateKey);
        setMonth(date);
      }
      setManual(null);
      return;
    }
    setDraft((previous) =>
      dateKey ? { ...previous, date: dateKey } : emptySchedule(),
    );
    if (date) setMonth(date);
    setManual(null);
  }

  function enterDate() {
    if (!manual) return;
    const date = parseDateInput(manual.text);
    if (date) setDate(date);
    else setManual({ ...manual, error: true });
  }

  function change(patch: Partial<Schedule>) {
    setDraft((previous) => ({
      ...previous,
      date: previous.date || todayKey,
      ...patch,
    }));
  }

  function toggleOpen(next: boolean) {
    if (next) {
      setDraft(value);
      setMonth(dateOf(value.date) ?? today);
      setPanel(null);
      setCopied(false);
      setManual(null);
      setWeekDay(occurrence?.day ?? "");
      setWeekError(false);
      setOccurrenceDay(occurrence?.source ?? "");
      if (occurrence?.source && value.repeat !== "none" && value.repeat !== "week") setMonth(dateOf(occurrence.source) ?? today);
    }
    setOpen(next);
  }

  const trigger = (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      className="min-w-0 gap-2 text-xs"
      aria-label={`Расписание: ${week ? weekLabel(week) : dateLabel(occurrence && series ? occurrence.source : value.date, true)}`}
    >
      <CalendarDays />{" "}
      <span className="truncate">
        {week ? (occurrence?.day ? dateLabel(occurrence.day, true) : weekLabel(week)) : dateLabel(occurrence && series ? occurrence.source : value.date, true)}
        {value.time ? ` · ${value.time}` : ""}
      </span>
      {value.repeat !== "none" && (
        <Repeat2 className="size-3.5 text-muted-foreground" />
      )}
    </Button>
  );
  const content = (
    <>
      <div className="schedule-scroll">
        <div className="schedule-grid">
          <div className="schedule-main">
            <div className="schedule-heading">
              <h3 className="text-sm font-semibold">Расписание</h3>
              {/* Q8 (#136): a series occurrence has no «Убрать дату»; a weekly one with a day can drop the day. */}
              {week ? (
                weekDay && (
                  <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" onClick={() => { setWeekDay(""); setWeekError(false); }}>
                    Убрать день
                  </Button>
                )
              ) : !series && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Убрать дату"
                  disabled={!draft.date}
                  onClick={() => setDate(undefined)}
                >
                  <X />
                </Button>
              )}
            </div>
            <div className="schedule-shortcuts">
              {[
                [0, "Сегодня"],
                [1, "Завтра"],
                [7, "Через неделю"],
              ].map(([offset, label]) => {
                const date = addDays(today, Number(offset));
                return (
                  <Button
                    key={offset}
                    type="button"
                    variant={draft.date === keyOf(date) ? "secondary" : "ghost"}
                    size="xs"
                    onClick={() => setDate(date)}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
            <div className="schedule-manual">
              <Input
                aria-label="Дата вручную"
                aria-invalid={manual?.error || undefined}
                placeholder="ДД.ММ.ГГГГ"
                value={manual?.text ?? (selected ? format(selected, "dd.MM.yyyy") : "")}
                onChange={(event) => setManual({ text: event.target.value, error: false })}
                onBlur={enterDate}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    enterDate();
                  }
                }}
              />
              {manual?.error && <p role="alert">Не удалось разобрать дату. Пример: 24.12.2026</p>}
            </div>
            <Calendar
              mode="single"
              locale={ru}
              weekStartsOn={1}
              today={today}
              selected={selected}
              month={month}
              onMonthChange={setMonth}
              onSelect={
                exactDates
                  ? undefined
                  : (date) => {
                      if (date) setDate(date);
                    }
              }
              onDayClick={
                exactDates
                  ? (date) => {
                      const day = keyOf(date);
                      change({
                        dates: draft.dates.includes(day)
                          ? draft.dates.filter((item) => item !== day)
                          : [...draft.dates, day].sort(),
                      });
                    }
                  : undefined
              }
              className="schedule-calendar w-full px-2.5 py-1.5 [--cell-size:28px]"
              classNames={{
                root: "w-full",
                month: "flex w-full flex-col gap-1",
                week: "mt-0.5 flex w-full",
                day: "schedule-day group/day relative w-full p-0 text-center select-none",
              }}
              modifiers={{
                recurrence: (date) =>
                  draft.repeat !== "none" && occurs(draft, date),
                offWeek: (date) => !!week && weekOf(date) !== week,
                inWeek: (date) => !!week && weekOf(date) === week,
              }}
              modifiersClassNames={{ recurrence: "recurrence-day", offWeek: "off-week-day", inWeek: "in-week-day" }}
            />
            {series && (
              <div className="schedule-note" aria-live="polite">
                {week ? (
                  weekError ? <p className="is-error">{weekOutside}</p> :
                    <p>{weekDay ? "День выбран внутри недели." : "День не выбран: дело видно в «Сегодня» всю неделю."} Доступны дни {weekRange(week)}.</p>
                ) : (
                  <>
                    <p className={cn(occurrenceDay !== occurrence.source && "is-active")}>
                      {occurrenceDay !== occurrence.source ? "Перенесёт только это выполнение" : "Новый день перенесёт только это выполнение"}
                    </p>
                    <p className={cn((draft.repeat !== value.repeat || draft.time !== value.time) && "is-active")}>
                      {draft.repeat === "none" && value.repeat !== "none"
                        ? `Серия закончится перед ${dateLabel(occurrence.source)}, это выполнение станет разовым`
                        : `Повтор и время изменятся с ${dateLabel(occurrence.source)}`}
                    </p>
                  </>
                )}
              </div>
            )}
            <div className="schedule-controls">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                aria-expanded={panel === "time"}
                onClick={() => setPanel(panel === "time" ? null : "time")}
              >
                <Clock3 /> Время{" "}
                <span className="ml-auto text-xs text-muted-foreground">
                  {draft.time || "Не задано"}
                </span>
                <ChevronDown className="size-3.5 text-muted-foreground" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                aria-expanded={panel === "repeat"}
                onClick={() => setPanel(panel === "repeat" ? null : "repeat")}
              >
                <Repeat2 /> Повтор{" "}
                <span className="ml-auto truncate text-xs text-muted-foreground">
                  {repeatLabels[draft.repeat]}
                </span>
                <ChevronDown className="size-3.5 text-muted-foreground" />
              </Button>
            </div>
          </div>
          {panel && (
            <section
              className="schedule-options"
              aria-label={
                panel === "time" ? "Настройка времени" : "Настройка повтора"
              }
            >
              <h4>{panel === "time" ? "Время" : "Повторение"}</h4>
              {panel === "time" && (
                <div className="schedule-option-fields">
                  <div className="flex items-center gap-2">
                    <Input
                      type="time"
                      aria-label="Плановое время"
                      value={draft.time}
                      className="min-w-0 flex-1"
                      onChange={(event) => change({ time: event.target.value })}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={!draft.time}
                      onClick={() =>
                        setDraft((previous) => ({ ...previous, time: "" }))
                      }
                    >
                      Убрать время
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["09:00", "13:00", "18:00"].map((time) => (
                      <Button
                        type="button"
                        key={time}
                        variant={time === draft.time ? "default" : "secondary"}
                        size="xs"
                        onClick={() => change({ time })}
                      >
                        {time}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {panel === "repeat" && (
                <div className="schedule-option-fields">
                  <div className="schedule-repeat-selects">
                    <Select
                      value={draft.repeat}
                      onValueChange={(repeat) =>
                        change({ repeat: repeat as Repeat, ...(repeat === "days" && !draft.weekdays.length ? { weekdays: draft.repeat === "weekdays" ? [1, 2, 3, 4, 5] : [(dateOf(draft.date) ?? today).getDay()] } : {}) })
                      }
                    >
                      <SelectTrigger
                        aria-label="Правило повторения"
                        className="w-full"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent position="popper">
                        {[...new Set([...mvpRepeats, draft.repeat])].map((key) => (
                          <SelectItem key={key} value={key}>
                            {repeatLabels[key]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {draft.repeat === "custom" && (
                      <Select
                        value={draft.customMode}
                        onValueChange={(mode) =>
                          change({ customMode: mode as Schedule["customMode"] })
                        }
                      >
                        <SelectTrigger
                          aria-label="Тип своего повтора"
                          className="w-full"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="interval">По интервалу</SelectItem>
                          <SelectItem value="dates">Конкретные даты</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  {draft.repeat === "days" && (
                    <WeekdayToggles value={draft.weekdays} onChange={(weekdays) => change({ weekdays })} />
                  )}
                  {draft.repeat === "week" && (
                    <p className="text-xs text-muted-foreground">Одно дело на неделю пн–вс. День можно выбрать позже внутри недели.</p>
                  )}
                  {draft.repeat === "custom" && (
                    <>
                      {exactDates ? (
                        <p
                          className="text-xs text-muted-foreground"
                          aria-live="polite"
                        >
                          {draft.dates.length
                            ? `Выбрано дат: ${draft.dates.length}`
                            : "Выберите дни в календаре"}
                        </p>
                      ) : (
                        <>
                          <div className="grid grid-cols-[68px_1fr] gap-2">
                            <Input
                              type="number"
                              min="1"
                              max="99"
                              aria-label="Интервал повтора"
                              value={draft.step}
                              onChange={(event) =>
                                change({
                                  step: bounded(event.target.value, 99),
                                })
                              }
                            />
                            <Select
                              value={draft.unit}
                              onValueChange={(unit) =>
                                change({ unit: unit as RepeatUnit })
                              }
                            >
                              <SelectTrigger
                                aria-label="Единица интервала"
                                className="w-full"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {[
                                  ["days", "Дней"],
                                  ["weeks", "Недель"],
                                  ["months", "Месяцев"],
                                  ["years", "Лет"],
                                ].map(([id, label]) => (
                                  <SelectItem key={id} value={id}>
                                    {label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          {draft.unit === "weeks" && (
                            <div className="flex justify-between gap-1">
                              {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                                <Button
                                  type="button"
                                  key={day}
                                  variant={
                                    draft.weekdays.includes(day)
                                      ? "default"
                                      : "secondary"
                                  }
                                  size="icon-xs"
                                  aria-pressed={draft.weekdays.includes(day)}
                                  onClick={() =>
                                    change({
                                      weekdays: draft.weekdays.includes(day)
                                        ? draft.weekdays.filter(
                                            (item) => item !== day,
                                          )
                                        : [...draft.weekdays, day],
                                    })
                                  }
                                >
                                  {
                                    ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][
                                      day
                                    ]
                                  }
                                </Button>
                              ))}
                            </div>
                          )}
                          {draft.unit === "months" && (
                            <Select
                              value={draft.monthMode}
                              onValueChange={(monthMode) =>
                                change({
                                  monthMode: monthMode as Schedule["monthMode"],
                                })
                              }
                            >
                              <SelectTrigger
                                aria-label="День месяца"
                                className="w-full"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="day">
                                  То же число месяца
                                </SelectItem>
                                <SelectItem value="last">
                                  Последний день месяца
                                </SelectItem>
                                <SelectItem value="weekday">
                                  Тот же порядковый день недели
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                          <Select
                            value={draft.ending}
                            onValueChange={(ending) =>
                              change({ ending: ending as Schedule["ending"] })
                            }
                          >
                            <SelectTrigger
                              aria-label="Окончание повтора"
                              className="w-full"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="never">
                                Без окончания
                              </SelectItem>
                              <SelectItem value="date">До даты</SelectItem>
                              <SelectItem value="count">
                                После числа повторов
                              </SelectItem>
                            </SelectContent>
                          </Select>
                          {draft.ending === "date" && (
                            <Input
                              type="date"
                              aria-label="Последняя дата повторения"
                              min={draft.date}
                              value={draft.until}
                              onChange={(event) =>
                                change({ until: event.target.value })
                              }
                            />
                          )}
                          {draft.ending === "count" && (
                            <Input
                              type="number"
                              aria-label="Количество повторов"
                              min="1"
                              max="999"
                              value={draft.limit}
                              onChange={(event) =>
                                change({
                                  limit: bounded(event.target.value, 999),
                                })
                              }
                            />
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
      <div className="schedule-footer">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={copied ? "Дата скопирована" : "Скопировать дату"}
          disabled={!draft.date}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(draft.date);
              setCopied(true);
            } catch {
              setPanel(null);
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto"
          onClick={() => setOpen(false)}
        >
          Отмена
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!canSave}
          onClick={() => {
            if (week && weekDay !== (occurrence?.day ?? "")) onWeekDay?.(weekDay);
            onChange(exactDates ? { ...draft, date: draft.dates[0] } : draft);
            setOpen(false);
          }}
        >
          Готово
        </Button>
      </div>
    </>
  );

  return useDialog ? (
    <Dialog open={open} onOpenChange={toggleOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        data-options={panel || undefined}
        className="schedule-popover schedule-dialog gap-0 p-0"
      >
        <DialogTitle className="sr-only">Расписание</DialogTitle>
        {content}
      </DialogContent>
    </Dialog>
  ) : (
    <Popover open={open} onOpenChange={toggleOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        aria-label="Расписание"
        side="left"
        sideOffset={8}
        collisionPadding={12}
        sticky="always"
        data-options={panel || undefined}
        className="schedule-popover gap-0 p-0"
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}

function weekRange(week: string) {
  const monday = dateOf(week) ?? today;
  return `${format(monday, "d", { locale: ru })}–${format(addDays(monday, 6), "d MMM", { locale: ru })}`;
}

// «По дням недели» (#164): at least one day stays on.
function WeekdayToggles({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }) {
  return (
    <div className="flex justify-between gap-1" role="group" aria-label="Дни недели">
      {[1, 2, 3, 4, 5, 6, 0].map((day) => {
        const on = value.includes(day);
        return (
          <Button
            type="button"
            key={day}
            variant={on ? "default" : "secondary"}
            size="icon-xs"
            aria-pressed={on}
            onClick={() => {
              if (on && value.length === 1) return;
              onChange(on ? value.filter((item) => item !== day) : [...value, day]);
            }}
          >
            {["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][day]}
          </Button>
        );
      })}
    </div>
  );
}

function bounded(value: string, max: number) {
  return Math.max(1, Math.min(max, Math.floor(Number(value)) || 1));
}

function ProjectPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      value={value || "inbox"}
      onValueChange={(item) => onChange(item === "inbox" ? "" : item)}
    >
      <SelectTrigger aria-label="Проект" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="inbox">
          <Folder /> Входящие
        </SelectItem>
        {activeProjects().map((project) => (
          <SelectItem key={project.id} value={project.id}>
            <ProjectDot project={project.id} />
            {project.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function planSummary({ settings }: PomodoroPlan) {
  return settings.count === 1 ? `1 интервал · ${settings.work} мин` : `${settings.count} × ${settings.work} мин · отдых ${settings.short} / ${settings.long} мин`;
}

// «Инструменты» (#177): a task follows the general settings or keeps its own; a subtask follows its
// parent or keeps its own. Own settings show the plan and «Изменить…».
function ToolsSection({ plan, inherited, parent = false, title, update }: {
  plan?: PomodoroPlan; inherited: PomodoroPlan; parent?: boolean; title: string; update: (plan: PomodoroPlan | undefined) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="detail-section tools-section">
      <h3>Инструменты</h3>
      <div className="tools-row">
        <span><Timer /> Помодоро</span>
        <div className="filter-segment" role="radiogroup" aria-label="Параметры помодоро">
          <Button type="button" variant={plan ? "ghost" : "secondary"} size="xs" role="radio" aria-checked={!plan} onClick={() => update(undefined)}>
            {parent ? "Как у родителя" : "Общие"}
          </Button>
          <Button type="button" variant={plan ? "secondary" : "ghost"} size="xs" role="radio" aria-checked={!!plan} onClick={() => plan || update(inherited)}>
            Свои
          </Button>
        </div>
      </div>
      <div className="tools-plan">
        <span>{plan ? planSummary(plan) : `${parent ? "Как у родителя" : "Как в общих"}: ${planSummary(inherited)}`}</span>
        {plan && <Button type="button" variant="ghost" size="xs" onClick={() => setEditing(true)}>Изменить…</Button>}
      </div>
      {editing && plan && (
        <PomodoroSettingsDialog initialPlan={plan} taskTitle={title} onClose={() => setEditing(false)}
          onSave={(next) => { update(next); setEditing(false); }} />
      )}
    </div>
  );
}

// While a session runs, every ▶ menu explains whose it is and leads there (#171).
export const FocusBusy = createContext<{ title: string; goTo: () => void } | null>(null);

export function ToolMenu({
  label,
  start,
  configure,
  iconOnly = false,
  skip,
  compact = false,
}: {
  label: string;
  start: (tool: Tool) => void;
  configure: () => void;
  iconOnly?: boolean;
  skip?: () => void;
  compact?: boolean;
}) {
  const busy = useContext(FocusBusy);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant={iconOnly ? "ghost" : "secondary"}
          size={iconOnly || compact ? "icon-sm" : "sm"}
          aria-label={`Инструменты времени: ${label}`}
          title="Запустить фокус"
          className={iconOnly ? "row-tools" : undefined}
        >
          <Play className="size-3.5 fill-current" />
          {!iconOnly && (
            <>
              <span className={cn(compact && "sr-only")}>Фокус</span>
              {!compact && <ChevronDown className="size-3.5 text-muted-foreground" />}
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn(busy && "max-w-64")}>
        {busy && (
          <>
            <p className="busy-note">Уже идёт сессия: <strong>{busy.title}</strong></p>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem disabled={!!busy} onSelect={() => start("pomodoro")}>
          <Timer /> Помодоро
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!!busy} onSelect={configure}>
          <Settings2 /> Настроить помодоро…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!!busy} onSelect={() => start("stopwatch")}>
          <Clock3 /> Секундомер
        </DropdownMenuItem>
        {busy && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={busy.goTo}>
              <ArrowRight /> К текущей задаче
            </DropdownMenuItem>
          </>
        )}
        {skip && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={skip}>
              <SkipForward /> Пропустить неделю
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Subtasks({
  items,
  update,
  openChild,
}: {
  items: Task["subtasks"];
  update: (items: Task["subtasks"]) => void;
  openChild?: (id: string) => void;
}) {
  const [child, setChild] = useState("");
  function add() {
    if (!child.trim()) return;
    update([
      ...items,
      { id: crypto.randomUUID(), title: child.trim(), done: false },
    ]);
    setChild("");
  }
  return (
    <div className="detail-section">
      <h3>
        Подзадачи{" "}
        {items.length > 0 && (
          <span>
            {items.filter((item) => item.done).length}/{items.length}
          </span>
        )}
      </h3>
      {items.map((item) => (
        <label
          key={item.id}
          className={cn(
            "flex cursor-pointer items-center gap-2.5 py-1.5 text-sm",
            item.done && "text-muted-foreground line-through",
          )}
        >
          <Checkbox
            checked={item.done}
            onCheckedChange={(checked) =>
              update(
                items.map((current) =>
                  current.id === item.id
                    ? { ...current, done: checked === true }
                    : current,
                ),
              )
            }
          />
          {item.title}
          {openChild && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="ml-auto text-muted-foreground"
              aria-label={`Открыть подзадачу ${item.title}`}
              onClick={(event) => {
                event.preventDefault();
                openChild(item.id);
              }}
            >
              <ChevronRight />
            </Button>
          )}
        </label>
      ))}
      <div className="mt-1 flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Добавить подзадачу"
          onClick={add}
        >
          <Plus />
        </Button>
        <Input
          aria-label="Новая подзадача"
          placeholder="Добавить подзадачу"
          value={child}
          onChange={(event) => setChild(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          className="h-8 border-transparent px-1 text-sm shadow-none"
        />
      </div>
    </div>
  );
}

export function TaskDetails({
  task,
  occurrence,
  done,
  update,
  toggleDone,
  start,
  configure,
  records,
  createLabel,
  openChild,
  toggleSkip,
  onWeekDay,
  generalPlan,
}: {
  generalPlan: PomodoroPlan;
  task: Task;
  occurrence: TaskRef;
  done: boolean;
  toggleSkip?: () => void;
  onWeekDay?: (day: string) => void;
  update: (patch: Partial<Task>) => void;
  toggleDone: () => void;
  start: (tool: Tool) => void;
  configure: () => void;
  records: FocusRecord[];
  createLabel: (name: string) => string;
  openChild?: (id: string) => void;
}) {
  const project = projects.find((item) => item.id === task.project);
  const [title, setTitle] = useState(task.title);
  return (
    <section className="task-details" aria-label="Детали задачи">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <ProjectDot project={task.project} />
        {project?.name ?? "Входящие"}
        {task.schedule.repeat !== "none" && occurrence.date && (
          <span className="text-xs">
            · {isWeekly(task) ? (weekDayOf(task, occurrence.date) ? dateLabel(weekDayOf(task, occurrence.date), true) : `${weekLabel(occurrence.date)} · день не выбран`) : dateLabel(occurrence.date, true)}
          </span>
        )}
      </div>
      <Textarea
        aria-label="Название задачи"
        value={title}
        disabled={task.deleted || isArchived(task.project)}
        onChange={(event) => {
          setTitle(event.target.value);
          if (event.target.value.trim()) update({ title: event.target.value });
        }}
        onBlur={() => {
          if (!title.trim()) setTitle(task.title);
        }}
        className="detail-title"
        rows={2}
      />
      {isArchived(task.project) && !task.deleted ? (
        // Q6 (#136): a task of an archived project opens for viewing only.
        <>
          <div className="inherited" aria-label="Только просмотр">
            <div>
              <span><CalendarDays /> Расписание</span>
              <strong>
                {dateLabel(task.schedule.date, true)}
                {task.schedule.time ? ` · ${task.schedule.time}` : ""}
              </strong>
            </div>
            <div>
              <span><Folder /> Проект</span>
              <strong><ProjectDot project={task.project} />{project?.name} · в архиве</strong>
            </div>
            <p>Восстановите проект, чтобы изменить задачу.</p>
          </div>
          {task.note && <NoteEditor readOnly value={task.note} label="Заметка" />}
          {task.tags.length > 0 && (
            <div className="detail-section">
              <h3>Метки</h3>
              <div className="flex flex-wrap gap-1.5">
                {task.tags.map((tag) => <span className="label-chip pr-2" key={tag}><Hash />{tag}</span>)}
              </div>
            </div>
          )}
        </>
      ) : task.deleted ? (
        <>
          {task.note && <NoteEditor readOnly value={task.note} label="Заметка" />}
          <div className="detail-actions">
            <Button size="sm" onClick={() => update({ deleted: false })}>
              <RotateCcw /> Восстановить
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <SchedulePicker
              value={task.schedule}
              onChange={(schedule) => update({ schedule })}
              occurrence={{ source: occurrence.date, week: isWeekly(task) ? occurrence.date : undefined, day: weekDayOf(task, occurrence.date) }}
              onWeekDay={onWeekDay}
            />
            <PriorityPicker
              value={task.priority}
              onChange={(priority) => update({ priority })}
            />
          </div>
          <div className="detail-project">
            <span>
              <Folder /> Проект
            </span>
            <ProjectPicker
              value={task.project}
              onChange={(project) => update({ project })}
            />
          </div>
          <Subtasks
            items={task.subtasks}
            update={(subtasks) => update({ subtasks })}
            openChild={isPhonePreview ? undefined : openChild}
          />
          <div className="detail-section">
            <NoteEditor
              value={task.note}
              onChange={(note) => update({ note })}
              label="Заметка"
              heading={(status) => (
                <h3>
                  Заметка {status && <NoteStatusLabel status={status} />}
                </h3>
              )}
            />
          </div>
          <LabelPicker value={task.tags} update={(tags) => update({ tags })} create={createLabel} />
          <ToolsSection plan={task.pomodoro} inherited={generalPlan} title={task.title} update={(pomodoro) => update({ pomodoro })} />
          {records.length > 0 && (
            <div className="detail-section">
              <h3>История фокуса</h3>
              {records.slice(0, 4).map((record) => (
                <div
                  className="flex items-center justify-between gap-2 py-1 text-xs text-muted-foreground"
                  key={record.id}
                >
                  <span>{toolName(record.tool)}{record.delivery === "pending" && <span className="delivery-note"> · Ожидает отправки</span>}</span>
                  <span>{Math.round(record.seconds / 60)} мин</span>
                </div>
              ))}
            </div>
          )}
          <div className="detail-actions">
            {/* The weekly row has «Пропустить» too, so «Фокус» keeps its icon only to fit the inspector. */}
            <ToolMenu label={task.title} start={start} configure={configure} compact={isWeekly(task)} />
            {skippedAt(task, occurrence.date) ? (
              // #167: a skipped week reads apart from a checked one, «Вернуть» lifts the skip.
              <>
                <span className="skip-status"><SkipForward /> Пропущено</span>
                <Button variant="ghost" size="sm" onClick={toggleSkip}>
                  <Undo2 /> Вернуть
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" size="sm" className={cn(isWeekly(task) && "has-[>svg]:px-2")} onClick={toggleDone}>
                  <Check /> {done ? "Вернуть" : "Выполнить"}
                </Button>
                {isWeekly(task) && !done && (
                  <Button variant="ghost" size="sm" className="has-[>svg]:px-2" onClick={toggleSkip}>
                    <SkipForward /> Пропустить
                  </Button>
                )}
              </>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto text-muted-foreground hover:text-destructive"
              aria-label="Удалить задачу"
              onClick={() => update({ deleted: true })}
            >
              <Trash2 />
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

// The details of a subtask (#161): the path «Родитель › Подзадача», the project and the schedule of
// the parent read-only, its own labels and note, no priority (Q5 (#136) (в)).
export function ChildDetails({
  task,
  child,
  update,
  openParent,
  createLabel,
  start,
  configure,
  generalPlan,
}: {
  generalPlan: PomodoroPlan;
  task: Task;
  child: Subtask;
  update: (patch: Partial<Subtask> | null) => void;
  openParent: () => void;
  createLabel: (name: string) => string;
  start: (tool: Tool) => void;
  configure: () => void;
}) {
  const project = projects.find((item) => item.id === task.project);
  const [title, setTitle] = useState(child.title);
  return (
    <section className="task-details" aria-label="Детали подзадачи">
      <nav className="child-path" aria-label="Путь подзадачи">
        <ProjectDot project={task.project} />
        <button type="button" onClick={openParent}>{task.title}</button>
        <ChevronRight />
        <span aria-current="page">{child.title}</span>
      </nav>
      <Textarea
        aria-label="Название подзадачи"
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
          if (event.target.value.trim()) update({ title: event.target.value });
        }}
        className="detail-title"
        rows={2}
      />
      <div className="inherited" aria-label="Как у родителя">
        <div>
          <span><CalendarDays /> Расписание</span>
          <strong>
            {dateLabel(task.schedule.date, true)}
            {task.schedule.time ? ` · ${task.schedule.time}` : ""}
          </strong>
        </div>
        <div>
          <span><Folder /> Проект</span>
          <strong><ProjectDot project={task.project} />{project?.name ?? "Входящие"}</strong>
        </div>
        <p>Проект и расписание задаёт родитель.</p>
      </div>
      <LabelPicker value={child.tags ?? []} update={(tags) => update({ tags })} create={createLabel} />
      <ToolsSection plan={child.pomodoro} inherited={task.pomodoro ?? generalPlan} parent title={child.title} update={(pomodoro) => update({ pomodoro })} />
      <div className="detail-section">
        <NoteEditor
          key={child.id}
          value={child.note ?? ""}
          onChange={(note) => update({ note })}
          label="Заметка подзадачи"
          heading={(status) => (
            <h3>
              Заметка {status && <NoteStatusLabel status={status} />}
            </h3>
          )}
        />
      </div>
      <div className="detail-actions">
        <ToolMenu label={child.title} start={start} configure={configure} />
        <Button variant="ghost" size="sm" onClick={() => update({ done: !child.done })}>
          <Check /> {child.done ? "Вернуть" : "Выполнить"}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto text-muted-foreground hover:text-destructive"
          aria-label="Удалить подзадачу"
          onClick={() => update(null)}
        >
          <Trash2 />
        </Button>
      </div>
    </section>
  );
}

export function TaskMeta({
  task,
  date = task.schedule.date,
}: {
  task: Task;
  date?: string;
}) {
  return (
    <div className="task-meta">
      {date && isWeekly(task) ? (
        <span className="task-date">
          <CalendarDays />
          {weekDayOf(task, date) ? dateLabel(weekDayOf(task, date), true) : `${weekLabel(date)} · день не выбран`}
          {task.schedule.time && `, ${task.schedule.time}`}
        </span>
      ) : date && (
        <span className="task-date" data-overdue={date < todayKey && task.schedule.repeat === "none" && !task.done || undefined}>
          <CalendarDays />
          {dateLabel(date, true)}
          {task.schedule.time && `, ${task.schedule.time}`}
        </span>
      )}
      {skippedAt(task, date) && <Badge variant="outline" className="task-tag skip-badge">Пропущено</Badge>}
      {task.schedule.repeat !== "none" && (
        <span title={repeatLabels[task.schedule.repeat]}>
          <Repeat2 />
        </span>
      )}
      {task.subtasks.length > 0 && (
        <span>
          <ListChecks />
          {task.subtasks.filter((item) => item.done).length}/
          {task.subtasks.length}
        </span>
      )}
      <LabelBadges labels={task.tags} />
    </div>
  );
}

// «Удалить черновик» asks first; «Оставить» keeps every value of the form (#152).
function DiscardDraft({ disabled, discard }: { disabled: boolean; discard: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="-ml-1.5 px-1.5 text-[11px] text-muted-foreground hover:text-destructive" disabled={disabled}>
          Удалить черновик
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="max-w-sm gap-3 p-5">
        <DialogTitle className="text-base">Удалить черновик?</DialogTitle>
        <DialogDescription>Название, расписание, приоритет и заметка новой задачи будут удалены.</DialogDescription>
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Оставить</Button>
          <Button type="button" variant="destructive" size="sm" onClick={() => { discard(); setOpen(false); }}>Удалить</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function TaskForm({
  draft,
  update,
  cancel,
  save,
  discard,
  createLabel,
  generalPlan,
}: {
  generalPlan: PomodoroPlan;
  draft: Task;
  update: (patch: Partial<Task>) => void;
  cancel: () => void;
  save: () => void;
  discard: () => void;
  createLabel: (name: string) => string;
}) {
  const titleId = useId();
  const touched = !!(draft.title.trim() || draft.note || draft.priority !== "none" || draft.subtasks.length || draft.schedule.time);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), []);
  return (
    <form
      className="task-details task-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.title.trim()) save();
      }}
    >
      <label className="setting-label" htmlFor={titleId}>
        Название
        <Input
          ref={titleRef}
          id={titleId}
          placeholder="Что нужно сделать?"
          value={draft.title}
          onChange={(event) => update({ title: event.target.value })}
          required
        />
      </label>
      <div className="flex items-center gap-2">
        <SchedulePicker
          value={draft.schedule}
          onChange={(schedule) => update({ schedule })}
        />
        <PriorityPicker
          value={draft.priority}
          onChange={(priority) => update({ priority })}
        />
      </div>
      <div className="detail-project">
        <span>
          <Folder /> Проект
        </span>
        <ProjectPicker
          value={draft.project}
          onChange={(project) => update({ project })}
        />
      </div>
      <Subtasks
        items={draft.subtasks}
        update={(subtasks) => update({ subtasks })}
      />
      <div className="detail-section">
        <NoteEditor
          value={draft.note}
          onChange={(note) => update({ note })}
          label="Заметка новой задачи"
          heading={(status) => (
            <h3>
              Заметка {status && <NoteStatusLabel status={status} />}
            </h3>
          )}
        />
      </div>
      <LabelPicker value={draft.tags} update={(tags) => update({ tags })} create={createLabel} />
      <ToolsSection plan={draft.pomodoro} inherited={generalPlan} title={draft.title || "Новая задача"} update={(pomodoro) => update({ pomodoro })} />
      <div className="detail-actions">
        <DiscardDraft disabled={!touched} discard={discard} />
        <Button type="button" variant="ghost" size="sm" className="ml-auto px-2" onClick={cancel}>
          Закрыть
        </Button>
        <Button type="submit" size="sm" className="px-2.5" disabled={!draft.title.trim()}>
          Создать задачу
        </Button>
      </div>
    </form>
  );
}

export function monthLabel(date: Date) {
  return format(date, "LLLL yyyy", { locale: ru });
}
