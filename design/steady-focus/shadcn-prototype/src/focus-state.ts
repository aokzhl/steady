import { useEffect, useRef, useState } from "react";
import { focusDefaults, todayKey, type PomodoroPlan, type TaskRef } from "./model";
import { readPreviewStorage, useStoredState, writePreviewStorage } from "./storage";

export type Tool = "pomodoro" | "stopwatch";
export type FocusRecord = {
  id: string;
  tool: Tool;
  owner: TaskRef | null;
  title: string;
  day: string;
  start: number;
  end: number;
  seconds: number;
  pomodoros: number;
  // Rest and pauses apart from the active time (#186), and whether Focus has the result yet (#185).
  rest?: number;
  paused?: number;
  delivery?: "pending" | "rejected";
};
type Session = {
  id: string;
  tool: Tool;
  owner: TaskRef | null;
  title: string;
  plan: PomodoroPlan;
  start: number;
  since: number | null;
  phase: "work" | "break";
  ready: boolean;
  interval: number;
  left: number;
  worked: number;
  complete: number;
  longBreak: boolean;
  resumeWork: number | null;
};

export const toolName = (tool: Tool) => tool === "pomodoro" ? "Помодоро" : "Секундомер";
export function clockText(seconds: number) {
  const display = Math.max(0, Math.floor(seconds));
  return [Math.floor(display / 60), display % 60].map(value => String(value).padStart(2, "0")).join(":");
}

function sampleRecord(id: string, task: string, title: string, hour: number, minutes: number, tool: Tool = "pomodoro", day = 20,
  extra: Partial<FocusRecord> & { child?: string } = {}): FocusRecord {
  const { child, ...rest } = extra;
  const start = new Date(2026, 10, day, hour).getTime();
  const date = `2026-11-${day}`;
  const pause = (rest.rest ?? 0) + (rest.paused ?? 0);
  return { id, owner: { id: task, date: task === "landing" || task === "interviews" ? todayKey : date, ...(child ? { child } : {}) }, title, tool, day: date, start,
    end: start + (minutes * 60 + pause) * 1000, seconds: minutes * 60, pomodoros: tool === "pomodoro" ? Math.floor(minutes / 25) : 0, ...rest };
}

// Today's sessions and earlier ones of the week, so that the project line of #188 and the report have
// a week to show.
const initialRecords = [
  sampleRecord("demo-session-2", "interviews", "Собрать выводы из интервью", 11, 15, "stopwatch", 20, { delivery: "pending" }),
  sampleRecord("demo-session-1", "landing", "Подготовить первый экран лендинга", 9, 25),
  sampleRecord("demo-session-4", "hand-off", "Отправить прототип команде", 14, 50, "stopwatch", 18, { paused: 240 }),
  sampleRecord("demo-session-3", "landing", "Собрать черновик", 10, 50, "pomodoro", 17, { child: "draft", rest: 300, paused: 120, delivery: "pending" }),
];

function settle(session: Session, now: number): Session {
  if (session.since === null) return session;
  const elapsed = Math.max(0, now - session.since);
  const used = session.tool === "pomodoro" ? Math.min(session.left, elapsed) : elapsed;
  return {
    ...session,
    since: now,
    left: Math.max(0, session.left - used),
    worked: session.worked + (session.phase === "work" ? used : 0),
  };
}

function displaySeconds(session: Session, time: number) {
  const current = settle(session, time);
  return current.tool === "pomodoro" ? Math.ceil(current.left / 1000) : Math.floor(current.worked / 1000);
}

// `focus-save-fails` in the preview storage makes the next write fail, so that the save error of #175
// can be shown; «Повторить» clears it.
function checkpoint(session: Session | null, time: number) {
  if (readPreviewStorage("focus-save-fails", false)) return false;
  writePreviewStorage("active-focus", session ? { ...settle(session, time), since: null } : null);
  return true;
}

