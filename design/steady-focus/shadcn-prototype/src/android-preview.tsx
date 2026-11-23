import { useId, useState } from "react";
import { ArrowUpRight, ChevronDown, Coffee, Pause, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FocusActions } from "./focus-panels";
import { clockText, toolName, type Focus } from "./focus-state";

export function AndroidFocusChip({ focus, openFocus }: { focus: Focus; openFocus?: () => void }) {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const session = focus.session;
  const paused = session?.since === null;
  const resting = session?.phase === "break";
  const Icon = paused ? Pause : resting ? Coffee : Timer;
  const time = clockText(focus.seconds);
  const status = session?.ready ? "Ожидание" : paused ? "На паузе" : resting ? "Отдых" : "Идёт фокус";

  return (
    <div className="android-focus-area">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="android-focus-chip"
            data-status={!session ? "idle" : paused ? "paused" : resting ? "rest" : "active"}
            aria-label={session ? `Панель фокуса: ${status}, ${time}` : "Панель фокуса"}>
            <Icon aria-hidden="true" />
            <span>{session ? time : "Фокус"}</span>
            <ChevronDown aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="center" sideOffset={8} collisionPadding={12}
          className="android-focus-popover" aria-labelledby={labelId}>
          <div className="android-focus-details">
            <div>
              <h2 id={labelId}>{session ? toolName(session.tool) : "Фокус"}</h2>
              <p>{session ? session.title : "Нет активной сессии"}</p>
            </div>
            {session && <div className="android-focus-readout"><strong>{time}</strong><span>{status}</span></div>}
          </div>
          {session && <FocusActions focus={focus} />}
          {openFocus && (
            <Button variant="ghost" className="android-open-focus" onClick={() => { setOpen(false); openFocus(); }}>
              Открыть фокус <ArrowUpRight />
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
