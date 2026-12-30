import { observer } from 'mobx-react-lite'
import { repeatNote } from '@steady/stores/assistant'
import type { ProposedRepeat } from '@steady/task-sync'
import { repeatRows } from '@steady/task-sync/proposal'
import { useSpace } from '@/modules/space'
import { ProjectName } from './project-name'
import { ChangedRows } from './proposed-tools'

/** How a task repeats, «было → стало», and the day it is so from. */
export const RepeatBody = observer(function RepeatBody({ change }: { change: ProposedRepeat }) {
  const { title, project, before } = change
  const { today } = useSpace()
  const note = repeatNote(change)
  return (
    <>
      <div className="assistant-row">
        <div className="assistant-row-body">
          <span className="assistant-row-title">{title}</span>
          {before && (
            <div className="assistant-row-meta">
              <span>
                <ProjectName project={project} />
              </span>
            </div>
          )}
        </div>
      </div>
      <ChangedRows rows={repeatRows(change, today)} />
      {note !== null && <p className="assistant-note">{note}</p>}
    </>
  )
})
