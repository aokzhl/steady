import { noFilter } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { observer } from 'mobx-react-lite'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { ArchiveBanner } from '@/modules/projects'
import { useShownAgain, whileStale } from '@/shared/lib/shown-again'
import { Appear } from '@/shared/ui/appear'
import { FoldingRows } from '@/shared/ui/fold'
import { useScreenScroll } from '@/shared/ui/screen'
import { spacing } from '@/shared/ui/theme'
import { ListRows } from '../model/list-rows'
import { emptyList, regionName } from '../model/list-words'
import type { OpenSpace } from '../model/open-space'
import { ListFilters } from './list-filters'
import { ReadsOn, Section } from './list-parts'
import { OpenedDetails, TaskProblems, useOpenTasks } from './opened-details'
import { EmptyList, ReadError } from './task-row'
import { useRestoredTasks, useTasks } from './tasks-provider'

/** More rows than a screen shows at once. */
const rowsAtOnce = 30

const GroupGap = () => <View style={{ height: spacing['space-3'] }} />

/** The current list of the guest or an account; nothing until both are known. */
export const TaskListView = observer(function TaskListView() {
  const tasks = useRestoredTasks()
  // Another list starts anew: its errors, folded groups and open details are its own.
  return tasks?.space && <OpenList key={listKey(tasks.list)} space={tasks.space} />
})

/**
 * The list live from the open task space, in its groups, and the details of the task the user
 * opens. Guest tasks have no delivery note.
 */
const OpenList = observer(function OpenList({ space }: { space: OpenSpace }) {
  const { list, filter, narrow } = useTasks()
  const { added, clearAdded, found, clearFound, project, isUnreadable, storage } = space
  const scroll = useScreenScroll()
  const [shown] = useState(() => new ListRows(space))
  const { rows, sections } = shown
  const tasks = useOpenTasks(space, shown)
  // What was drawn before another module was open is not shown again: the rows draw themselves first.
  const { stale, renew } = useShownAgain()
  useEffect(renew, [renew])
  /** The filter the rows are of: an empty list tells of it until the rows of another one come. */
  const [readFilter, setReadFilter] = useState(filter)
  if (!shown.isNarrowing && readFilter !== filter) setReadFilter(filter)
  /** The screen shown again, after another module, stays where it was. */
  const started = useRef(false)
  useEffect(() => {
    if (!started.current) scroll.toStart()
    started.current = true
  }, [scroll])
  const openedIn = shown.sectionOf(tasks.sheet?.id ?? null)
  const addedIn = shown.sectionOf(added?.id ?? null)
  const foundHere = found?.module === 'tasks' ? found.id : null
  const folded = [openedIn, addedIn].filter((key) => key !== undefined && shown.isFolded(key))
  useEffect(() => {
    // A result of the search opens at once, also while its list is still read.
    if (foundHere !== null) {
      tasks.open(foundHere, true)
      clearFound()
    }
    // A result of the search may be in a folded group, whose row must be there after its details, and a
    // task added to one unfolds it.
    if (folded.length > 0) return folded.forEach((key) => shown.unfold(key!))
    if (addedIn === undefined || added === null) return
    if (added.details) tasks.open(added.id)
    // A task added with its title only has no time and is the latest, so it ends its list.
    else scroll.toEnd()
    clearAdded()
  })
  // A long list shows its first rows and takes the taps before the others are drawn right after them. A
  // task that is to be scrolled to needs all of them at once.
  const [isAwaited] = useState(found !== null || added !== null)
  const isRead = rows !== null
  const isWhole = useDeferredValue(isRead, false) || isAwaited
  const starts = sections.map((_, at) =>
    sections.slice(0, at).reduce((sum, section) => sum + section.rows.length, 0),
  )
  const empty =
    !isUnreadable && rows?.length === 0 && storage
      ? emptyList(list, readFilter, space, storage)
      : null
  return (
    <Appear>
      <View style={[{ gap: spacing['space-4'] }, !isUnreadable && whileStale(stale)]}>
        <ArchiveBanner
          project={project}
          restoring={space.isRestoringProject}
          onRestore={(id) => void space.restoreProject(id)}
        />
        {!isUnreadable && <ListFilters shown={shown} />}
        <TaskProblems tasks={tasks} />
        {isUnreadable && (
          <ReadError retrying={space.isRetrying} onRetry={() => void space.retry()} />
        )}
        {empty && (
          <EmptyList
            title={empty.title}
            hint={empty.hint}
            onReset={empty.reset ? () => narrow(noFilter) : null}
          />
        )}
        {!isUnreadable && sections.length > 0 && (
          <View accessibilityLabel={regionName(list, space)}>
            <FoldingRows between={GroupGap}>
              {sections.map((section, at) => (
                <Section
                  key={section.key}
                  {...{ section, shown }}
                  actions={tasks.actions}
                  drawn={isWhole ? Infinity : rowsAtOnce - starts[at]!}
                />
              ))}
            </FoldingRows>
          </View>
        )}
        <ReadsOn stores={space.stores} />
        <OpenedDetails tasks={tasks} />
      </View>
    </Appear>
  )
})
