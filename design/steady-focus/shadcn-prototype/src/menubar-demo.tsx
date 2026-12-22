import type { ReactNode } from "react";
import { Activity, ArrowUpRight, BatteryFull, ChevronRight, CircleAlert, Clock3, Coffee, Minus, Pause, Plus, Settings2, Square, Timer, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import "./menubar-demo.css";

// The session outside the window (#179–#181), as a separate demo that references/capture.mjs opens
// with `?demo=<state>`: the panel under the Steady icon of the menu bar when the screen has no notch,
// and the ears and the panel at the notch otherwise (Q16 (#136)). The session is a fixed sample: a
// pomodoro of a subtask in its second interval.

export type MenuBarState = "menubar" | "notch-collapsed" | "notch-expanded" | "notch-adjust" | "notch-idle";
export const menuBarStates: MenuBarState[] = ["menubar", "notch-collapsed", "notch-expanded", "notch-adjust", "notch-idle"];

const sample = { parent: "Подготовить первый экран лендинга", owner: "Собрать черновик", stage: "Интервал 2 из 4", time: "18:42" };

function Owner() {
  return (
    <div className="mb-owner">
      <small><span className="truncate">{sample.parent}</span><ChevronRight /></small>
      <strong>{sample.owner}</strong>
    </div>
  );
}

function Stage({ icon = <Timer />, children = sample.stage }: { icon?: ReactNode; children?: ReactNode }) {
  return <p className="mb-stage">{icon}{children}</p>;
}

// The same action names and icons as the session shelf of the window (#142).
function Actions({ adjust = true }: { adjust?: boolean }) {
  return (
    <div className="mb-actions">
      <Button size="sm"><Pause /> Пауза</Button>
      <Button size="sm" variant="ghost"><Coffee /> Отдых</Button>
      <Button size="sm" variant="ghost"><Square /> Стоп</Button>
      {adjust && <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label="Изменить оставшееся время"><Settings2 /></Button>}
    </div>
  );
}

function OpenSteady() {
  return <Button variant="ghost" size="sm" className="mb-open"><Activity /> Открыть Steady <ArrowUpRight className="ml-auto" /></Button>;
}

// The increment of #180 under the time: the last value is offered again, here +5.
function Adjust() {
  return (
    <div className="mb-adjust" role="group" aria-label="Изменить остаток">
      <div className="mb-adjust-row">
        <Button variant="secondary" size="icon-sm" aria-label="Убавить минуту"><Minus /></Button>
        <output aria-label="Приращение, минуты">+5</output>
        <Button variant="secondary" size="icon-sm" aria-label="Прибавить минуту"><Plus /></Button>
      </div>
      <div className="mb-adjust-row">
        <span>Новый остаток: 23:42</span>
        <Button size="sm">Применить</Button>
      </div>
    </div>
  );
}

function SessionBody({ adjust = false, adjustButton = true }: { adjust?: boolean; adjustButton?: boolean }) {
  return (
    <>
      <Owner />
      <Stage />
      <div className="mb-time tabular-nums">{sample.time}</div>
      {adjust && <Adjust />}
      <Actions adjust={adjustButton && !adjust} />
      <div className="mb-separator" />
      <OpenSteady />
    </>
  );
}

function IdleBody() {
  return (
    <>
      <p className="mb-stage">Сессии нет</p>
      <div className="mb-tools">
        <Button variant="secondary" size="sm"><Timer /> Помодоро</Button>
        <Button variant="secondary" size="sm"><Clock3 /> Секундомер</Button>
      </div>
      <div className="mb-separator" />
      <OpenSteady />
    </>
  );
}

function ErrorBody() {
  return (
    <>
      <Owner />
      <Stage icon={<Pause />}>Пауза · {sample.stage}</Stage>
      <div className="mb-time tabular-nums">{sample.time}</div>
      <div className="mb-error" role="alert"><CircleAlert /><span>Не удалось сохранить сессию. Повторите попытку.</span></div>
      <div className="mb-actions">
        <Button size="sm">Повторить сохранение</Button>
        <Button size="sm" variant="ghost"><Square /> Стоп</Button>
      </div>
      <div className="mb-separator" />
      <OpenSteady />
    </>
  );
}

function MenuBar({ notch = false, children, icon }: { notch?: boolean; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-bar">
      {notch && <div className="mb-notch" aria-hidden />}
      {children}
      <div className="mb-status">
        {icon}
        <Wifi /><BatteryFull /><span>Пт 20 нояб. 12:00</span>
      </div>
    </div>
  );
}

function Screen({ label, children, className }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <figure className={cn("mb-screen", className)}>
      {children}
      {label && <figcaption>{label}</figcaption>}
    </figure>
  );
}

// Black ears on both sides of the notch at its height: the icon and a short status on the left,
// the time on the right; a pause shows its icon, not only a colour (#181).
function Ears({ icon, status, time, paused = false }: { icon: ReactNode; status: string; time: string; paused?: boolean }) {
  return (
    <div className={cn("mb-ears", paused && "is-paused")}>
      <span className="mb-ear-left">{icon}{status}</span>
      <span className="mb-ear-right tabular-nums">{time}</span>
    </div>
  );
}

export function MenuBarDemo({ state }: { state: MenuBarState }) {
  if (state === "menubar") return (
    <div className="mb-scene">
      <Screen className="is-wide">
        <MenuBar icon={<span className="mb-icon is-open"><Activity /><span className="tabular-nums">{sample.time}</span></span>} />
        <div className="mb-panel mb-under-icon" role="dialog" aria-label="Сессия Steady"><SessionBody adjustButton={false} /></div>
      </Screen>
      <div className="mb-variants">
        <div><h2>Без сессии</h2><div className="mb-panel" role="dialog" aria-label="Steady без сессии"><IdleBody /></div></div>
        <div><h2>Ошибка сохранения</h2><div className="mb-panel" role="dialog" aria-label="Ошибка сохранения"><ErrorBody /></div></div>
      </div>
    </div>
  );
  if (state === "notch-collapsed") return (
    <div className="mb-scene is-stacked">
      {[
        ["Работа", <Timer key="work" />, "Работа", false],
        ["Пауза", <Pause key="pause" />, "Пауза", true],
        ["Отдых", <Coffee key="rest" />, "Отдых", false],
        ["Секундомер", <Clock3 key="stopwatch" />, "Секундомер", false],
      ].map(([label, icon, status, paused]) => (
        <Screen key={label as string} label={label as string} className="is-strip">
          <MenuBar notch><Ears icon={icon} status={status as string} time={label === "Отдых" ? "04:12" : label === "Секундомер" ? "12:07" : sample.time} paused={paused as boolean} /></MenuBar>
        </Screen>
      ))}
    </div>
  );
  return (
    <div className="mb-scene">
      <Screen className="is-wide">
        <MenuBar notch>{state !== "notch-idle" && <Ears icon={<Timer />} status="Работа" time={sample.time} />}</MenuBar>
        <div className="mb-notch-panel" role="dialog" aria-label="Сессия Steady">
          {state === "notch-idle" ? <IdleBody /> : <SessionBody adjust={state === "notch-adjust"} />}
        </div>
      </Screen>
    </div>
  );
}
