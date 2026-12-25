import { noFilter } from '@steady/task-sync/list-filter'
import { firstLoadTitle } from '@steady/task-sync/task-list'
import SearchIcon from 'lucide-react-native/icons/search'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { SearchScreen } from '@/modules/search'
import { BarIcon } from '@/shared/ui/top-bar'
import type { OpenSpace } from '../model/open-space'
import type { Workspace } from '../model/workspace'
import { useRestoredTasks } from './tasks-provider'

/**
 * The search from the open list, and in another module through every task. A chosen result opens its details
 * over a list that shows it or over that module.
 */
const OpenSearch = observer(function OpenSearch({
  tasks: { module, list, filter, today },
  space,
  onClose,
}: {
  tasks: Workspace
  space: OpenSpace
  onClose: () => void
}) {
  return (
    <SearchScreen
      owner={space.owner}
      place={
        module === 'tasks'
          ? { list, filter, today }
          : { list: 'all', filter: noFilter, today, everywhere: true }
      }
      opening={space.opening}
      storageEmpty={space.storage?.empty ?? false}
      loading={space.storage && firstLoadTitle(space.storage.firstLoad)}
      onChoose={(result) => {
        onClose()
        space.showFound(result)
      }}
      onClose={onClose}
    />
  )
})

/** «Поиск» of the top bar, once the tasks of the open space can be read. */
export const SearchButton = observer(function SearchButton() {
  const tasks = useRestoredTasks()
  const [open, setOpen] = useState(false)
  const space = tasks?.space
  const readable = !!space && !space.isUnreadable
  // It does not come back by itself with a file that can be read again.
  if (open && !readable) setOpen(false)
  if (!readable) return null
  return (
    <>
      <BarIcon label="Поиск" icon={SearchIcon} testID="open-search" onPress={() => setOpen(true)} />
      {open && <OpenSearch tasks={tasks} space={space} onClose={() => setOpen(false)} />}
    </>
  )
})
