import { observer } from 'mobx-react-lite'
import type { Label, Project } from '@steady/stores'
import {
  chosenLabels,
  filtersOf,
  listLabel,
  mainPeriods,
  periodLabel,
  withLabel,
} from '@steady/task-sync/list-filter'
import { foundLabel } from '@steady/task-sync/task-list'
import type { ListContext, ListFilter } from '@/shared/api'
import { LabelFilter } from '@/modules/labels'
import { Segments } from '@/shared/ui/segments'
import { MorePeriods } from './more-periods'

type ListFiltersProps = {
  list: ListContext
  project: Project | null
  filter: ListFilter
  /** Every label of the space; without any there is no choice of them. */
  labels: readonly Label[]
  onChange: (filter: ListFilter) => void
  /** How many tasks the list found; null while it is not known. */
  count: number | null
  /** Whether there are more of them than were read. */
  hasMore: boolean
}

/**
 * The filters over a list: the periods of a project or a label, the labels with «Любая / Все» and
 * the number of the found tasks. None where nothing narrows the list, see `filtersOf`.
 */
export const ListFilters = observer(function ListFilters({
  list,
  project,
  filter,
  labels,
  onChange,
  count,
  hasMore,
}: ListFiltersProps) {
  const offered = filtersOf(list, project)
  if (!offered.labels) return null
  const chosen = chosenLabels(list, filter)
  return (
    <div role="group" aria-label="Фильтры списка" className="list-filters">
      {offered.periods && (
        <Segments
          label="Период"
          options={mainPeriods.map((value) => ({ value, name: periodLabel(value) }))}
          value={filter.period}
          onChange={(period) => onChange({ ...filter, period })}
        >
          <MorePeriods
            value={filter.period}
            onChange={(period) => onChange({ ...filter, period })}
          />
        </Segments>
      )}
      <LabelFilter
        chosen={chosen}
        own={listLabel(list)}
        match={filter.match}
        labels={labels}
        onToggle={(label) => onChange(withLabel(filter, label))}
        onMatch={(match) => onChange({ ...filter, match })}
      />
      {/* Always there, so that a screen reader follows its changes. */}
      <small aria-live="polite" className="filter-count">
        {count !== null && foundLabel(count, hasMore)}
      </small>
    </div>
  )
})
