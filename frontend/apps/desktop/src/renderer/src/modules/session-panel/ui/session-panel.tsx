import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  CircleAlert,
  Clock3,
  Coffee,
  Pause,
  Settings2,
  Timer,
} from 'lucide-react'
import { AdjustmentForm, SessionActions, SessionTime, type ShownSession } from '@/modules/focus'
import { panelApi, type PanelPlace } from '@/shared/panel-api'
import { Button } from '@/shared/ui/button'

import { useOpenSession, type OpenSession } from '../model/open-session'
import { earStatus, panelView } from '../model/panel'

const stageIcons = { work: Timer, break: Coffee, stopwatch: Clock3, pause: Pause }

/** Where the panel is; null until main tells. */
function usePlace() {
  const [place, setPlace] = useState<PanelPlace | null>(null)
  useEffect(() => panelApi.watchPlace(setPlace), [])
  return place
}

/**
 * The session outside the window of Steady: the panel under the icon of the menu bar, or at the notch, where it is
 * closed to two ears beside it until the pointer comes. The same session with the same commands in both. Escape
 * closes it.
 */
export function SessionPanel() {
  const session = useOpenSession()
  const place = usePlace()
  const { open, shown } = session
  const panel = useRef<HTMLElement>(null)
  const [at, isOpen] = [place?.at ?? 'icon', place?.open ?? false]
  const atNotch = at === 'notch'
  useLayoutEffect(() => {
    const element = panel.current!
    // The window is as high as the panel, whatever is in it.
    const observer = new ResizeObserver(
      () => void panelApi.resize({ at, open: isOpen, height: element.offsetHeight }),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [at, isOpen])
  useEffect(() => {
    // It takes the keys as it opens: Tab goes to the first action.
    const focused = () => {
      if (document.activeElement === document.body) panel.current?.focus()
    }
    // Wherever the focus is: a press beside the buttons leaves it nowhere.
    const typed = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) void panelApi.close()
    }
    // The room for the shadow around the panel is not the panel.
    const pressed = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) void panelApi.close()
    }
    window.addEventListener('focus', focused)
    window.addEventListener('keydown', typed)
    window.addEventListener('pointerdown', pressed)
    return () => {
      window.removeEventListener('focus', focused)
      window.removeEventListener('keydown', typed)
      window.removeEventListener('pointerdown', pressed)
    }
  }, [])
  const takeFocus = () => panel.current?.focus()
  return (
    <main
      ref={panel}
      tabIndex={-1}
      role="region"
      aria-label="Сессия фокуса"
      className={atNotch ? 'session-panel dark' : 'session-panel'}
      data-at={at}
      style={
        place?.at === 'notch'
          ? {
              ['--notch-width' as string]: place.notch.width + 'px',
              ['--notch-height' as string]: place.notch.height + 'px',
            }
          : undefined
      }
      onPointerEnter={() => atNotch && void panelApi.point(true)}
      onPointerLeave={() => atNotch && void panelApi.point(false)}
      onPointerDown={() => atNotch && void panelApi.press(false)}
      onKeyDown={() => atNotch && void panelApi.press(true)}
    >
      {atNotch && <Notch shown={shown} />}
      {(!atNotch || isOpen) && (
        <div className="session-panel-body">
          {shown ? (
            // Another session has nothing of this one, and neither has the panel opened anew.
            <Session
              key={shown.session.id + String(isOpen)}
              session={session}
              shown={shown}
              onStopped={takeFocus}
            />
          ) : (
            <Tools session={session} known={open !== null} offered={open === true} />
          )}
          <div className="session-panel-line" />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => void panelApi.openSteady()}
          >
            <Activity /> Открыть Steady <ArrowUpRight className="ml-auto" />
          </Button>
        </div>
      )}
    </main>
  )
}

/** The black around the notch: only it without a session, else with an ear on each side. */
function Notch({ shown }: { shown: ShownSession | null }) {
  if (!shown) return <div className="session-panel-notch" />
  const { icon, text } = earStatus(shown.session)
  const Icon = stageIcons[icon]
  return (
    <div className="session-panel-notch" data-ears data-paused={icon === 'pause' || undefined}>
      <span>
        <Icon aria-hidden /> {text}
      </span>
      <SessionTime shown={shown} />
    </div>
  )
}

