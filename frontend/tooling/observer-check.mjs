// Finds the React components that read a MobX store or model as they render without being an `observer`:
// such a component is drawn once and then shows what was. Run it for the clients with `node
// tooling/observer-check.mjs`; `mise run frontend:lint` does.
//
// A read is a field or a getter of a class that calls `makeObservable` or `makeAutoObservable`, or a call
// of its method, in the code that runs with the render: not in a handler, an effect or another callback.
// A hook or a function that reads asks the same of whoever calls it, and so does one that takes a store as
// plain data; a component that takes one so has to be an observer itself. A callback given to another
// component as a prop is not looked into: whether it runs with the render is not known here.
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = fileURLToPath(new URL('../', import.meta.url))
// Version 7 has no API for JavaScript; Expo keeps 6 for the same reason.
const ts = createRequire(join(frontend, 'apps/mobile/package.json'))('typescript')

/** The callbacks of these run at once, with the code around them. */
const immediate = new Set([
  ...['map', 'flatMap', 'filter', 'find', 'findIndex', 'findLast', 'some', 'every', 'forEach'],
  ...['reduce', 'sort', 'toSorted', 'from', 'useMemo'],
])
/** What a function is still the same through: `memo(function Row() {})`. */
const wrappers = new Set(['memo', 'forwardRef', 'observer', 'useCallback'])

const isComponentName = (name) => /^[A-Z]/.test(name)
const isFunction = (node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node)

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
  for (const member of declaration.members) {
    if (!ts.isPropertyDeclaration(member)) continue
    const isReadonly = member.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ReadonlyKeyword)
    const name = member.name.getText()
    if (!annotated.has(name) && (!isAuto || isReadonly)) unfollowed.add(name)
  }
  return unfollowed
}

/** The components of a project that read a store without being an `observer`, each with its first read. */
export function findUnobserved(configPath) {
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile)
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath))
  const program = ts.createProgram(parsed.fileNames, parsed.options)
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
      // A box, a map or a computed of MobX itself.
      if (/\/node_modules\/mobx\//.test(member.getSourceFile().fileName)) return isCalled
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

  /** Whether a value of `type` is a store or a model, or an array of them. */
  function isStore(type) {
    const own = checker.getNonNullableType(type)
    const item = checker.isArrayType(own) ? checker.getTypeArguments(own)[0] : own
    return (item.symbol?.declarations ?? []).some(
      (declaration) => ts.isClassDeclaration(declaration) && unfollowedOf(declaration) !== null,
    )
  }

  /** The name a function goes by for whoever uses it, `Row` of `const Row = memo(function Row() {})`. */
  function named(fn) {
    let node = fn
    let isObserver = false
    for (let call = outer(node); ts.isCallExpression(call); call = outer(node)) {
      const name = calledName(call)
      if (!wrappers.has(name) || !call.arguments.includes(node)) break
      isObserver ||= name === 'observer'
      node = call
    }
    const { parent } = node
    const isVariable = ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
    return {
      isObserver,
      name: isVariable ? parent.name : ts.isMethodDeclaration(fn) ? null : fn.name,
    }
  }
  function resolve(identifier) {
    const symbol = checker.getSymbolAtLocation(identifier)
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  }

  /** The ones `observer` was given by their names. */
  const observed = new Set()
  /** The components that are given a store as plain data, with the prop. */
  const givenPlain = new Map()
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
  function addRead(at, node, text = node.getText()) {
    const runner = runnerOf(at)
    if (runner) scopeOf(runner).reads.push({ at: node, text })
  }
  function visitCall(node) {
    const callee = ts.isIdentifier(node.expression) ? resolve(node.expression) : undefined
    if (calledName(node) === 'observer')
      for (const argument of node.arguments)
        if (ts.isIdentifier(argument)) observed.add(resolve(argument))
    const runner = runnerOf(node)
    if (!runner) return
    if (callee) scopeOf(runner).calls.push({ node, symbol: callee })
    // A function given by its name to one that runs it at once is called too: `items.map(row)`.
    if (immediate.has(calledName(node)))
      for (const argument of node.arguments)
        if (ts.isIdentifier(argument))
          scopeOf(runner).calls.push({ node: argument, symbol: resolve(argument) })
    // One that takes it as plain data reads it.
    const parameters = checker.getResolvedSignature(node)?.parameters ?? []
    node.arguments.forEach((argument, at) => {
      // The dependencies of a hook are only compared.
      if (!parameters[at] || ts.isArrayLiteralExpression(argument)) return
      if (!isStore(checker.getTypeAtLocation(argument))) return
      if (!isStore(checker.getTypeOfSymbolAtLocation(parameters[at], node))) addRead(node, node)
    })
  }
  function visit(node) {
    if (ts.isPropertyAccessExpression(node)) {
      const around = outer(node)
      const isCalled = ts.isCallExpression(around) && around.expression === node
      const isWritten =
        ts.isBinaryExpression(around) &&
        around.left === node &&
        around.operatorToken.kind === ts.SyntaxKind.EqualsToken
      const type = checker.getTypeAtLocation(node.expression)
      if (!isWritten && isFollowed(type, node.name.text, isCalled))
        addRead(node, isCalled ? around : node)
    }
    // `const { title } = task` and `({ title }) => …` read the title.
    if (ts.isObjectBindingPattern(node)) {
      const type = checker.getTypeAtLocation(node)
      const source = ts.isVariableDeclaration(node.parent) && node.parent.initializer
      for (const { propertyName, name } of node.elements) {
        const field = (propertyName ?? name).getText()
        if (isFollowed(type, field, false))
          addRead(node, name, (source ? source.getText() + '.' : '') + field)
      }
    }
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      ts.isIdentifier(node.tagName)
    )
      for (const attribute of node.attributes.properties) {
        const value = ts.isJsxAttribute(attribute) && attribute.initializer
        if (!value || !ts.isJsxExpression(value) || !value.expression) continue
        const expected = checker.getContextualType(value.expression)
        if (!expected || isStore(expected)) continue
        if (isStore(checker.getTypeAtLocation(value.expression)))
          givenPlain.set(resolve(node.tagName), attribute.name.getText())
      }
    if (ts.isCallExpression(node)) visitCall(node)
    ts.forEachChild(node, (child) => {
      if (isFunction(child)) scopeOf(child)
      visit(child)
    })
  }
  for (const file of files) visit(file)

  const bySymbol = new Map()
  for (const scope of functions.values()) {
    const { name, isObserver } = named(scope.fn)
    const symbol = name && checker.getSymbolAtLocation(name)
    if (symbol) bySymbol.set(symbol, scope)
    const prop = givenPlain.get(symbol)
    if (prop) scope.reads.push({ at: scope.fn, text: prop })
    Object.assign(scope, { name: name?.text, isObserver: isObserver || observed.has(symbol) })
  }
  /** The first read of a function: its own, or the call of one that reads. */
  function firstRead(scope, seen = new Set()) {
    if (seen.has(scope)) return null
    seen.add(scope)
    const reads = [...scope.reads]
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
    const { name, isObserver } = scope
    if (!name || isObserver || !isComponentName(name)) continue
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

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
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
