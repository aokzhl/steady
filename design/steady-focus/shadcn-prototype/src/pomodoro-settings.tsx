import { useId, useState, type FormEvent } from "react";
import { Minus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { FocusSettings, PomodoroPlan } from "./model";
import { isPhonePreview } from "./preview-platform";
import { CycleReset } from "./focus-panels";
import "./focus-setup.css";

const limits = { count: 99, work: 180, short: 60, long: 120, after: 12 } satisfies Record<keyof FocusSettings, number>;

export function PomodoroSettingsDialog({ initialPlan, taskTitle, launch = false, compact = isPhonePreview, cycle, onClose, onSave }: {
  initialPlan: PomodoroPlan;
  taskTitle?: string;
  launch?: boolean;
  compact?: boolean;
  // The general settings show the cycle towards the long break with its reset (#173).
  cycle?: { cycles: number; reset: () => void };
  onClose: () => void;
  onSave: (plan: PomodoroPlan, remember: boolean) => void;
}) {
  const [draft, setDraft] = useState(initialPlan);
  const [remember, setRemember] = useState(false);
  const formId = useId();
  const multiInterval = draft.settings.count > 1;
  const { work, count } = draft.settings;
  const validTotal = Number.isInteger(work) && work > 0 && work <= limits.work && Number.isInteger(count) && count <= limits.count;
  const rememberControl = launch && (
    <label className="flex min-w-0 cursor-pointer items-start gap-2 text-sm">
      <Checkbox checked={remember} onCheckedChange={value => setRemember(value === true)} />
      Запомнить параметры для этой задачи
    </label>
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave(draft, remember);
  };

  function change(field: keyof FocusSettings, value: number) {
    setDraft(previous => ({ ...previous, settings: { ...previous.settings, [field]: value } }));
  }

  function field(id: keyof FocusSettings, label: string, unit?: string) {
    const value = draft.settings[id];
    const max = limits[id];
    const inputId = `${formId}-${id}`;
    const input = <Input id={inputId} type="number" inputMode="numeric" required min="1" max={max}
      value={value || ""} onChange={event => change(id, Number(event.target.value))} />;

    if (!compact) return <label className="setting-label" htmlFor={inputId}>{label}{input}</label>;

    return (
      <div className="pomodoro-field">
        <label htmlFor={inputId}>{label}{unit && <small>{unit}</small>}</label>
        <div className="pomodoro-stepper">
          <Button type="button" variant="ghost" size="icon" disabled={value <= 1}
            aria-label={`Уменьшить: ${label}`} onClick={() => change(id, Math.min(max, value - 1))}><Minus /></Button>
          {input}
          <Button type="button" variant="ghost" size="icon" disabled={value >= max}
            aria-label={`Увеличить: ${label}`} onClick={() => change(id, Math.min(max, Math.max(1, value + 1)))}><Plus /></Button>
        </div>
      </div>
    );
  }

  const automation = (
    <>
      <label className="switch-line">Автоматически начинать отдых
        <Switch checked={draft.autoBreak} onCheckedChange={autoBreak => setDraft(current => ({ ...current, autoBreak }))} />
      </label>
      <label className="switch-line">{compact ? "Автоматически начинать следующий интервал" : "Автоматически начинать следующий фокус"}
        <Switch checked={draft.autoNext} onCheckedChange={autoNext => setDraft(current => ({ ...current, autoNext }))} />
      </label>
    </>
  );

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      {compact ? (
        <DialogContent className="phone-focus-setup" showCloseButton={false} onOpenAutoFocus={event => {
          event.preventDefault();
          if (event.target instanceof HTMLElement) event.target.focus();
        }}>
          <DialogHeader>
            <DialogTitle>Параметры помодоро</DialogTitle>
            <DialogDescription className={taskTitle ? "pomodoro-task-title" : "sr-only"}>{taskTitle ?? "Длительность работы, отдых и переключение интервалов"}</DialogDescription>
            <Button variant="ghost" size="icon" className="phone-focus-close" onClick={onClose} aria-label="Закрыть настройки помодоро"><X /></Button>
          </DialogHeader>
          <form className="phone-focus-form" onSubmit={submit}>
            <div className="pomodoro-sections">
              <fieldset className="pomodoro-group">
                <legend>Работа</legend>
                <div className="pomodoro-rows">
                  {field("work", "Рабочий интервал", "мин")}
                  {field("count", "Число интервалов")}
                </div>
              </fieldset>
              {multiInterval && <>
                <fieldset className="pomodoro-group">
                  <legend>Отдых</legend>
                  <div className="pomodoro-rows">
                    {field("short", "Короткий отдых", "мин")}
                    {field("long", "Длинный отдых", "мин")}
                    {field("after", "Длинный отдых после", "полных интервалов")}
                  </div>
                  {cycle && (
                    <div className="cycle-line">
                      <span>Сейчас в цикле {cycle.cycles} из {draft.settings.after || "—"} полных интервалов</span>
                      <CycleReset cycles={cycle.cycles} after={draft.settings.after} reset={cycle.reset} />
                    </div>
                  )}
                </fieldset>
                <fieldset className="pomodoro-group">
                  <legend>Переходы</legend>
                  <div className="pomodoro-rows">{automation}</div>
                </fieldset>
              </>}
            </div>
            <div className="pomodoro-footer">
              {rememberControl}
              <div className="pomodoro-submit-row">
                {multiInterval && <div>Работа по плану<output>{validTotal ? `${work * count} мин` : "—"}</output></div>}
                <Button type="submit">{launch ? "Начать" : "Сохранить"}</Button>
              </div>
            </div>
          </form>
        </DialogContent>
      ) : (
        <DialogContent className="max-h-[calc(100dvh-24px)] overflow-auto">
          <DialogHeader>
            <DialogTitle>Параметры помодоро</DialogTitle>
            <DialogDescription className={taskTitle ? "break-words" : "sr-only"}>{taskTitle ?? "Количество интервалов, длительность работы и отдыха"}</DialogDescription>
          </DialogHeader>
          <form id={formId} className="space-y-4" onSubmit={submit}>
            <div className="grid grid-cols-2 gap-3">
              {field("count", "Интервалов")}
              {field("work", "Работа, мин")}
            </div>
            {multiInterval && <>
              <div className="grid grid-cols-2 gap-3">
                {field("short", "Короткий отдых, мин")}
                {field("long", "Длинный отдых, мин")}
              </div>
              {field("after", "Длинный отдых после N интервалов")}
              {cycle && (
                <div className="cycle-line">
                  <span>Сейчас в цикле {cycle.cycles} из {draft.settings.after || "—"} полных интервалов</span>
                  <CycleReset cycles={cycle.cycles} after={draft.settings.after} reset={cycle.reset} />
                </div>
              )}
              {automation}
            </>}
            {rememberControl}
          </form>
          <DialogFooter><Button variant="ghost" onClick={onClose}>Отмена</Button><Button type="submit" form={formId}>{launch ? "Начать помодоро" : "Сохранить"}</Button></DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
