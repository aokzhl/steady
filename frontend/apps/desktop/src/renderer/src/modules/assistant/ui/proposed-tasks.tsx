import type { ReactNode } from 'react'
import { ChevronDown, Repeat } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Proposal, ProposalStatus, ProposedItem } from '@steady/stores/assistant'
import { projectLabel } from '@steady/task-sync/project'
import { proposedDayLabel, proposedDays, repeatWords } from '@steady/task-sync/proposal'
import { ProjectDot } from '@/modules/projects'
import { useLabels, useProjects, useSpace } from '@/modules/space'
import { Badge } from '@/shared/ui/badge'
import { Checkbox } from '@/shared/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'

const inbox = 'Входящие'

type ProposedTasksProps = {
  proposal: Proposal
  /** How the card shows it. */
  status: ProposalStatus
}

/** The tasks of a Proposal: to correct while it waits, then what was created, or what was not. */
export const ProposedTasks = observer(function ProposedTasks({
  proposal,
  status,
}: ProposedTasksProps) {
  const { items, created } = proposal
  if (status === 'pending')
    return items.map((item, index) => <EditedTask key={index} item={item} />)
  if (status === 'applied')
    return created.map(({ subtasks, ...task }) => (
      <TaskRow key={task.id} {...task} subtasks={subtasks.map(({ title }) => title)} />
    ))
  return items.map((item, index) => item.isChosen && <TaskRow key={index} {...item.value} />)
})

const EditedTask = observer(function EditedTask({ item }: { item: ProposedItem }) {
  const { today } = useSpace()
  const projects = useProjects()
  const { value, change } = item
  const { title, repeat } = value
  const day = proposedDayLabel(value, today)
  const project = projects.find(value.project)
  const projectName = project ? projectLabel(project) : inbox
  return (
    <li className="assistant-row" data-off={!item.isChosen || undefined}>
      <Checkbox
        checked={item.isChosen}
        aria-label={`Включить «${title}»`}
        onCheckedChange={(isChosen) => change({ isChosen: isChosen === true })}
      />
      <div className="assistant-row-body">
        <input
          className="assistant-row-title"
          aria-label="Название"
          maxLength={500}
          value={title}
          onChange={(event) => change({ title: event.target.value })}
        />
        <div className="assistant-row-meta">
          <Choice label={'День: ' + day} shown={day}>
            {proposedDays(repeat, today).map((offered) => (
              <DropdownMenuItem key={offered.label} onSelect={() => change({ day: offered.day })}>
                {offered.label}
              </DropdownMenuItem>
            ))}
          </Choice>
          <RepeatOf repeat={repeat} />
          <Choice
            label={'Проект: ' + projectName}
            shown={
              <>
                <ProjectDot project={project} />
                {projectName}
              </>
            }
          >
            <DropdownMenuItem onSelect={() => change({ project: null })}>
              <ProjectDot project={null} /> {inbox}
            </DropdownMenuItem>
            {projects.offered.map((offered) => (
              <DropdownMenuItem key={offered.id} onSelect={() => change({ project: offered.id })}>
                <ProjectDot project={offered} />
                <span className="truncate">{offered.name}</span>
              </DropdownMenuItem>
            ))}
          </Choice>
          <LabelsOf labels={value.labels} />
        </div>
        <Subtasks titles={value.subtasks} />
      </div>
    </li>
  )
})

const TaskRow = observer(function TaskRow(task: ProposedItem['value']) {
  const { today } = useSpace()
  const project = useProjects().find(task.project)
  return (
    <li className="assistant-row">
      <div className="assistant-row-body">
        <span className="assistant-row-title">{task.title}</span>
        <div className="assistant-row-meta">
          <span>{proposedDayLabel(task, today)}</span>
          <RepeatOf repeat={task.repeat} />
          <span>
            <ProjectDot project={project} />
            {project ? projectLabel(project) : inbox}
          </span>
          <LabelsOf labels={task.labels} />
        </div>
        <Subtasks titles={task.subtasks} />
      </div>
    </li>
  )
})

type ChoiceProps = {
  /** What it is and what is chosen, for a screen reader. */
  label: string
  shown: ReactNode
  children: ReactNode
}

/** A value in the line of a task that a menu changes. */
const Choice = ({ label, shown, children }: ChoiceProps) => (
  <DropdownMenu>
    <DropdownMenuTrigger className="assistant-pick" aria-label={label}>
      {shown}
      <ChevronDown aria-hidden />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start">{children}</DropdownMenuContent>
  </DropdownMenu>
)

const RepeatOf = ({ repeat }: Pick<ProposedItem['value'], 'repeat'>) =>
  repeat && (
    <span>
      <Repeat aria-hidden />
      {repeatWords(repeat)}
    </span>
  )

const LabelsOf = observer(function LabelsOf({ labels }: Pick<ProposedItem['value'], 'labels'>) {
  const known = useLabels().data ?? []
  return known
    .filter(({ id }) => labels.includes(id))
    .map(({ id, name }) => (
      <Badge key={id} variant="secondary" className="task-label">
        <span className="truncate">{name}</span>
      </Badge>
    ))
})

const Subtasks = ({ titles }: { titles: readonly string[] }) =>
  titles.length > 0 && (
    <ul className="assistant-row-children">
      {titles.map((title, index) => (
        <li key={index}>{title}</li>
      ))}
    </ul>
  )
