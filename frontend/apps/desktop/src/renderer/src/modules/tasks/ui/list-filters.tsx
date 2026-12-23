import { ChevronDown, Hash } from 'lucide-react'
import { hasLabel, labelTag } from '@steady/task-sync/label'
import {
  chosenLabels,
  filtersOf,
  labelMatches,
  labelMatchName,
  listLabel,
  mainPeriods,
  periodLabel,
  withLabel,
} from '@steady/task-sync/list-filter'
import { taskCountLabel } from '@steady/task-sync/task-list'
import type { ListContext, ListFilter, ProjectListItem, TaskLabel } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Segments } from '@/shared/ui/segments'
import { MorePeriods } from './more-periods'

type ListFiltersProps = {
  list: ListContext
  project: ProjectListItem | null
  filter: ListFilter
  /** Every label of the space; without any there is no choice of them. */
  labels: readonly TaskLabel[]
  onChange: (filter: ListFilter) => void
  /** How many tasks the list found; null while it is not known. */
  count: number | null
}

/**
 * The filters over a list: the periods of a project or a label, the labels with «Любая / Все» and
 * the number of the found tasks. None where nothing narrows the list, see `filtersOf`.
 */
export function ListFilters({ list, project, filter, labels, onChange, count }: ListFiltersProps) {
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
      {labels.length > 0 && (
        <LabelFilter
          chosen={chosen.flatMap((id) => labels.filter((label) => label.id === id))}
          own={listLabel(list)}
          labels={labels}
          onToggle={(label) => onChange(withLabel(filter, label))}
        />
      )}
      {chosen.length > 1 && (
        <Segments
          label="Условие меток"
          options={labelMatches.map((value) => ({ value, name: labelMatchName(value) }))}
          value={filter.match}
          onChange={(match) => onChange({ ...filter, match })}
        />
      )}
      {/* Always there, so that a screen reader follows its changes. */}
      <small aria-live="polite" className="filter-count">
        {count !== null && taskCountLabel(count)}
      </small>
    </div>
  )
}

type LabelFilterProps = {
  chosen: readonly TaskLabel[]
  /** The label whose list is open: it is always chosen. */
  own: string | null
  labels: readonly TaskLabel[]
  onToggle: (label: string) => void
}

/** The labels of the filter; the menu stays open while the user chooses several. */
function LabelFilter({ chosen, own, labels, onToggle }: LabelFilterProps) {
  const names = chosen.map(labelTag).join(', ')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="filter-labels"
          data-chosen={names !== '' || undefined}
          aria-label={names === '' ? 'Фильтр по меткам' : 'Фильтр по меткам: ' + names}
        >
          <Hash aria-hidden />
          <span className="truncate">{names === '' ? 'Метки' : names}</span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-72 min-w-44">
        {labels.map((label) => (
          <DropdownMenuCheckboxItem
            key={label.id}
            checked={hasLabel(chosen, label.id)}
            disabled={label.id === own}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={() => onToggle(label.id)}
          >
            <span className="truncate">{labelTag(label)}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
