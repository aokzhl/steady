// Runs in the page before React: counts the components React draws, by the rule of React DevTools.
// `__takeRenders()` gives the counts since the last call.
;(() => {
  const componentTags = [0, 11, 14, 15]
  const performedWork = 1
  let counts = {}
  let commits = 0

  const nameOf = ({ type }) => {
    const inner = type?.type ?? type?.render ?? type
    return type?.displayName || inner?.displayName || inner?.name || '?'
  }
  const isComponent = (fiber) => componentTags.includes(fiber.tag)
  function add(fiber) {
    const name = nameOf(fiber)
    counts[name] = (counts[name] ?? 0) + 1
  }
  function mountOne(fiber) {
    if (isComponent(fiber)) add(fiber)
    for (let child = fiber.child; child; child = child.sibling) mountOne(child)
  }
  function update(next, previous) {
    if (isComponent(next) && next.flags & performedWork) add(next)
    if (next.child === previous.child) return
    const before = new Set()
    for (let child = previous.child; child; child = child.sibling) before.add(child)
    for (let child = next.child; child; child = child.sibling) {
      // The very same fiber was left as it is.
      if (before.has(child)) continue
      if (child.alternate && before.has(child.alternate)) update(child, child.alternate)
      else mountOne(child)
    }
  }

  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, { current }) {
      commits += 1
      if (current.alternate) update(current, current.alternate)
      else mountOne(current)
    },
  }
  window.__takeRenders = () => {
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
    const taken = { total, commits, counts }
    counts = {}
    commits = 0
    return taken
  }
})()
