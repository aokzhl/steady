// Finds the React components that read a MobX store or model as they render without being an `observer`:
// such a component is drawn once and then shows what was. Run it for the clients with `node
// tooling/observer-check.mjs`; `mise run frontend:lint` does.
//
// A read is a field or a getter of a class that calls `makeObservable` or `makeAutoObservable`, or a call
// of its method, in the code that runs with the render: not in a handler, an effect or another callback.
// A hook or a function that reads asks the same of whoever calls it.
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const ts = createRequire(join(frontend, 'apps/desktop/package.json'))('typescript')

/** The callbacks of these run at once, with the code around them. */
const immediate = new Set([
  ...['map', 'flatMap', 'filter', 'find', 'findIndex', 'findLast', 'some', 'every', 'forEach'],
  ...['reduce', 'sort', 'toSorted', 'from', 'useMemo'],
])
const wrappers = new Set(['observer'])

const isComponentName = (name) => /^[A-Z]/.test(name)
const isFunction = (node) =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)

/** The name a call goes by: `find` of `items.find()`, `useMemo` of `useMemo()`. */
function calledName({ expression }) {
  if (ts.isIdentifier(expression)) return expression.text
  return ts.isPropertyAccessExpression(expression) ? expression.name.text : null
}

/** What is around a node without the parentheses, casts and `!`. */
function outer(node) {
  let { parent } = node
  while (
    ts.isParenthesizedExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isSatisfiesExpression(parent)
  )
    ({ parent } = parent)
  return parent
}

/**
 * The members of a class that MobX does not follow, or null for a class that is no store. The annotations
 * may be spread out of nested literals, as the stores write them.
 */
