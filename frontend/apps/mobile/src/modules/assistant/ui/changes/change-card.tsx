import {
  cancelledWords,
  cardAside,
  cardNames,
  cardProblem,
  cardSize,
  isDangerous,
  knowsBefore,
  notesWarning,
  type CardStatus,
  type Proposal,
} from '@steady/stores/assistant'
import Check from 'lucide-react-native/icons/check'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import Trash2 from 'lucide-react-native/icons/trash-2'
import { observer } from 'mobx-react-lite'
import type { PropsWithChildren, ReactNode } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { spacing, useColors } from '@/shared/ui/theme'
import { largeLetters, largestHeading, said, told } from '../chat-text'
import { cardPadding } from './card-row'

export type ProposalCardProps = {
  proposal: Proposal
  /** Without the consent it only shows what was proposed and decided. */
  isReadOnly: boolean
}

/** How a card stands where its decision alone does not tell, as one of a time tool goes by its session. */
export type Standing = {
  status: CardStatus
  /** Why it is out of date; null for any other status. */
  staleness: string | null
  canUndo: boolean
}

type ChangeCardProps = ProposalCardProps & {
  standing?: Standing
  /** Whether something in the rows is in the way of all of it, as a name that is taken. */
  isBlocked?: boolean
  /** What stands in the place of the button that applies; null for nothing. */
  instead?: ReactNode
  /** Applies it, where something has to be asked first. */
  onApply?: () => void
  /** What it changes, by how the card stands: the user corrects it only while it is `pending`. */
  children: (status: CardStatus) => ReactNode
}

/**
 * The card of any Proposal: its title, the warning about the notes the model has read, and under what it changes
 * the decision with why it could not be carried out.
 */
export const ChangeCard = observer(function ChangeCard({
  proposal,
  isReadOnly,
  standing,
  isBlocked = false,
  instead,
  onApply = proposal.apply,
  children,
}: ChangeCardProps) {
  const { change, chosen, notes, problem } = proposal
  const colors = useColors()
  const { status: own, staleness } = proposal
  const now = standing ?? { status: own, staleness, canUndo: knowsBefore(change) }
  // Nobody can decide about it now, so it changes nothing.
  const status = isReadOnly && proposal.isUndecided ? 'cancelled' : now.status
  const [title, verb, done] = cardNames(change)
  const size = cardSize(proposal)
  const locked = status === 'pending' ? cardProblem(change) : null
  const aside = cardAside(change)
  const deletes = isDangerous(change)
  return (
    <View
      testID="proposal"
      style={{
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colors.input,
        borderRadius: 12,
        backgroundColor: colors.card,
        opacity: status === 'cancelled' ? 0.62 : 1,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 7,
          paddingTop: 10,
          paddingBottom: spacing['space-1'],
          paddingHorizontal: cardPadding,
        }}
      >
        {deletes && <Trash2 size={14} color={colors.destructive} />}
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={largestHeading}
          style={{ ...said, flexShrink: 1, color: colors.foreground, fontWeight: '600' }}
        >
          {title}
        </Text>
        {size !== null && (
          <Text
            numberOfLines={1}
            style={{ ...told, flexShrink: 1, color: colors['muted-foreground'], fontSize: 12 }}
          >
            {size}
          </Text>
        )}
      </View>
      {status === 'pending' && notes.length > 0 && <Warning>{notesWarning(notes)}</Warning>}
      {children(status)}
      {locked !== null && <Refusal>{locked}</Refusal>}
      {problem !== null && (status !== 'stale' || staleness !== null) && (
        <Refusal>{problem}</Refusal>
      )}
      {status === 'pending' && (
        <Footer>
          {instead === undefined ? (
            <Action
              label={verb + (chosen.length > 1 ? ' ' + chosen.length : '')}
              variant={deletes ? 'danger' : 'filled'}
              centered
              disabled={!proposal.canApply || isBlocked}
              testID="apply-proposal"
              onPress={() => onApply()}
            />
          ) : (
            instead
          )}
          <Action
            label="Не надо"
            variant="text"
            centered
            testID="decline-proposal"
            onPress={proposal.decline}
          />
          {aside !== null && (
            <Text style={{ ...told, color: colors['muted-foreground'], fontSize: 12 }}>
              {aside}
            </Text>
          )}
        </Footer>
      )}
      {status === 'applied' && (
        <Footer>
          <Check size={14} color={colors['project-personal']} />
          <Text style={{ ...told, flexShrink: 1, color: colors.foreground }}>
            {size === null ? done : `${done}: ${proposal.appliedCount}`}
          </Text>
          {!isReadOnly && now.canUndo && (
            <View style={{ marginLeft: 'auto' }}>
              <Action
                label="Отменить"
                variant="text"
                centered
                testID="undo-proposal"
                onPress={proposal.undo}
              />
            </View>
          )}
        </Footer>
      )}
      {status === 'stale' && (
        <Stale staleness={now.staleness}>
          {staleness !== null && (
            <Action
              label="Обновить"
              variant="secondary"
              centered
              testID="refresh-proposal"
              onPress={proposal.refresh}
            />
          )}
        </Stale>
      )}
      {status === 'cancelled' && (
        <Footer>
          <Text style={{ ...told, flexShrink: 1, color: colors['muted-foreground'] }}>
            {cancelledWords(proposal)}
          </Text>
        </Footer>
      )}
    </View>
  )
})

/** The decision, or the buttons for it, which go to the next line when large letters leave them no room. */
const Footer = ({ children }: PropsWithChildren) => (
  <View
    style={{
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 9,
      paddingHorizontal: cardPadding - 1,
      borderTopWidth: 1,
      borderTopColor: useColors().border,
    }}
  >
    {children}
  </View>
)

type StaleProps = PropsWithChildren<{ staleness: string | null }>

const Stale = ({ staleness, children }: StaleProps) => {
  const colors = useColors()
  // Beside the button large letters would have room for a few in a line.
  const isLarge = useWindowDimensions().fontScale > largeLetters
  return (
    <Footer>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          ...(isLarge ? { width: '100%' } : { flex: 1 }),
        }}
      >
        <CircleAlert size={14} color={colors['priority-medium']} />
        <Text style={{ ...told, flex: 1, color: colors.foreground }}>{staleness}</Text>
      </View>
      {children}
    </Footer>
  )
}

/** What the user has to know before the decision, on a surface of its own. */
export const Warning = ({ children }: { children: string }) => {
  const colors = useColors()
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: spacing['space-2'],
        marginTop: 6,
        marginBottom: spacing['space-1'],
        marginHorizontal: cardPadding - 1,
        paddingVertical: spacing['space-2'],
        paddingHorizontal: 10,
        borderRadius: 8,
        backgroundColor: colors['priority-medium'] + '26',
      }}
    >
      <CircleAlert size={15} color={colors['priority-medium']} style={{ marginTop: 1 }} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 12, lineHeight: 17 }}>
        {children}
      </Text>
    </View>
  )
}

/** Why the change cannot be applied, or was not carried out. */
const Refusal = ({ children }: { children: string }) => {
  const colors = useColors()
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: 'row',
        gap: 7,
        paddingHorizontal: cardPadding,
        paddingBottom: 10,
      }}
    >
      <CircleAlert size={14} color={colors.destructive} style={{ marginTop: 2 }} />
      <Text style={{ ...told, flex: 1, color: colors.foreground }}>{children}</Text>
    </View>
  )
}
