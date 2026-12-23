import type { ReportPlace, SessionTool } from '@steady/task-sync'
import { noFilter, withLabel } from '@steady/task-sync/list-filter'
import { listHeading } from '@steady/task-sync/task-list'
import { reportProjectLabel } from '@steady/task-sync/time-report'
import { timeToolName } from '@steady/task-sync/time-results'
import { useState } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { LabelFilterSheet, LabelsChip, type Labels } from '@/modules/labels'
import { ProjectDot, type Projects } from '@/modules/projects'
import { Select } from '@/shared/ui/select'

const tools: readonly (SessionTool | null)[] = [null, 'pomodoro', 'stopwatch']
const toolLabel = (tool: SessionTool | null) => (tool ? timeToolName(tool) : 'Все инструменты')

/**
 * What the report counts: the tasks of one project, the archived ones too, the ones with the chosen labels,
 * and one tool. Every choice works at once. There is no chip «Метки» while there is no label to choose.
 */
export function ReportFilters({
  place,
  projects,
  labels,
  onChange,
}: {
  /** What of the chosen filters works. */
  place: ReportPlace
  projects: Projects
  labels: Labels
  onChange: (change: Partial<ReportPlace>) => void
}) {
  const [choosing, setChoosing] = useState(false)
  const { project, tool, match } = place
  // Beside another control the largest text would have room for a few letters.
  const alone = useWindowDimensions().fontScale > 1.6
  const all = projects.all ?? []
  const byLabels = !!labels.all?.length
  // The last label was deleted: the sheet does not come back with the next one.
  if (choosing && !byLabels) setChoosing(false)
  const filter = { ...noFilter, labels: place.labels, match }
  // As the list of all the tasks names them: «#дизайн или #важное».
  const [words = null] = listHeading('all', filter, { labels: labels.all ?? [] }).narrowed
  return (
    <>
      <View style={alone ? { width: '100%' } : { flexGrow: 1, flexBasis: 132, maxWidth: 260 }}>
        <Select
          label="Проект отчёта"
          hint="Открывает список проектов"
          value={project}
          valueText={reportProjectLabel(project, all)}
          choices={[
            { value: null, label: reportProjectLabel(null, all) },
            { value: 'inbox', label: reportProjectLabel('inbox', all) },
            ...all.map(({ id, color }) => ({
              value: id,
              label: reportProjectLabel(id, all),
              icon: <ProjectDot color={color} />,
            })),
          ]}
          menuWidth={240}
          testID="report-project"
          onChange={(next) => onChange({ project: next })}
        />
      </View>
      {byLabels && <LabelsChip chosen={words} onPress={() => setChoosing(true)} />}
      <View style={alone ? { width: '100%' } : { flexGrow: 1, flexBasis: 176, maxWidth: 260 }}>
        <Select
          label="Инструмент отчёта"
          hint="Открывает список инструментов"
          value={tool}
          valueText={toolLabel(tool)}
          choices={tools.map((each) => ({ value: each, label: toolLabel(each) }))}
          testID="report-tool"
          onChange={(next) => onChange({ tool: next })}
        />
      </View>
      {choosing && (
        <LabelFilterSheet
          labels={labels}
          chosen={place.labels}
          own={null}
          match={match}
          onToggle={(label) => onChange({ labels: withLabel(filter, label).labels })}
          onMatch={(next) => onChange({ match: next })}
          onClose={() => setChoosing(false)}
        />
      )}
    </>
  )
}
