import { BarChart3 } from 'lucide-react'
import { projectWeek, projectWeekLabel } from '@steady/task-sync/time-report'
import { Button } from '@/shared/ui/button'
import { useReport } from '../model/report'

type ProjectWeekProps = {
  scope: string
  opening: number
  /** The id of the project. */
  project: string
  today: string
  /** Opens «Отчёт» with this week of the project. */
  onOpen: () => void
}

/** «За неделю: 2 ч 15 мин · 3 полных помодоро» over the list of a project, live, with the way to «Отчёт». */
export const ProjectWeek = ({ scope, opening, project, today, onOpen }: ProjectWeekProps) => {
  const { report, reading, failed } = useReport({ scope, opening }, projectWeek(project, today))
  const week = report && !reading ? projectWeekLabel(report) : '\u00a0'
  return (
    <div className="project-week">
      {/* The place stays while it is read, without the time of the project before. */}
      <span>{failed ? 'Не удалось прочитать время' : week}</span>
      <Button type="button" variant="ghost" size="xs" onClick={onOpen}>
        <BarChart3 /> Открыть в отчёте
      </Button>
    </div>
  )
}