type SessionProps = { session: OpenSession; shown: ShownSession; onStopped: () => void }

function Session({ session, shown, onStopped }: SessionProps) {
  const { parent, title, stage, actions, adjusts, unsaved } = panelView(shown.session)
  const [adjusting, setAdjusting] = useState(false)
  const adjust = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const StageIcon = stageIcons[stage.icon]
  // What was open goes with a pause or the end of the interval, and does not come back by itself.
  if (adjusting && !adjusts) setAdjusting(false)
  const isOpen = adjusting && adjusts
  function closeForm() {
    setAdjusting(false)
    adjust.current?.focus()
  }
  useEffect(() => {
    if (!isOpen) return
    // The first Escape is of the form, the next one of the panel.
    const pressed = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setAdjusting(false)
      adjust.current?.focus()
    }
    window.addEventListener('keydown', pressed, true)
    return () => window.removeEventListener('keydown', pressed, true)
  }, [isOpen])
  function openForm(takesFocus: boolean) {
    setAdjusting(true)
    if (takesFocus) setTimeout(() => field.current?.select())
  }
  return (
    <>
      <div className="session-panel-owner">
        {parent !== null && (
          <small>
            <span className="truncate">{parent}</span>
            <ChevronRight aria-hidden />
          </small>
        )}
        <strong title={title}>{title}</strong>
      </div>
      <p className="session-panel-stage">
        <StageIcon aria-hidden /> {stage.text}
      </p>
      {/* With the keyboard the button beside the actions does the same. */}
      <div
        className="session-panel-time"
        data-adjusts={adjusts || undefined}
        onMouseEnter={() => adjusts && openForm(false)}
        onClick={() => adjusts && openForm(true)}
      >
        <SessionTime shown={shown} />
      </div>
      {isOpen && (
        <AdjustmentForm
          key={shown.session.pomodoro?.interval}
          focus={session}
          shown={shown}
          field={field}
          onApply={closeForm}
        />
      )}
      {unsaved && (
        <div role="alert" className="session-panel-error">
          <CircleAlert aria-hidden />
          <span>Не удалось сохранить сессию. Повторите попытку.</span>
        </div>
      )}
      <div className="session-panel-actions">
        {unsaved && (
          <Button type="button" size="sm" onClick={() => void session.save()}>
            Повторить сохранение
          </Button>
        )}
        <SessionActions focus={session} shown={shown} only={actions} onStopped={onStopped} />
        {adjusts && (
          <Button
            ref={adjust}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="ml-auto text-muted-foreground"
            aria-label="Изменить оставшееся время"
            aria-expanded={isOpen}
            onClick={() => (isOpen ? closeForm() : openForm(true))}
          >
            <Settings2 />
          </Button>
        )}
      </div>
    </>
  )
}

type ToolsProps = {
  session: OpenSession
  /** Whether it is known that there is no session. */
  known: boolean
  /** Whether a space is open to start a tool in. */
  offered: boolean
}

function Tools({ session, known, offered }: ToolsProps) {
  const [problem, setProblem] = useState<string | null>(null)
  async function start(tool: 'pomodoro' | 'stopwatch', event: MouseEvent) {
    // A double click is one press.
    if (event.detail <= 1) setProblem(await session.start(tool))
  }
  return (
    <>
      <p className="session-panel-stage">
        {!known ? '\u00a0' : offered ? 'Сессии нет' : 'Чтобы начать, откройте Steady'}
      </p>
      {offered && (
        <div className="session-panel-actions session-panel-tools">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={(event) => void start('pomodoro', event)}
          >
            <Timer /> Помодоро
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={(event) => void start('stopwatch', event)}
          >
            <Clock3 /> Секундомер
          </Button>
        </div>
      )}
      {problem && (
        <div role="alert" className="session-panel-error">
          <CircleAlert aria-hidden />
          <span>{problem}</span>
        </div>
      )}
    </>
  )
}
