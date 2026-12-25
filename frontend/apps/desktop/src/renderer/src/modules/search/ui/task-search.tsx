import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronRight, Search, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import {
  emptySearchText,
  moreResultsLabel,
  searchEverywhere,
  searchHeading,
} from '@steady/task-sync/task-search'
import { ProjectDot } from '@/modules/projects'
import type { ListContext, ListFilter, SearchResult } from '@/shared/api'
import { useCommandKey } from '@/shared/lib/shortcut'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { FoundTasks, searchApi } from '../model/found-tasks'

/** Where the search begins and what a result leads to. */
export type SearchPlace = {
  scope: string
  /** The open list with its filter and the current local day. */
  list: ListContext
  filter: ListFilter
  today: string
  /** Whether it looks through every task from the start, as where no list is open. */
  everywhere: boolean
  /** Whether the space has no task but deleted ones; null until it is known. */
  storageEmpty: boolean | null
  /** Opens the details of a result, in another list if the open one does not show it. */
  open: (result: SearchResult) => void
  /** Gives the focus to the list, when what had it is gone. */
  focusList: () => void
}

/**
 * «Поиск» of the title bar with ⌘K: it looks through the open list first and through every task by
 * one command. Closed without a choice it leaves the list, its filter, the selected task and the
 * focus as they were. Null `place` is a window without tasks to search.
 */
