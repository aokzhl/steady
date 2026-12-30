import { repeatNote } from '@steady/stores/assistant'
import { repeatRows } from '@steady/task-sync/proposal'
import { observer } from 'mobx-react-lite'
import { Text } from 'react-native'
import { useSpace } from '@/modules/space'
import { useColors } from '@/shared/ui/theme'
import { cardPadding } from '../card'
import { CardRow, RowMeta, RowProject, RowTitle } from './card-row'
import { ChangeCard, type ProposalCardProps } from './change-card'
import { ChangedRows } from './changed-rows'

/** «Повтор» or «Конец повтора»: the rule, «было → стало», and the day it is so from. */
export const RepeatCard = observer(function RepeatCard(props: ProposalCardProps) {
  const { change } = props.proposal
  const { today } = useSpace()
  const colors = useColors()
  if (change.kind !== 'repeat') return null
  const { title, project, before } = change
  const note = repeatNote(change)
  return (
    <ChangeCard {...props}>
      {() => (
        <>
          <CardRow>
            <RowTitle>{title}</RowTitle>
            {/* Another device has applied it: only the title is known. */}
            {before && (
              <RowMeta>
                <RowProject project={project} />
              </RowMeta>
            )}
          </CardRow>
          <ChangedRows rows={repeatRows(change, today)} />
          {note !== null && (
            <Text
              style={{
                paddingHorizontal: cardPadding,
                paddingBottom: 11,
                color: colors['muted-foreground'],
                fontSize: 12,
                lineHeight: 17,
              }}
            >
              {note}
            </Text>
          )}
        </>
      )}
    </ChangeCard>
  )
})
