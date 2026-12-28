import { ChevronDown, Hash } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { hasLabel, labelTag } from '@steady/task-sync/label'
import { labelMatches, labelMatchName, type LabelMatch } from '@steady/task-sync/list-filter'
import type { TaskLabel } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Segments } from '@/shared/ui/segments'

type LabelFilterProps = {
  /** The chosen labels, by their ids. */
  chosen: readonly string[]
  /** The label whose list is open: it is always chosen. */
  own?: string | null
  match: LabelMatch
  /** Every label of the space; without any there is no choice of them. */
  labels: readonly TaskLabel[]
  onToggle: (label: string) => void
  onMatch: (match: LabelMatch) => void
  /** As high as the choices beside it in «Отчёт». */
  large?: boolean
}

/** The labels of a filter with «Любая / Все»; the menu stays open while the user chooses several. */
export const LabelFilter = observer(function LabelFilter({
  chosen,
  own = null,
  match,
  labels,
  onToggle,
  onMatch,
  large = false,
}: LabelFilterProps) {
  if (labels.length === 0) return null
  const known = chosen.flatMap((id) => labels.filter((label) => label.id === id))
  const names = known.map(labelTag).join(', ')
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size={large ? 'sm' : 'xs'}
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
              checked={hasLabel(known, label.id)}
              disabled={label.id === own}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={() => onToggle(label.id)}
            >
              <span className="truncate">{labelTag(label)}</span>
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {chosen.length > 1 && (
        <Segments
          label="Условие меток"
          options={labelMatches.map((value) => ({ value, name: labelMatchName(value) }))}
          value={match}
          onChange={onMatch}
        />
      )}
    </>
  )
})