export function useFocus() {
  const [plan, setPlan] = useStoredState<PomodoroPlan>("focus-plan", { settings: focusDefaults, autoBreak: false, autoNext: false });
  const [cycles, setCycles] = useStoredState("focus-cycle", 0);
  const [records, setRecords] = useStoredState("focus-records", initialRecords);
  const [session, setSession] = useState(() => readPreviewStorage<Session | null>("active-focus", null));
  const [saveError, setSaveError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const ref = useRef(session);
  const lastSecond = useRef(-1);
  useEffect(() => {
    const save = () => checkpoint(ref.current, Date.now());
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, []);

  function commit(next: Session | null) {
    const time = Date.now();
    ref.current = next;
    setSession(next);
    setNow(time);
    lastSecond.current = next ? displaySeconds(next, time) : -1;
    checkpoint(next, time);
  }

  function finish(current: Session, time = Date.now()) {
    const final = settle(current, time);
    if (final.longBreak && final.phase === "break") setCycles(0);
    if (final.worked > 0 || final.complete > 0) {
      const record: FocusRecord = {
        id: final.id, tool: final.tool, owner: final.owner, title: final.title, day: todayKey, start: final.start, end: time,
        seconds: Math.floor(final.worked / 1000), pomodoros: final.complete,
      };
      setRecords(items => items.some(item => item.id === record.id) ? items : [record, ...items]);
    }
    commit(null);
  }

  function rest(current: Session, long: boolean, time: number, resumeWork: number | null = null) {
    const { settings, autoBreak } = current.plan;
    const running = resumeWork !== null || autoBreak;
    commit({ ...current, phase: "break", since: running ? time : null, ready: !running, longBreak: long,
      left: (long ? settings.long : settings.short) * 60000, resumeWork });
  }

  function nextWork(current: Session, time: number, manual = false) {
    if (current.longBreak) setCycles(0);
    if (current.interval >= current.plan.settings.count && current.resumeWork === null) {
      finish(current, time);
      return;
    }
    const running = manual || current.plan.autoNext;
    commit({ ...current, phase: "work", since: running ? time : null, ready: !running, longBreak: false,
      interval: current.interval + (current.resumeWork === null ? 1 : 0),
      left: current.resumeWork ?? current.plan.settings.work * 60000, resumeWork: null });
  }

  useEffect(() => {
    if (!session || session.since === null) return;
    const tick = window.setInterval(() => {
      const current = ref.current;
      if (!current || current.since === null) return;
      const time = Date.now();
      const nextSecond = displaySeconds(current, time);
      if (nextSecond !== lastSecond.current) {
        lastSecond.current = nextSecond;
        setNow(time);
        if (!checkpoint(current, time)) {
          // #175: a failed write freezes the session on pause at that moment, marked unsaved.
          const frozen = { ...settle(current, time), since: null };
          ref.current = frozen;
          setSession(frozen);
          setSaveError(true);
          return;
        }
      }
      if (current.tool === "stopwatch" || time - current.since < current.left) return;
      const boundary = current.since + current.left;
      const next = settle(current, boundary);
      if (next.phase === "break") { nextWork(next, boundary); return; }
      const total = cycles + 1;
      setCycles(total);
      const counted = { ...next, complete: next.complete + 1 };
      const { count, after } = counted.plan.settings;
      const long = total >= after;
      if (counted.interval >= count && (count === 1 || !long)) finish(counted, boundary);
      else rest(counted, long, boundary);
    }, 200);
    return () => window.clearInterval(tick);
  }, [session, cycles]);

  function start(tool: Tool, owner: TaskRef | null = null, title = "Без задачи", sessionPlan = plan) {
    if (ref.current) return false;
    const time = Date.now();
    commit({ id: crypto.randomUUID(), tool, owner, title, plan: sessionPlan, start: time, since: time, phase: "work",
      ready: false, interval: 1, left: tool === "pomodoro" ? sessionPlan.settings.work * 60000 : 0,
      worked: 0, complete: 0, longBreak: false, resumeWork: null });
    return true;
  }

  function toggle() {
    const current = ref.current;
    if (!current) return;
    const time = Date.now();
    if (current.since !== null) commit({ ...settle(current, time), since: null });
    else commit({ ...current, since: time, ready: false });
  }

  function stop() {
    if (ref.current) finish(ref.current);
  }

  function adjust(minutes: number) {
    const current = ref.current;
    if (!current || current.tool !== "pomodoro" || current.phase !== "work") return;
    const time = Date.now();
    const next = settle(current, time);
    const left = Math.max(0, next.left + minutes * 60000);
    if (left === 0) finish(next, time);
    else commit({ ...next, left });
  }

  function changePhase() {
    const current = ref.current;
    if (!current || current.tool !== "pomodoro" || current.plan.settings.count === 1) return;
    const time = Date.now();
    const next = settle(current, time);
    if (current.phase === "break") nextWork(next, time, true);
    else if (next.left > 0) rest(next, false, time, next.left);
  }

  function retrySave() {
    writePreviewStorage("focus-save-fails", false);
    setSaveError(!checkpoint(ref.current, Date.now()));
  }

  return {
    plan, setPlan, session, cycles, records, start, toggle, stop, adjust, changePhase, saveError, retrySave,
    resetCycle: () => setCycles(0),
    // The results and the session of a deleted account go with it (#390).
    forget: () => { commit(null); setRecords([]); setCycles(0); },
    seconds: session ? displaySeconds(session, now) : 0,
  };
}

export type Focus = ReturnType<typeof useFocus>;
