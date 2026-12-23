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
import { panelApi } from '@/shared/panel-api'
import { Button } from '@/shared/ui/button'

import { useOpenSession, type OpenSession } from '../model/open-session'
import { panelView } from '../model/panel'

const stageIcons = { work: Timer, break: Coffee, stopwatch: Clock3, pause: Pause }

/**
 * The session outside the window of Steady, under its icon in the menu bar: the same one with the same commands.
 * Escape closes it.
 */
export function SessionPanel() {
  const session = useOpenSession()
  const { open, shown } = session
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const element = panel.current!
    // The window is as high as the panel, whatever is in it.
    const observer = new ResizeObserver(() => void panelApi.resize(element.offsetHeight))
    observer.observe(element)
    // It takes the keys as it opens: Tab goes to the first action.
    const focused = () => {
      if (document.activeElement === document.body) element.focus()
    }
    window.addEventListener('focus', focused)
    // Wherever the focus is: a press beside the buttons leaves it nowhere.
    const pressed = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) void panelApi.close()
    }
    window.addEventListener('keydown', pressed)
    return () => {
      observer.disconnect()
      window.removeEventListener('keydown', pressed)
      window.removeEventListener('focus', focused)
    }
  }, [])
  const takeFocus = () => panel.current?.focus()
  return (
    <main
      ref={panel}
      tabIndex={-1}
      role="region"
      aria-label="Сессия фокуса"
      className="session-panel"
    >
      {shown ? (
        // Another session has nothing of this one.
        <Session key={shown.session.id} session={session} shown={shown} onStopped={takeFocus} />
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
    </main>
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