export const TaskSearch = ({ place }: { place: SearchPlace | null }) => {
  const [open, setOpen] = useState(false)
  const chosen = useRef<SearchResult | null>(null)
  /** Where the focus was: ⌘K may open the search from anywhere. */
  const back = useRef<Element | null>(null)
  function show() {
    if (!place) return
    back.current = document.activeElement
    chosen.current = null
    setOpen(true)
  }
  // A note keeps the keys the user types it with to itself.
  useCommandKey('k', show, { inNotes: false })
  return (
    <Dialog open={open && place !== null} onOpenChange={setOpen}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="search-button"
        aria-label="Поиск"
        aria-keyshortcuts="Meta+K"
        aria-haspopup="dialog"
        disabled={place === null}
        onClick={show}
      >
        <Search /> <span>Поиск</span>
        <kbd aria-hidden>⌘ K</kbd>
      </Button>
      {place && (
        <DialogContent
          className="search-dialog"
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            // The field clears what is typed in it first.
            if (event.target instanceof HTMLInputElement && event.target.value !== '')
              event.preventDefault()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // The details take the focus only once the dialog has let it go.
            if (chosen.current) place.open(chosen.current)
            else if (!back.current?.isConnected) place.focusList()
            else if (back.current instanceof HTMLElement) back.current.focus()
          }}
        >
          <DialogTitle className="sr-only">Поиск задач</DialogTitle>
          <SearchField
            place={place}
            onChoose={(result) => {
              chosen.current = result
              setOpen(false)
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  )
}

/** The option «Искать во всех задачах» among the ids of the results. */
const widening = 'everywhere'

/**
 * The field and what it finds. The focus stays in the field: the arrows move over the results and
 * «Искать во всех задачах» after them, and Enter takes one. Escape clears the field, and an empty one
 * closes the search.
 */
const SearchField = observer(function SearchField({
  place,
  onChoose,
}: {
  place: SearchPlace
  onChoose: (result: SearchResult) => void
}) {
  const { scope, list, filter, today, storageEmpty, everywhere: noList } = place
  const id = useId()
  /**
   * The typed text, whether it looks everywhere and the option Enter takes: the id of a result or
   * `widening`, null until the results of the text came. An id, since another device may add a task
   * above it.
   */
  const [{ query, everywhere, active }, setField] = useState<{
    query: string
    everywhere: boolean
    active: string | null
  }>({ query: '', everywhere: noList, active: null })
  const setActive = (active: string | null) => setField({ query, everywhere, active })
  const field = useRef<HTMLInputElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const [found] = useState(() => new FoundTasks(searchApi(scope)))
  const search = useMemo(
    () => ({ query, list, filter, today, everywhere }),
    [query, list, filter, today, everywhere],
  )
  // It follows the tasks before the first search.
  useEffect(() => found.watch(), [found])
  useEffect(() => found.ask(search), [found, search])
  const { data, isStale: stale, isFailed: failed } = found.stateOf(search)
  const results = data?.results ?? []
  const keys = [...results.map(({ item }) => item.id), ...(everywhere ? [] : [widening])]
  const current = Math.max(active === null ? 0 : keys.indexOf(active), 0)
  // The first one is chosen by itself, also after the chosen one is gone.
  if (data !== null && !stale && keys.length > 0 && keys[current] !== active)
    setActive(keys[current] ?? null)
  /** Enter pressed before the results of the typed text came, which takes the chosen one of them. */
  const waiting = useRef(false)
  const widen = () => {
    waiting.current = false
    setField({ query, everywhere: true, active: null })
    field.current?.focus()
  }
  function take() {
    const result = results[current]
    if (result) onChoose(result)
    else if (!everywhere) widen()
  }
  const taken = useRef(take)
  useEffect(() => {
    taken.current = take
  })
  useEffect(() => {
    if (failed) waiting.current = false
    if (!waiting.current || stale || data === null) return
    waiting.current = false
    taken.current()
  }, [stale, data, failed])
  useEffect(() => {
    options.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [current, data])
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && query !== '') {
      // The next one closes the dialog.
      waiting.current = false
      setField({ query: '', everywhere, active: null })
      return
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step === undefined && event.key !== 'Enter') return
    event.preventDefault()
    if (step === undefined) {
      // After a failure nothing comes until «Повторить», which must not open a task by itself.
      if (!failed && (stale || data === null)) waiting.current = true
      else take()
    } else {
      waiting.current = false
      setActive(keys[(current + step + keys.length) % keys.length] ?? null)
    }
  }
  const more = data && moreResultsLabel(data)
  const nothing =
    data && data.total === 0 && storageEmpty !== null
      ? emptySearchText({ list, everywhere, storageEmpty })
      : null
  return (
    <>
      <div className="search-field">
        <Search aria-hidden />
        <input
          ref={field}
          role="combobox"
          aria-label="Найти задачу"
          placeholder="Найти задачу…"
          aria-expanded={keys.length > 0}
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={keys.length > 0 ? `${id}-${current}` : undefined}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            waiting.current = false
            setField({ query: event.target.value, everywhere, active: null })
          }}
          onKeyDown={onKeyDown}
        />
        <DialogClose asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Закрыть поиск">
            <X />
          </Button>
        </DialogClose>
      </div>
      {nothing && (
        <div className="search-empty">
          <p>{nothing.title}</p>
          {nothing.hint && <small>{nothing.hint}</small>}
        </div>
      )}
      {failed && (
        <div className="search-empty">
          <p role="alert">Не удалось выполнить поиск</p>
          <Button type="button" variant="secondary" size="sm" onClick={found.retry}>
            Повторить
          </Button>
        </div>
      )}
      <div ref={options} id={id} role="listbox" aria-label="Результаты поиска">
        {results.length > 0 && (
          <div role="group" aria-labelledby={id + 'heading'} className="search-results">
            <p id={id + 'heading'} className="search-heading">
              {searchHeading(everywhere)}
            </p>
            {results.map((result, index) => (
              <Result
                key={result.item.id}
                id={`${id}-${index}`}
                result={result}
                active={index === current}
                onPoint={() => setActive(result.item.id)}
                onTake={() => onChoose(result)}
              />
            ))}
          </div>
        )}
        {!everywhere && (
          <div className="search-everywhere">
            <div
              id={`${id}-${results.length}`}
              role="option"
              aria-selected={current === results.length}
              data-active={current === results.length || undefined}
              onPointerDown={(event) => event.preventDefault()}
              onPointerMove={() => setActive(widening)}
              onClick={widen}
            >
              {searchEverywhere}
            </div>
          </div>
        )}
      </div>
      {more && <p className="search-more">{more}</p>}
      {/* What came is told to a screen reader, whose focus stays in the field. */}
      <p role="status" className="sr-only">
        {nothing
          ? [nothing.title, nothing.hint].filter(Boolean).join('. ')
          : data && !stale && `Найдено: ${data.total}`}
      </p>
    </>
  )
})

/** One result: the project of the task and its title, a subtask after the one of its task. */
const Result = ({
  id,
  result: { item },
  active,
  onPoint,
  onTake,
}: {
  id: string
  result: SearchResult
  active: boolean
  onPoint: () => void
  onTake: () => void
}) => {
  const { title, parent, project, completed, skipped } = item
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-active={active || undefined}
      // The focus stays in the field.
      onPointerDown={(event) => event.preventDefault()}
      onPointerMove={() => active || onPoint()}
      onClick={onTake}
    >
      <ProjectDot project={project} />
      <span className="search-path" title={(parent ? parent.title + ' › ' : '') + title}>
        {parent && (
          <>
            <span className="text-muted-foreground">{parent.title}</span>
            <ChevronRight aria-label="›" />
          </>
        )}
        <span
          className={
            completed
              ? 'text-muted-foreground line-through'
              : skipped
                ? 'text-muted-foreground'
                : ''
          }
        >
          {title}
        </span>
      </span>
      {skipped && <Badge variant="outline">Пропущено</Badge>}
      {project?.archived && <Badge variant="secondary">Архив</Badge>}
    </div>
  )
}
