import { useId } from 'react'
import { CircleAlert, Hash } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { CardStatus, Proposal, ProposedEntry } from '@steady/stores/assistant'
import type { CatalogAction, ProjectColor } from '@steady/task-sync'
import { projectColorName, projectColors } from '@steady/task-sync/project'
import {
  entryNote,
  givesColor,
  givesName,
  isNewEntity,
  isOfLabel,
  takenNames,
  takenProblem,
} from '@steady/task-sync/proposal'
import { ProjectDot } from '@/modules/projects'
import { useLabels } from '@/modules/space'
import { Checkbox } from '@/shared/ui/checkbox'
import { DropdownMenuItem } from '@/shared/ui/dropdown-menu'
import { Choice } from './proposed-tasks'
import { Turned } from './turned'

/** The title of a card of one change, its button and the result. */
export const catalogNames: Record<CatalogAction, [title: string, verb: string, done: string]> = {
  create_project: ['Новый проект', 'Создать', 'Создано'],
  rename_project: ['Название проекта', 'Переименовать', 'Переименовано'],
  recolor_project: ['Цвет проекта', 'Изменить', 'Изменено'],
  archive_project: ['Проект в архив', 'В архив', 'Убрано в архив'],
  restore_project: ['Проект из архива', 'Восстановить', 'Восстановлено'],
  create_label: ['Новая метка', 'Создать', 'Создано'],
  rename_label: ['Название метки', 'Переименовать', 'Переименовано'],
  delete_label: ['Удаление метки', 'Удалить', 'Удалено'],
}

/** For each change of the card the label that has its name already: until it is another one, nothing is applied. */
export function useTakenNames({ entries }: Proposal): readonly (string | null)[] {
  const labels = useLabels().offered
  return takenNames(
    entries.map(({ entry: { id, action }, name, isChosen, isOffered }) => ({
      ...{ id, action, name, isChosen: isChosen && isOffered },
    })),
    labels,
  )
}

type ProposedCatalogProps = {
  proposal: Proposal
  /** How the card shows it. */
  status: CardStatus
  /** See `useTakenNames`. */
  taken: readonly (string | null)[]
}

/** The changes of projects and labels: to correct while they wait, then the ones that were applied, or were not. */
export const ProposedCatalogRows = observer(function ProposedCatalogRows({
  proposal,
  status,
  taken,
}: ProposedCatalogProps) {
  const { entries, notes } = proposal
  const isOpen = status === 'pending'
  const isAnyChosen = entries.some(({ isChosen }) => isChosen)
  return entries.map(
    (item, index) =>
      // With nothing chosen a declined card still tells what was proposed.
      (isOpen || item.isChosen || !isAnyChosen) && (
        <EntryRow
          key={item.entry.index}
          item={item}
          isOpen={isOpen}
          isLeft={status !== 'applied'}
          isAlone={entries.length === 1}
          isAsked={notes.length > 0}
          taken={isOpen ? taken[index]! : null}
        />
      ),
  )
})

type EntryRowProps = {
  item: ProposedEntry
  /** Whether the person can choose and correct. */
  isOpen: boolean
  /** Whether what is in the way of it still matters. */
  isLeft: boolean
  /** Whether it is the only one: then the title of the card tells what it is. */
  isAlone: boolean
  /** Whether even the only one waits to be chosen, as after a note that may have asked for it. */
  isAsked: boolean
  taken: string | null
}

const EntryRow = observer(function EntryRow({
  item,
  isOpen,
  isLeft,
  isAlone,
  isAsked,
  taken,
}: EntryRowProps) {
  const { entry, isChosen, isOffered, name, change } = item
  const { action, before, problem } = entry
  const problemId = useId()
  const isLabel = isOfLabel(action)
  const isRenamed = givesName(action) && !isNewEntity(action)
  const isTaken = taken !== null && isChosen
  const wrong = isTaken ? takenProblem(taken) : isLeft ? problem : null
  const written =
    isOpen && isOffered && givesName(action) ? (
      <input
        className="assistant-row-title"
        aria-label="Название"
        aria-invalid={isTaken || undefined}
        aria-describedby={wrong === null ? undefined : problemId}
        maxLength={isLabel ? 100 : 200}
        value={name}
        onChange={(event) => change({ name: event.target.value })}
      />
    ) : (
      <span className="assistant-row-title">{name}</span>
    )
  const note = entryNote(entry)
  return (
    <li className="assistant-row" data-off={(isOpen && !(isChosen && isOffered)) || undefined}>
      {isOpen && (!isAlone || isAsked) && (
        <Checkbox
          checked={isChosen && isOffered}
          disabled={!isOffered}
          aria-label={`Включить «${name}»`}
          onCheckedChange={(chosen) => change({ isChosen: chosen === true })}
        />
      )}
      <div className="assistant-row-body">
        <div className="assistant-name">
          {isLabel ? <Hash aria-hidden /> : before && <ProjectDot project={before} />}
          {isRenamed && before ? <Turned was={before.name} now={written} /> : written}
        </div>
        {wrong === null ? (
          <div className="assistant-row-meta">
            {!isAlone && <span>{catalogNames[action][0]}</span>}
            {givesColor(action) && <ColorOf item={item} isOpen={isOpen && isOffered} />}
            {note !== null && <span>{note}</span>}
          </div>
        ) : (
          <p id={problemId} className="assistant-row-problem">
            <CircleAlert aria-hidden />
            {wrong}
          </p>
        )}
      </div>
    </li>
  )
})

/** The colour a project gets, which the person can correct. */
const ColorOf = observer(function ColorOf({
  item,
  isOpen,
}: Pick<EntryRowProps, 'item' | 'isOpen'>) {
  const { color, change } = item
  const { before } = item.entry
  const shown = <Swatch color={color} />
  const now = isOpen ? (
    <Choice label={'Цвет: ' + projectColorName(color)} shown={shown}>
      {projectColors.map((offered) => (
        <DropdownMenuItem key={offered ?? 'none'} onSelect={() => change({ color: offered })}>
          <Swatch color={offered} />
        </DropdownMenuItem>
      ))}
    </Choice>
  ) : (
    <span>{shown}</span>
  )
  return before ? <Turned was={<Swatch color={before.color} />} now={now} /> : now
})

const Swatch = ({ color }: { color: ProjectColor | null }) => (
  <>
    <ProjectDot project={{ color }} />
    {projectColorName(color)}
  </>
)
