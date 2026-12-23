import { sessionTime } from '@steady/task-sync/time-session'

import type {
  ActiveSession,
  PanelPlace,
  PanelSize,
  SessionAction,
  SessionTool,
  SurfaceSession,
} from '../../../../panel-ipc'
import { boundsUnder, isIn, seenAt, windowAt, type Area } from '../model/place'
import { planSurfaces, readProbe, type KnownDisplay, type SurfacePlan } from '../model/plan'

/** The session of the space that is open, whoever it is of. */
export type OpenSession = {
  /** Calls `listener` with it now, after each change and as another space opens; null while none is. */
  follow: (listener: (read: { session: ActiveSession | null } | null) => void) => void
  start: (tool: SessionTool) => Promise<void>
  change: (session: string, action: SessionAction) => Promise<void>
  adjust: (session: string, minutes: number) => Promise<void>
  save: () => Promise<void>
}

/** The one window of the panel. */
export type PanelWindow = {
  setBounds: (bounds: Area) => void
  /** Shows it with the keys, `takesKeys`, or leaves them with the app they are with. */
  show: (takesKeys: boolean) => void
  hide: () => void
  hasKeys: () => boolean
  tell: (place: PanelPlace) => void
  tellSession: (read: SurfaceSession | null) => void
}
export type MenuBarIcon = { setTime: (time: string) => void; remove: () => void }

export type SurfacesPorts = {
  session: Pick<OpenSession, 'follow'>
  panel: PanelWindow
  /** Puts the icon into the menu bar; `press` gets where it is. */
  addIcon: (press: (icon: Area) => void) => MenuBarIcon
  displays: () => readonly KnownDisplay[]
  /** Calls `changed` when a screen comes, goes or changes. */
  onDisplays: (changed: () => void) => void
  /** The whole of the screen `area` is on. */
  screenOf: (area: Area) => Area
  /** What `probeScreens` tells. */
  probe: () => Promise<string>
  /** Where the pointer is; null when only the page tells it, as in the checks. */
  pointer: (() => { x: number; y: number }) | null
  now: () => number
}

/** A press on the icon takes the keys from the open panel first, which closes it: it is not to open again. */
const samePress = 300
/** How long the pointer stays at the notch before the panel opens, and how long it is away before it closes. */
const opensAfter = 120
const closesAfter = 300
const looksEach = 200
/** Several events come for one change of the screens. */
const settlesAfter = 300
/** The screens of AppKit may be late: a probe that found nothing where the notch was is asked again. */
const tries = 4

/**
 * Where the session shows outside the window: at the notch of the built-in screen, under the icon of the menu bar, or
 * both. There is one panel and one icon at most, whatever happens to the screens, and none of it touches the session.
 */
