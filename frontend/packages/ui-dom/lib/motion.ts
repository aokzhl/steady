/** How long after a press what it changes still moves, in ms: a change of another device has none. */
const ownFor = 1500
/** When the user last did what may move. */
let acted = -Infinity

/**
 * Follows whether the user works with the mouse or the keyboard, for the whole life of a window: commands
 * of the keyboard do not move, but for Escape, which puts away what is open. `data-keys` on the root tells
 * it to the styles.
 */
export function followInput() {
  const root = document.documentElement
  const pressed = () => {
    acted = performance.now()
    delete root.dataset.keys
  }
  for (const type of ['pointerdown', 'pointerup']) window.addEventListener(type, pressed, true)
  window.addEventListener(
    'keydown',
    ({ key }) => {
      if (key === 'Escape') return pressed()
      acted = -Infinity
      root.dataset.keys = ''
    },
    true,
  )
}

/** Whether the user asked the system for less motion. */
export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Whether what changes now is the work of the mouse, so that it moves. */
export const isMoving = () => !document.hidden && performance.now() - acted < ownFor

/** The time and the curve of a variable of the theme, such as `--motion-shift`. */
export function motionOf(name: string) {
  const styles = getComputedStyle(document.documentElement)
  const [, time = '0', unit, easing = 'linear'] =
    /^\s*([\d.]+)(ms|s)\s*(.*)$/s.exec(styles.getPropertyValue(name)) ?? []
  return { duration: Number(time) * (unit === 's' ? 1000 : 1), easing: easing.trim() || 'linear' }
}

type Moved = 'gridTemplateRows' | 'opacity' | 'translate'

/**
 * Puts an element where its motion begins, and the transition of its styles takes it from there. What
 * reads the styles of a new element, as Radix does, comes before `@starting-style` could know of a place
 * that is only found now.
 */
export function startFrom(element: HTMLElement, from: { [name in Moved]?: string }) {
  const { style } = element
  const names = Object.keys(from) as Moved[]
  style.transition = 'none'
  for (const name of names) style[name] = from[name] ?? ''
  // Reading a style makes the browser take the place in.
  void getComputedStyle(element).opacity
  style.transition = ''
  for (const name of names) style[name] = ''
}

/** `name` as well: a copied radio button would take the choice from the real ones of its group. */
const marks = [
  'id',
  'name',
  'role',
  'data-task-id',
  'data-focus',
  'data-task-list',
  'data-inspector',
]

/** Takes from the copy of an element what others would find it by, and the keyboard and the mouse with it. */
export function silence(copy: HTMLElement) {
  copy.inert = true
  copy.ariaHidden = 'true'
  delete copy.dataset.state
  for (const element of [copy, ...copy.querySelectorAll('*')])
    for (const name of marks) element.removeAttribute(name)
}

/** Runs the animations of an element that is only seen, and takes it away once they end. */
export function endWith(copy: HTMLElement, animations: readonly Animation[]) {
  const remove = () => copy.remove()
  void Promise.all(animations.map(({ finished }) => finished)).then(remove, remove)
}

type Exit = {
  /** Where it goes, from where it is. */
  to: { opacity?: string; scale?: string; translate?: string }
  /** The variable of the theme with the time of `to`; the opacity may have its own. */
  motion: string
  fade?: string
  /** What tells that it is only in another place now, or that a new one is there. */
  unless?: string
}

/** Menus, popovers and dialogs go faster than they come. */
export const menuExit: Exit = { to: { opacity: '0', scale: '0.96' }, motion: '--motion-leave' }
export const fadeExit: Exit = { to: { opacity: '0' }, motion: '--motion-leave' }

const none = { opacity: '1', scale: 'none', translate: 'none' }

/** Leaves a copy of `node`, which is about to go, where it stands, to go away softly. */
function leaveCopy(node: HTMLElement, { to, motion, fade = motion, unless }: Exit) {
  if (!isMoving() || isCalm()) return
  const { opacity, scale, translate } = getComputedStyle(node)
  const now = { opacity, scale, translate }
  const moved = node.getAnimations()
  // Where it stands without the motion it may be in the middle of.
  for (const animation of moved) animation.cancel()
  const { left, top, width, height } = node.getBoundingClientRect()
  if (width === 0 || height === 0) return
  const copy = node.cloneNode(true) as HTMLElement
  silence(copy)
  copy.dataset.copy = ''
  Object.assign(copy.style, {
    ...{ position: 'fixed', inset: 'auto', left: `${left}px`, top: `${top}px`, margin: '0' },
    ...{ width: `${width}px`, height: `${height}px`, maxWidth: 'none', maxHeight: 'none' },
    ...{ transform: 'none', translate: 'none', animation: 'none', transition: 'none' },
  })
  ;(node.closest('[data-window]') ?? document.body).append(copy)
  copy.scrollTop = node.scrollTop
  const animations = (Object.keys(to) as (keyof typeof none)[]).map((property) =>
    copy.animate(
      { [property]: [moved.length > 0 ? now[property] : none[property], to[property] ?? ''] },
      { ...motionOf(property === 'opacity' ? fade : motion), fill: 'forwards' },
    ),
  )
  endWith(copy, animations)
  // The changes of one commit are all made by now.
  queueMicrotask(() => {
    if (node.isConnected || (unless && document.querySelector(unless))) copy.remove()
  })
}

/**
 * The ref of an element that comes and goes. It comes by the styles, which leave one with `data-still`
 * where it is, and goes as a copy of it: the element itself is gone at once, so neither the focus nor
 * the next command waits for the motion.
 */
export function moving(exit: Exit, enter?: (node: HTMLElement) => void) {
  return (node: HTMLElement | null) => {
    if (!node) return
    if (isMoving()) enter?.(node)
    else node.dataset.still = ''
    return () => leaveCopy(node, exit)
  }
}
