import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { noFilter } from '@steady/task-sync/list-filter'
import { hasQuickAdd, listLabel, listProject } from '@steady/task-sync/task-list'
import { ArchiveBanner } from '@/modules/projects'
import type { TaskList } from '@/shared/api'
import type { OpenSpace } from '../model/open-space'
import { useRestoredPlace, useWindowPlace } from '../model/place-context'
import { useOpenSpace } from '../model/space-context'
import { NoticeStatus } from './app-notice'
import { EmptyList } from './empty-list'
import { ListFilters } from './list-filters'
import { ListHeading } from './list-heading'
import { ListEnd, ListProblems, ListRows, QuickAdd, ReadError } from './list-parts'
import { DeskInspector, useTaskDesk } from './task-desk'
import { ListsMenu } from './task-sidebar'

/** The name of the list region for assistive technologies. */
const regionNames: Record<TaskList, string> = {
  all: 'Все задачи',
  today: 'Задачи на сегодня',
  tomorrow: 'Задачи на завтра',
  next7: 'Задачи на следующие 7 дней',
  inbox: 'Входящие задачи',
  completed: 'Выполненные задачи',
  deleted: 'Удалённые задачи',
}

/**
 * The current list of the guest or an account: the quick add line, the list in its groups and
 * the details of the selected task beside it. Guest tasks have no delivery note.
 */
export const TaskWorkspace = observer(function TaskWorkspace() {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  if (space) return <ListWorkspace space={space} />
  // Without a space, as while the account context is checked, there is nothing to list.
  return (
    <main data-task-list="" className="workspace">
      {place && <ListHeading space={null} menu={<ListsMenu space={null} />} />}
    </main>
  )
})

const ListWorkspace = observer(function ListWorkspace({ space }: { space: OpenSpace }) {
  const { list, filter } = useWindowPlace()
  const { list: opened, stores, focusList, listFocus, notice: told } = space
  const { rows, day, isUnreadable, isNarrowing, project } = opened
  const { firstLoad } = space.opening
  const { labels } = stores
  const { empty, hasMore } = stores.tasks
  const noRows = rows?.length === 0
  const addButton = useRef<HTMLButtonElement>(null)
  const desk = useTaskDesk(
    space,
    opened.shown,
    useCallback(() => addButton.current, []),
  )
  const { details, notice, latest } = desk
  const region = useRef<HTMLElement>(null)
  // The list may be back only now, if the details took its place.
  const handledFocus = useRef(listFocus)
  useLayoutEffect(() => {
    if (handledFocus.current === listFocus) return
    handledFocus.current = listFocus
    ;(region.current ?? addButton.current)?.focus({ preventScroll: true })
  }, [listFocus])
  /**
   * Whether the focus is in the list. The last row that goes away with it gives it to the list; while
   * others remain, the browser goes on with Tab from the place of the row.
   */
  const focusInList = useRef(false)
  useLayoutEffect(() => {
    if (!noRows || !focusInList.current || document.activeElement !== document.body) return
    region.current?.focus({ preventScroll: true })
  }, [noRows])
  /** «Восстановить» of the project takes the focus once its menu has archived it. */
  const [archivedHere, setArchivedHere] = useState(false)
  const archived = useCallback(() => setArchivedHere(true), [])
  const addTask = useMemo(() => ({ ref: addButton, open: () => space.openForm() }), [space])
  // The same element, so the heading is drawn only with what it shows.
  const menu = useMemo(() => <ListsMenu space={space} />, [space])
  const bannerFocused = useCallback(() => setArchivedHere(false), [])
  const near = told.notice?.near
  return (
    <>
      <NoticeStatus notice={told} />
      <main data-task-list="" className="workspace">
        <ListHeading space={space} menu={menu} addTask={addTask} onArchived={archived} />
        <div className="desk-content">
          {project?.archived && (
            <ArchiveBanner
              project={project.id}
              takesFocus={archivedHere}
              onFocused={bannerFocused}
              onRestored={focusList}
            />
          )}
          {hasQuickAdd(list, project) && <QuickAdd open={opened} />}
          {!details.inDetails && near === 'line' && notice}
          <ListFilters
            list={list}
            project={project}
            filter={filter}
            labels={labels.all ?? []}
            onChange={opened.narrow}
            count={opened.count}
            hasMore={hasMore}
          />
          {!details.inDetails && near !== 'line' && notice}
          {isUnreadable && <ReadError space={space} />}
          <ListProblems space={space} inDetails={details.inDetails} />
          {rows && (
            <section
              ref={region}
              tabIndex={-1}
              aria-label={
                typeof list === 'string'
                  ? regionNames[list]
                  : listProject(list) === null
                    ? `Задачи с меткой ${labels.find(listLabel(list))?.name ?? ''}`.trimEnd()
                    : `Задачи проекта ${project?.name ?? ''}`.trimEnd()
              }
              className="task-list"
              onFocus={() => (focusInList.current = true)}
              // A row that goes away takes the focus without leaving the list.
              onBlur={(event) => (focusInList.current = !event.target.isConnected)}
            >
              {!isUnreadable && noRows && !isNarrowing && empty !== null && firstLoad !== null && (
                <EmptyList
                  list={list}
                  project={project}
                  labels={labels.all ?? []}
                  storageEmpty={empty}
                  firstLoad={firstLoad}
                  filter={filter}
                  onReset={() => {
                    opened.narrow(noFilter)
                    focusList()
                  }}
                />
              )}
              <ListRows space={space} trigger={details.trigger} openTask={latest} />
              {hasMore && <ListEnd stores={stores} count={rows.length} />}
            </section>
          )}
        </div>
      </main>
      <DeskInspector desk={desk} today={day} docked={{ reading: rows === null && !isUnreadable }} />
    </>
  )
})