export function createSurfaces(ports: SurfacesPorts) {
  const { panel } = ports
  let told: { session: ActiveSession | null; at: number } | null = null
  let plan: SurfacePlan = { notch: null, menuBar: true }
  let icon: MenuBarIcon | null = null
  /** What is open now: the panel under the icon, or the one at the notch. */
  let open: 'icon' | 'notch' | null = null
  let pressed: Area | null = null
  let closedAt = -Infinity
  const heights = { icon: 246, notch: 278 }
  /** Escape closed the panel under the pointer, which opens it again only once it has left. */
  let dismissed = false
  let isPointed = false
  /** The user works in the open panel by the keyboard, wherever the pointer is. */
  let typing = false
  let ticking: NodeJS.Timeout | undefined
  let hovering: NodeJS.Timeout | undefined
  let looking: NodeJS.Timeout | undefined
  let settling: NodeJS.Timeout | undefined
  let probes = 0

  const seen = () =>
    plan.notch &&
    seenAt(plan.notch.area, {
      ears: Boolean(told?.session),
      height: open === 'notch' ? heights.notch : null,
    })
  const place = (): PanelPlace => {
    const { notch } = plan
    if (open === 'icon' || !notch) return { at: 'icon', open: open === 'icon' }
    const { width, height } = notch.area
    return { at: 'notch', open: open === 'notch', notch: { width, height } }
  }

  /** Puts the window where its state wants it. */
  function show(takesKeys = false) {
    panel.tell(place())
    if (open === 'icon' && pressed) {
      panel.setBounds(boundsUnder(pressed, heights.icon, ports.screenOf(pressed)))
      return panel.show(true)
    }
    const area = seen()
    if (!area) return panel.hide()
    // The keys go back to the app the user is in only with the window that has them.
    if (open === null && panel.hasKeys()) panel.hide()
    panel.setBounds(windowAt(area, open === 'notch'))
    panel.show(takesKeys)
  }

  function openAtNotch(takesKeys: boolean) {
    if (!plan.notch) return
    const isNew = open !== 'notch'
    open = 'notch'
    if (isNew || takesKeys) show(takesKeys)
  }
  function close() {
    if (open === null) return
    open = null
    typing = false
    closedAt = ports.now()
    show()
  }

  /** The pointer came to what is seen at the notch, or left it. */
  function point(inside: boolean) {
    if (inside === isPointed) return
    isPointed = inside
    clearTimeout(hovering)
    if (!inside) dismissed = false
    if (inside && open === null && !dismissed) {
      hovering = setTimeout(() => isPointed && openAtNotch(false), opensAfter)
    } else if (!inside && open === 'notch') {
      hovering = setTimeout(() => !isPointed && !typing && close(), closesAfter)
    }
  }
  /** A window without the keys may not hear of the pointer, so the pointer itself is asked. */
  function look() {
    clearInterval(looking)
    const { pointer } = ports
    if (!pointer || !plan.notch) return
    looking = setInterval(() => {
      const area = seen()
      if (area && open !== 'icon') point(isIn(pointer(), area))
    }, looksEach)
  }

  function apply(next: SurfacePlan) {
    const isMoved = JSON.stringify(next.notch) !== JSON.stringify(plan.notch)
    plan = next
    if (plan.menuBar && !icon) {
      icon = ports.addIcon((area) => {
        if (open === 'icon') return close()
        if (ports.now() - closedAt < samePress) return
        pressed = area
        open = 'icon'
        show()
      })
      showTime()
    } else if (!plan.menuBar && icon) {
      icon.remove()
      icon = null
      if (open === 'icon') open = null
    }
    if (isMoved) {
      // The screen it was open at is gone or another one: what was typed there is not applied.
      if (open === 'notch') open = null
      isPointed = false
      clearTimeout(hovering)
      look()
    }
    show()
  }

  async function probe(left: number) {
    const own = ++probes
    let screens: ReturnType<typeof readProbe> = []
    try {
      screens = readProbe(await ports.probe())
    } catch (error) {
      console.error('Steady screens', error)
    }
    // A later change has a probe of its own.
    if (own !== probes) return
    const next = planSurfaces(ports.displays(), screens)
    const isLate =
      !next.notch &&
      ports.displays().some(({ id, internal, bounds }) => {
        const screen = screens.find((each) => each.id === id)
        return internal && (!screen || screen.width !== bounds.width)
      })
    apply(next)
    if (isLate && left > 1) settling = setTimeout(() => void probe(left - 1), settlesAfter * 2)
  }
  function changed() {
    clearTimeout(settling)
    const { notch } = plan
    const display = notch && ports.displays().find(({ id }) => id === notch.display)
    // What is gone goes at once; the rest waits for the probe.
    if (notch && !display) apply({ notch: null, menuBar: true })
    settling = setTimeout(() => void probe(tries), settlesAfter)
  }

  function showTime() {
    clearTimeout(ticking)
    if (!icon) return
    if (!told?.session) return icon.setTime('')
    const { text, changesIn } = sessionTime(told.session, ports.now() - told.at)
    icon.setTime(text)
    if (changesIn !== null) ticking = setTimeout(showTime, changesIn)
  }
  const read = (): SurfaceSession | null =>
    told && { session: told.session, passed: ports.now() - told.at }

  ports.session.follow((next) => {
    const hadEars = Boolean(told?.session)
    told = next && { session: next.session, at: ports.now() }
    showTime()
    panel.tellSession(read())
    if (plan.notch && open !== 'icon' && hadEars !== Boolean(told?.session)) show()
  })
  ports.onDisplays(changed)
  void probe(tries)

  return {
    read,
    place,
    /** Escape, or a press beside the panel. */
    dismiss() {
      dismissed = isPointed
      close()
    },
    /** The window lost the keys: the user is in another app. */
    lostKeys() {
      if (open === 'icon' || (open === 'notch' && !isPointed)) close()
    },
    point,
    /** The panel at the notch was pressed, and takes the keys, or a key was pressed in it. */
    press(byKeys: boolean) {
      if (byKeys) typing = open === 'notch'
      else openAtNotch(true)
    },
    resize({ at, open: isOpen, height }: PanelSize) {
      // A size of what the page showed a moment ago is not of this.
      const shown = place()
      if (at !== shown.at || !isOpen || heights[at] === height) return
      heights[at] = height
      if (open === at) show(panel.hasKeys())
    },
    /** After a sleep the screens may be others. */
    refresh: changed,
    stop() {
      for (const timer of [ticking, hovering, settling]) clearTimeout(timer)
      clearInterval(looking)
    },
  }
}
export type Surfaces = ReturnType<typeof createSurfaces>
