import {
  catalogNames,
  takenInCard,
  type CardStatus,
  type Proposal,
  type ProposedEntry,
} from '@steady/stores/assistant'
import type { ProjectColor } from '@steady/task-sync'
import { projectColorName } from '@steady/task-sync/project'
import {
  entryNote,
  givesColor,
  givesName,
  isNewEntity,
  isOfLabel,
  takenProblem,
} from '@steady/task-sync/proposal'
import ArrowRight from 'lucide-react-native/icons/arrow-right'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import Hash from 'lucide-react-native/icons/hash'
import { observer } from 'mobx-react-lite'
import type { PropsWithChildren, ReactNode } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { ColorPick, ProjectDot } from '@/modules/projects'
import { useLabels } from '@/modules/space'
import { useColors } from '@/shared/ui/theme'
import { said } from '../chat-text'
import { CardRow, RowMeta, RowTitle, RowValue, titleRoom, titleStyle, TypedTitle } from './card-row'
import { ChangeCard, type ProposalCardProps } from './change-card'

/** Changes of projects and labels: to correct while they wait, then the ones that were applied, or were not. */
export const CatalogCard = observer(function CatalogCard(props: ProposalCardProps) {
  const { proposal } = props
  const { entries } = proposal
  const taken = takenInCard(proposal, useLabels().offered)
  const isTaken = entries.some(({ isChosen }, index) => isChosen && taken[index] !== null)
  return (
    <ChangeCard {...props} isBlocked={isTaken}>
      {(status) =>
        entries.map(
          (item, index) =>
            isShown(proposal, item, status) && (
              <Entry
                key={item.entry.index}
                item={item}
                status={status}
                taken={taken[index]!}
                isAlone={entries.length === 1}
                isAsked={proposal.notes.length > 0}
              />
            ),
        )
      }
    </ChangeCard>
  )
})

/** Whether the card has the change: once applied, only what could be; not applied, what was chosen. */
function isShown({ entries }: Proposal, item: ProposedEntry, status: CardStatus) {
  if (status === 'pending') return true
  if (status === 'applied') return item.isChosen && item.isOffered
  // With nothing chosen a declined card still tells what was proposed.
  return item.isChosen || !entries.some(({ isChosen }) => isChosen)
}

type EntryProps = {
  item: ProposedEntry
  /** How the card shows it. */
  status: CardStatus
  /** The label that has its name already. */
  taken: string | null
  /** Whether it is the only one: then the title of the card tells what it is. */
  isAlone: boolean
  /** Whether even the only one waits to be chosen, as after a note that may have asked for it. */
  isAsked: boolean
}

const Entry = observer(function Entry({ item, status, taken, isAlone, isAsked }: EntryProps) {
  const { entry, isChosen, isOffered, name, change } = item
  const { action, before } = entry
  const isOpen = status === 'pending'
  const isLabel = isOfLabel(action)
  const isTyped = isOpen && isOffered && givesName(action)
  const isTaken = isOpen && taken !== null && isChosen
  const problem = isTaken ? takenProblem(taken) : status === 'applied' ? null : entry.problem
  const chosen = {
    ...{ isChosen, title: name, disabled: !isOffered },
    onChange: (isChosen: boolean) => change({ isChosen }),
  }
  const note = entryNote(entry)
  const color = givesColor(action)
  return (
    <CardRow chosen={isOpen && (!isAlone || isAsked) ? chosen : null}>
      <Name
        mark={isLabel ? <LabelMark /> : before && <ProjectDot color={before.color} />}
        was={givesName(action) && !isNewEntity(action) ? before?.name : undefined}
      >
        {isTyped ? (
          <TypedTitle
            value={name}
            maxLength={isLabel ? 100 : 200}
            onChange={(name) => change({ name })}
          />
        ) : (
          <RowTitle>{name}</RowTitle>
        )}
      </Name>
      {problem !== null ? (
        <RowProblem>{problem}</RowProblem>
      ) : (
        (!isAlone || color || note !== null) && (
          <RowMeta picked={isTyped}>
            {!isAlone && <RowValue>{catalogNames[action][0]}</RowValue>}
            {color && <Color item={item} isOpen={isOpen && isOffered} />}
            {note !== null && <RowValue>{note}</RowValue>}
          </RowMeta>
        )
      )}
    </CardRow>
  )
})

const LabelMark = () => <Hash size={14} color={useColors()['muted-foreground']} />

type NameProps = PropsWithChildren<{
  /** What it is of, before its name. */
  mark: ReactNode
  /** The name it has now, where it gets another one. */
  was: string | undefined
}>

/** The name of a project or a label, «было → стало» where it changes; the new one goes to the next line for room. */
const Name = ({ mark, was, children }: NameProps) => {
  const colors = useColors()
  // Beside the first line, however large.
  const line = said.lineHeight * useWindowDimensions().fontScale
  const besideLine = { height: line, marginTop: titleRoom, justifyContent: 'center' as const }
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {mark && <View style={besideLine}>{mark}</View>}
      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: 7 }}>
        {was !== undefined && (
          <>
            <Text
              style={{
                ...titleStyle,
                flexShrink: 1,
                paddingTop: titleRoom,
                color: colors['muted-foreground'],
                textDecorationLine: 'line-through',
              }}
            >
              {was}
            </Text>
            <View style={besideLine}>
              <ArrowRight size={14} color={colors['muted-foreground']} />
            </View>
          </>
        )}
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: line * 6 }}>{children}</View>
      </View>
    </View>
  )
}

type ColorProps = {
  item: ProposedEntry
  /** Whether the user can correct it. */
  isOpen: boolean
}

/** The colour a project gets, after the one it has. */
const Color = observer(function Color({ item, isOpen }: ColorProps) {
  const { color, change } = item
  const { before } = item.entry
  const muted = useColors()['muted-foreground']
  return (
    <>
      {before && (
        <>
          <Swatch color={before.color} goes />
          <ArrowRight size={13} color={muted} />
        </>
      )}
      {isOpen ? (
        <ColorPick value={color} onChange={(color) => change({ color })} />
      ) : (
        <Swatch color={color} />
      )}
    </>
  )
})

const Swatch = ({ color, goes = false }: { color: ProjectColor | null; goes?: boolean }) => (
  <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
    <ProjectDot color={color} />
    <RowValue goes={goes}>{projectColorName(color)}</RowValue>
  </View>
)

/** Why nothing can be done with a change, or not until it is corrected. */
const RowProblem = ({ children }: { children: string }) => {
  const colors = useColors()
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: 5, marginTop: 3 }}>
      <CircleAlert size={12} color={colors['priority-medium']} style={{ marginTop: 3 }} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 12, lineHeight: 17 }}>
        {children}
      </Text>
    </View>
  )
}
