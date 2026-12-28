import type { SearchResult } from '@steady/task-sync'
import { pathLabel } from '@steady/task-sync/subtask'
import {
  emptySearchText,
  moreResultsLabel,
  searchEverywhere,
  searchHeading,
} from '@steady/task-sync/task-search'
import { projectLabel } from '@steady/task-sync/project'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import SearchIcon from 'lucide-react-native/icons/search'
import X from 'lucide-react-native/icons/x'
import { observer } from 'mobx-react-lite'
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Keyboard, Pressable, ScrollView, Text, View, type TextInputInstance } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ProjectDot } from '@/modules/projects'
import { useKeyboardShown } from '@/shared/lib/keyboard-shown'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { useComing } from '@/shared/ui/coming'
import { IconButton } from '@/shared/ui/icon-button'
import { Input } from '@/shared/ui/input'
import { spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'
import { searchApi } from '../api/search-api'
import { FoundTasks, type SearchPlace, type ShownResults } from '../model/found-tasks'
import { Window } from '@/shared/ui/window'

const placeholder = 'Найти задачу…'

/** A found task, a subtask after the title of its task, which gives way to the one of the subtask. */
const ResultRow = ({ result, onPress }: { result: SearchResult; onPress: () => void }) => {
  const colors = useColors()
  const { item } = result
  const { title, parent, project, completed, skipped } = item
  const text = { fontSize: typography.body.size + 1, lineHeight: 21 }
  const own = {
    ...text,
    color: completed || skipped ? colors['muted-foreground'] : colors.foreground,
    textDecorationLine: completed ? 'line-through' : 'none',
  } as const
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        pathLabel(item),
        completed ? 'выполнено' : skipped ? 'пропущено' : null,
        project && projectLabel(project),
      ]
        .filter((part) => part !== null)
        .join(', ')}
      accessibilityHint={`Открывает детали ${parent ? 'подзадачи' : 'задачи'}`}
      testID="search-result"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingVertical: spacing['space-2'],
        paddingHorizontal: spacing['space-2'],
        borderRadius: 10,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      <ProjectDot color={project?.color ?? null} inbox={project === null} />
      {parent && (
        <>
          <Text
            numberOfLines={1}
            style={{ ...text, flexShrink: 1, color: colors['muted-foreground'] }}
          >
            {parent.title}
          </Text>
          <ChevronRight size={12} color={colors['muted-foreground']} />
        </>
      )}
      <Text
        numberOfLines={2}
        // The title of the subtask itself takes the room it needs first.
        style={{ ...own, flexShrink: parent ? 0 : 1, maxWidth: parent ? '70%' : '100%' }}
      >
        {title}
      </Text>
    </Pressable>
  )
}

/** The results under their heading; typing draws them anew only once they are other ones. */
const Results = memo(function Results({
  shown,
  onChoose,
}: {
  shown: ShownResults
  onChoose: (result: SearchResult) => void
}) {
  const colors = useColors()
  const more = moreResultsLabel(shown)
  const small = { color: colors['muted-foreground'], fontSize: typography.label.size - 1 }
  return (
    <View accessibilityLabel="Результаты поиска">
      <Text
        accessibilityRole="header"
        style={{
          ...small,
          paddingVertical: spacing['space-2'],
          paddingHorizontal: spacing['space-2'],
          fontWeight: '500',
        }}
      >
        {searchHeading(shown.everywhere)}
      </Text>
      {shown.results.map((result) => (
        <ResultRow key={result.item.id} result={result} onPress={() => onChoose(result)} />
      ))}
      {more !== null && <Text style={{ ...small, padding: spacing['space-2'] }}>{more}</Text>}
    </View>
  )
})

/** What stands in the middle of the screen without results. */
const Message = ({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string | null
  children?: ReactNode
}) => {
  const colors = useColors()
  return (
    <View
      style={{
        alignItems: 'center',
        gap: spacing['space-1'],
        paddingVertical: spacing['space-8'],
        paddingHorizontal: spacing['space-4'],
      }}
    >
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: colors.foreground, fontSize: typography.body.size, textAlign: 'center' }}
      >
        {title}
      </Text>
      {hint && (
        <Text
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.label.size - 1,
            lineHeight: typography.label.lineHeight,
            textAlign: 'center',
          }}
        >
          {hint}
        </Text>
      )}
      {children}
    </View>
  )
}

type SearchProps = {
  owner: string
  place: SearchPlace
  /** Counts the openings of the file: each is asked anew. */
  opening: number
  /** Whether the space has no task but deleted ones. */
  storageEmpty: boolean
  /** What to tell instead of an empty result while the tasks of an account are still to come. */
  loading: string | null
  /** The user chose a result; the search closes with it. */
  onChoose: (result: SearchResult) => void
  onClose: () => void
}

