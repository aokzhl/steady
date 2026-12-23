import { firstLoadTitle } from '@steady/task-sync/task-list'
import SearchIcon from 'lucide-react-native/icons/search'
import { useState } from 'react'
import { SearchScreen } from '@/modules/search'
import { BarIcon } from '@/shared/ui/top-bar'
import { useRestoredTasks, type Space, type useTasks } from './tasks-provider'

/** The search from the open list; a chosen result opens its details over a list that shows it. */
function OpenSearch({
  tasks: { list, filter, today },
  space,
  onClose,
}: {
  tasks: ReturnType<typeof useTasks>
  space: Space
  onClose: () => void
}) {
  return (
    <SearchScreen
      owner={space.owner}
      place={{ list, filter, today }}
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
}

/** «Поиск» of the top bar, once the tasks of the open space can be read. */
export function SearchButton() {
  const tasks = useRestoredTasks()
  const [open, setOpen] = useState(false)
  const space = tasks?.space
  const readable = !!space && !space.unreadable
  // It does not come back by itself with a file that can be read again.
  if (open && !readable) setOpen(false)
  if (!readable) return null
  return (
    <>
      <BarIcon label="Поиск" icon={SearchIcon} testID="open-search" onPress={() => setOpen(true)} />
      {open && <OpenSearch tasks={tasks} space={space} onClose={() => setOpen(false)} />}
    </>
  )
}
