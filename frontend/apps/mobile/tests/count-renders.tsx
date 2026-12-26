import { Component, Profiler, type ProfilerOnRenderCallback, type ReactNode } from 'react'

/** What of a fiber of React says whether its component was drawn. */
type Fiber = {
  tag: number
  type: Named | null
  flags: number
  return: Fiber | null
  child: Fiber | null
  sibling: Fiber | null
  alternate: Fiber | null
}
type Named = { displayName?: string; name?: string; type?: Named; render?: Named }

/** Functions, with `forwardRef` and `memo` around them, and not the views they draw. */
const componentTags = [0, 11, 14, 15]
const performedWork = 1

let counts: Record<string, number> = {}
/** How long React drew them, in ms. */
let spent = 0

function nameOf({ type }: Fiber) {
  const inner = type?.type ?? type?.render ?? type
  return type?.displayName || inner?.displayName || inner?.name || '?'
}
function add(fiber: Fiber) {
  if (componentTags.includes(fiber.tag)) counts[nameOf(fiber)] = (counts[nameOf(fiber)] ?? 0) + 1
}
function* childrenOf(fiber: Fiber) {
  for (let { child } = fiber; child; child = child.sibling) yield child
}
function mounted(fiber: Fiber) {
  add(fiber)
  for (const child of childrenOf(fiber)) mounted(child)
}
/** By the rule of React DevTools. */
function updated(next: Fiber, previous: Fiber) {
  if (next.flags & performedWork) add(next)
  if (next.child === previous.child) return
  const before = new Set(childrenOf(previous))
  for (const child of childrenOf(next)) {
    // The very same fiber was left as it is.
    if (before.has(child)) continue
    if (child.alternate && before.has(child.alternate)) updated(child, child.alternate)
    else mounted(child)
  }
}

/** Counts every component React draws under it. */
export class CountRenders extends Component<{ children: ReactNode }> {
  private readonly count: ProfilerOnRenderCallback = (_id, _phase, duration) => {
    spent += duration
    let fiber = (this as unknown as { _reactInternals: Fiber })._reactInternals
    while (fiber.return) fiber = fiber.return
    const { current } = (fiber as unknown as { stateNode: { current: Fiber } }).stateNode
    if (current.alternate) updated(current, current.alternate)
    else mounted(current)
  }
  render() {
    return (
      <Profiler id="counted" onRender={this.count}>
        {this.props.children}
      </Profiler>
    )
  }
}

/** The components drawn since the last call, by their names, and how long it took. */
export function takeRenders() {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  const taken = { counts, total, ms: spent }
  counts = {}
  spent = 0
  return taken
}