/**
 * The search over the whole screen (M8 (#136)): first through the open list, `place`, and with
 * «Искать во всех задачах» through every task. It changes nothing; «Отмена» and the system back
 * leave everything as it was.
 */
export const SearchScreen = (props: SearchProps) => (
  <Window onRequestClose={props.onClose}>
    <OpenSearch {...props} />
  </Window>
)

const OpenSearch = observer(function OpenSearch({
  owner,
  place,
  opening,
  storageEmpty,
  loading,
  onChoose,
  onClose,
}: SearchProps) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const field = useRef<TextInputInstance>(null)
  const [found] = useState(() => new FoundTasks(searchApi(owner), place))
  const { list, filter, today } = place
  useEffect(() => found.lookIn({ list, filter, today }), [found, list, filter, today])
  useEffect(() => found.watch(), [found, opening])
  const { query, isEverywhere, shown } = found
  const keyboardShown = useKeyboardShown()
  const coming = useComing({ fades: true })
  const seen = useAnimatedStyle(() => ({ opacity: coming.shown.get() }))
  const rows = useMovingRows()
  /** A second tap on a result, before the screen is gone, chooses nothing more. */
  const chosen = useRef(false)
  const latest = useRef(onChoose)
  useEffect(() => {
    latest.current = onChoose
  })
  const choose = useCallback(
    (result: SearchResult) => {
      if (chosen.current || !rows.still()) return
      chosen.current = true
      Keyboard.dismiss()
      latest.current(result)
    },
    [rows],
  )
  const empty =
    loading === null
      ? emptySearchText({
          list,
          // Until the wider search has answered it is still the narrow one that found nothing.
          everywhere: shown?.everywhere ?? isEverywhere,
          storageEmpty,
        })
      : { title: loading, hint: null }
  return (
    <Animated.View style={[{ flex: 1, backgroundColor: colors.background }, seen]}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View
          testID="search"
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{ flex: 1, paddingTop: insets.top }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-1'],
              paddingLeft: Math.max(insets.left, spacing['space-4']),
              paddingRight: Math.max(insets.right, spacing['space-1']),
              paddingVertical: spacing['space-1'],
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
            }}
          >
            <SearchIcon size={16} color={colors['muted-foreground']} />
            <Input
              ref={field}
              accessibilityLabel="Поиск задач"
              accessibilityHint="Ищет в названиях и заметках"
              testID="search-query"
              autoFocus
              autoCorrect={false}
              returnKeyType="search"
              // The results are there already.
              submitBehavior="blurAndSubmit"
              placeholder={placeholder}
              placeholderTextColor={colors['muted-foreground']}
              value={query}
              onChangeText={found.type}
              style={{
                flex: 1,
                minHeight: touchTarget,
                paddingVertical: spacing['space-2'],
                paddingHorizontal: spacing['space-1'],
                color: colors.foreground,
                fontSize: 16,
                letterSpacing: 0,
              }}
            />
            {query !== '' && (
              <IconButton
                label="Очистить запрос"
                icon={X}
                subtle
                testID="clear-search"
                onPress={() => {
                  found.type('')
                  field.current?.focus()
                }}
              />
            )}
            <Action
              label="Отмена"
              variant="text"
              centered
              testID="close-search"
              onPress={onClose}
            />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingVertical: spacing['space-1'],
              paddingLeft: Math.max(insets.left, spacing['space-2']),
              paddingRight: Math.max(insets.right, spacing['space-2']),
            }}
          >
            {found.isFailed ? (
              <View style={{ gap: spacing['space-3'], padding: spacing['space-4'] }}>
                <Alert>Не удалось найти задачи. Повторите попытку.</Alert>
                <Action
                  label="Повторить"
                  variant="secondary"
                  testID="retry-search"
                  onPress={found.retry}
                />
              </View>
            ) : shown === null ? null : shown.results.length > 0 ? (
              <Results shown={shown} onChoose={choose} />
            ) : (
              <Message {...empty} />
            )}
          </ScrollView>
          {!isEverywhere && (
            <Pressable
              accessibilityRole="button"
              testID="search-everywhere"
              onPress={() => {
                found.widen()
                // A result may come to the place of this button.
                rows.moved()
              }}
              style={({ pressed }) => ({
                minHeight: touchTarget + spacing['space-1'],
                justifyContent: 'center',
                paddingHorizontal: spacing['space-5'],
                paddingVertical: spacing['space-2'],
                borderTopWidth: 1,
                borderTopColor: colors.border,
                backgroundColor: pressed ? colors.accent : colors.background,
              })}
            >
              <Text
                style={{
                  color: colors.foreground,
                  fontSize: typography.body.size + 1,
                  fontWeight: '500',
                }}
              >
                {searchEverywhere}
              </Text>
            </Pressable>
          )}
          <View style={{ height: keyboardShown ? 0 : insets.bottom }} />
        </View>
      </KeyboardAvoidingView>
    </Animated.View>
  )
})
