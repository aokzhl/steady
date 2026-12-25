import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { findUnobserved } from './observer-check.mjs'

const desktop = fileURLToPath(new URL('../apps/desktop/', import.meta.url))

const store = `
import { makeAutoObservable, makeObservable, observable, computed, action } from 'mobx'
export class Task {
  readonly id = 'a'
  title = ''
  constructor() { makeObservable(this, { ...{ title: observable }, rename: action, label: computed }) }
  get label() { return this.title }
  rename() {}
  labelOf(prefix: string) { return prefix + this.title }
}
export class Place {
  list = 'all'
  readonly api = {}
  constructor() { makeAutoObservable<this, 'api'>(this, { api: false }) }
}
export class Plain { title = '' }
declare const task: Task
export const useTask = () => task
export const useTitle = () => useTask().title
export const captionOf = (own: Task) => own.label
`

/** What the check tells of a file with these components. */
function check(source) {
  const root = mkdtempSync(join(tmpdir(), 'steady-observer-'))
  const files = {
    'store.ts': store,
    'view.tsx': `
      import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
      import { computed } from 'mobx'
      import { observer } from 'mobx-react-lite'
      import { captionOf, useTask, useTitle, type Place, type Plain, type Task } from './store'
      ${source}`,
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        ...{ target: 'ES2023', module: 'ESNext', moduleResolution: 'bundler', jsx: 'react-jsx' },
        ...{ strict: true, noEmit: true, skipLibCheck: true, types: [] },
      },
      include: ['*.ts', '*.tsx'],
    }),
  }
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    symlinkSync(join(desktop, 'node_modules'), join(root, 'node_modules'))
    return findUnobserved(join(root, 'tsconfig.json')).map(
      ({ component, reads }) => `${component}: ${reads}`,
    )
  } finally {
    rmSync(root, { recursive: true })
  }
}

test('a component that reads a store as it renders has to be an observer', () => {
  assert.deepEqual(
    check(`
      export const Title = ({ task }: { task: Task }) => <p>{task.title}</p>
      export function Label({ task }: { task: Task | null }) { return <p>{task?.label}</p> }
      export const Taken = () => { const { title } = useTask(); return <p>{title}</p> }
      export const Asked = ({ task }: { task: Task }) => <p>{task.labelOf('x')}</p>
      export const Placed = ({ place }: { place: Place }) => <p>{place.list}</p>
      export const Listed = ({ tasks }: { tasks: Task[] }) => tasks.map((own) => own.title)
      export const Found = ({ task }: { task: Task }) => useMemo(() => task.title, [task])
    `),
    [
      'Title: task.title',
      'Label: task?.label',
      'Taken: useTask().title',
      "Asked: task.labelOf('x')",
      'Placed: place.list',
      'Listed: own.title',
      'Found: task.title',
    ],
  )
})

test('a store does not hide behind a plain type, a callback or a wrapper', () => {
  assert.deepEqual(
    check(`
      const Named = ({ own }: { own: { title: string } }) => <p>{own.title}</p>
      export const Seen = observer(function Seen({ task }: { task: Task }) { return <Named own={task} /> })
      const nameOf = (own: { title: string }) => own.title
      export const Told = ({ task }: { task: Task }) => <p>{nameOf(task)}</p>
      export const Listed = ({ tasks }: { tasks: Task[] }) => tasks.map(({ title: name }) => name)
      export const Kept = memo(({ task }: { task: Task }) => <p>{task.title}</p>)
      export const Computed = ({ task }: { task: Task }) => {
        const [title] = useState(() => computed(() => task.title))
        return <p>{title.get()}</p>
      }
      export const Drawn = ({ task }: { task: Task }) => {
        const line = useCallback(() => <p>{task.title}</p>, [task])
        return line()
      }
    `),
    [
      'Named: own',
      'Told: nameOf(task)',
      'Listed: title',
      'Kept: task.title',
      'Computed: title.get()',
      'Drawn: task.title',
    ],
  )
})

test('an observer may be made anywhere, and an object may hold handlers', () => {
  assert.deepEqual(
    check(`
      const Bare = ({ task }: { task: Task }) => <p>{task.title}</p>
      export const View = observer(Bare)
      export const Kept = memo(observer(function Kept({ task }: { task: Task }) { return <p>{task.title}</p> }))
      export const Handled = ({ task }: { task: Task }) => {
        const api = { open() { console.log(task.title) } }
        return <button onClick={api.open} />
      }
      const Dot = observer(function Dot({ own }: { own: { title: string } }) { return <p>{own.title}</p> })
      export const Placed = ({ task }: { task: Task }) => <Dot own={task} />
    `),
    [],
  )
})

test('a project that cannot be read is not a clean one', () => {
  assert.throws(() => findUnobserved(join(tmpdir(), 'no-such-tsconfig.json')), /no-such-tsconfig/)
})

test('an observer may read it, and so may anyone outside of the render', () => {
  assert.deepEqual(
    check(`
      export const Title = observer(function Title({ task }: { task: Task }) { return <p>{task.title}</p> })
      const Row = ({ onTake }: { onTake: () => void }) => <button onClick={onTake} />
      export const Handled = ({ task }: { task: Task }) => {
        useEffect(() => void console.log(task.title), [task])
        const take = useCallback(() => console.log(task.title), [task])
        const leave = () => console.log(task.label)
        return <><Row onTake={take} /><Row onTake={leave} /><Row onTake={() => task.rename()} /></>
      }
    `),
    [],
  )
})

test('what never changes and what is no store is read by anyone', () => {
  assert.deepEqual(
    check(`
      export const Id = ({ task, place }: { task: Task; place: Place }) => <p id={task.id} onClick={task.rename}>{String(place.api)}</p>
      export const Title = ({ own }: { own: Plain }) => <p>{own.title}</p>
    `),
    [],
  )
})

test('a hook or a function that reads it asks the same of the component that calls it', () => {
  assert.deepEqual(
    check(`
      const useBoth = () => useTitle() + '!'
      export const Hooked = () => <p>{useBoth()}</p>
      export const Told = ({ task }: { task: Task }) => <p>{captionOf(task)}</p>
      export const Drawn = ({ task }: { task: Task }) => {
        const line = (): ReactNode => <p>{task.title}</p>
        return line()
      }
      export const Seen = observer(function Seen() { return <p>{useBoth()}</p> })
    `),
    ['Hooked: useBoth()', 'Told: captionOf(task)', 'Drawn: task.title'],
  )
})