function readUnfollowed(declaration) {
  let isStore = false
  const unfollowed = new Set()
  const annotated = new Set()
  let isAuto = false
  function readAnnotations(literal) {
    for (const property of literal.properties) {
      if (ts.isSpreadAssignment(property) && ts.isObjectLiteralExpression(property.expression))
        readAnnotations(property.expression)
      if (!ts.isPropertyAssignment(property)) continue
      const name = property.name.getText().replace(/^['"]|['"]$/g, '')
      annotated.add(name)
      if (property.initializer.kind === ts.SyntaxKind.FalseKeyword) unfollowed.add(name)
    }
  }
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = calledName(node)
      if (name === 'makeObservable' || name === 'makeAutoObservable') {
        isStore = true
        isAuto ||= name === 'makeAutoObservable'
        const [, annotations] = node.arguments
        if (annotations && ts.isObjectLiteralExpression(annotations)) readAnnotations(annotations)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(declaration)
  if (!isStore) return null
  // A field without an annotation is not followed; a getter may read one that is.
  if (!isAuto)
    for (const member of declaration.members)
      if (ts.isPropertyDeclaration(member) && !annotated.has(member.name.getText()))
        unfollowed.add(member.name.getText())
  return unfollowed
}

/** The components of a project that read a store without being an `observer`, each with its first read. */
export function findUnobserved(configPath) {
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath))
  const options = { ...parsed.options, noEmit: true, composite: false, incremental: false }
  const program = ts.createProgram(parsed.fileNames, options)
  const checker = program.getTypeChecker()

  const classes = new Map()
  function unfollowedOf(declaration) {
    if (!classes.has(declaration)) classes.set(declaration, readUnfollowed(declaration))
    return classes.get(declaration)
  }
  /** Whether `name` of a value of `type` is something MobX follows; a method is, once it is called. */
  function isFollowed(type, name, isCalled) {
    const property = checker.getPropertyOfType(checker.getNonNullableType(type), name)
    return (property?.declarations ?? []).some((member) => {
      if (!ts.isClassDeclaration(member.parent)) return false
      const unfollowed = unfollowedOf(member.parent)
      if (!unfollowed) return false
      const isMethod =
        ts.isMethodDeclaration(member) ||
        (ts.isPropertyDeclaration(member) &&
          member.initializer !== undefined &&
          ts.isArrowFunction(member.initializer))
      if (isMethod) return isCalled
      return !unfollowed.has(name)
    })
  }

  /** The symbol a function goes by, for whoever calls it. */
  function symbolOf(fn) {
    const { parent } = fn
    const name = ts.isFunctionDeclaration(fn)
      ? fn.name
      : ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
        ? parent.name
        : null
    return name ? checker.getSymbolAtLocation(name) : undefined
  }
  function resolve(identifier) {
    const symbol = checker.getSymbolAtLocation(identifier)
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  }

  /** What a function reads itself, and whom it calls: by the function. */
  const functions = new Map()
  const scopeOf = (fn) => {
    if (!functions.has(fn)) functions.set(fn, { fn, reads: [], calls: [] })
    return functions.get(fn)
  }
  const files = program
    .getSourceFiles()
    .filter(
      ({ fileName, isDeclarationFile }) =>
        !isDeclarationFile && !fileName.includes('/node_modules/'),
    )

  /** The function that runs a node, through the callbacks that run at once. */
  function runnerOf(node) {
    let current = node.parent
    for (; current; current = current.parent) {
      if (ts.isClassLike(current)) return null
      if (!isFunction(current)) continue
      const around = outer(current)
      const isCallback = ts.isCallExpression(around) && around.arguments.includes(current)
      if (isCallback && immediate.has(calledName(around))) continue
      return current
    }
    return null
  }
  function visit(node) {
    if (ts.isPropertyAccessExpression(node)) {
      const around = outer(node)
      const isCalled = ts.isCallExpression(around) && around.expression === node
      const isWritten =
        ts.isBinaryExpression(around) &&
        around.left === node &&
        around.operatorToken.kind === ts.SyntaxKind.EqualsToken
      if (
        !isWritten &&
        isFollowed(checker.getTypeAtLocation(node.expression), node.name.text, isCalled)
      ) {
        const runner = runnerOf(node)
        if (runner) scopeOf(runner).reads.push(isCalled ? around : node)
      }
    }
    // `const { title } = task` reads the title.
    if (ts.isObjectBindingPattern(node)) {
      const type = checker.getTypeAtLocation(node)
      const source = ts.isVariableDeclaration(node.parent) ? node.parent.initializer : null
      for (const { propertyName, name } of node.elements) {
        const field = (propertyName ?? name).getText()
        if (!isFollowed(source ? checker.getTypeAtLocation(source) : type, field, false)) continue
        const runner = ts.isParameter(node.parent) ? node.parent.parent : runnerOf(node)
        if (runner && isFunction(runner))
          scopeOf(runner).reads.push({
            at: name,
            text: (source ? source.getText() + '.' : '') + field,
          })
      }
    }
    if (ts.isCallExpression(node)) {
      const runner = runnerOf(node)
      if (runner && ts.isIdentifier(node.expression))
        scopeOf(runner).calls.push({ node, symbol: resolve(node.expression) })
      // A function given by its name to one that runs it at once is called too: `items.map(row)`.
      if (runner && immediate.has(calledName(node)))
        for (const argument of node.arguments)
          if (ts.isIdentifier(argument))
            scopeOf(runner).calls.push({ node: argument, symbol: resolve(argument) })
    }
    if (isFunction(node)) scopeOf(node)
    ts.forEachChild(node, visit)
  }
  for (const file of files) visit(file)

  const bySymbol = new Map()
  for (const scope of functions.values()) {
    const symbol = symbolOf(scope.fn)
    if (symbol) bySymbol.set(symbol, scope)
  }
  /** The first read of a function: its own, or the call of one that reads. */
  function firstRead(scope, seen = new Set()) {
    if (seen.has(scope)) return null
    seen.add(scope)
    const reads = scope.reads.map((read) => (read.at ? read : { at: read, text: read.getText() }))
    for (const { node, symbol } of scope.calls) {
      const callee = symbol && bySymbol.get(symbol)
      if (!callee) continue
      const inner = firstRead(callee, seen)
      if (!inner) continue
      // Of a function of the component itself the read says more than its call.
      const isInside = callee.fn.pos >= scope.fn.pos && callee.fn.end <= scope.fn.end
      reads.push(isInside ? inner : { at: node, text: node.getText() })
    }
    return reads.sort((a, b) => a.at.getStart() - b.at.getStart())[0] ?? null
  }

  const found = []
  for (const scope of functions.values()) {
    const { fn } = scope
    const name = fn.name?.text ?? symbolOf(fn)?.name
    if (!name || !isComponentName(name)) continue
    const around = outer(fn)
    if (ts.isCallExpression(around) && wrappers.has(calledName(around))) continue
    const read = firstRead(scope)
    if (!read) continue
    const file = read.at.getSourceFile()
    const { line } = file.getLineAndCharacterOfPosition(read.at.getStart())
    const reads = read.text.replace(/\s+/g, ' ')
    found.push({ component: name, reads, path: file.fileName, line: line + 1 })
  }
  return found
}

/** The clients of the monorepo, by their projects. */
const projects = ['apps/desktop/tsconfig.renderer.json', 'apps/mobile/tsconfig.json']

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = projects
    .flatMap((project) => findUnobserved(join(frontend, project)))
    .filter(({ path }) => !/\.test\.tsx?$/.test(path))
  for (const { component, reads, path, line } of found)
    console.error(
      `${relative(frontend, path)}:${line}: ${component} читает ${reads} в рендере и не обновится. ` +
        `Оберните его: export const ${component} = observer(function ${component}() { … })`,
    )
  process.exitCode = found.length > 0 ? 1 : 0
}
