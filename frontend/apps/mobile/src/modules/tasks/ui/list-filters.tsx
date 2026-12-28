import { foundLabel, listHeading } from '@steady/task-sync/task-list'
import {
  chosenLabels,
  filtersOf,
  listLabel,
  mainPeriods,
  morePeriods,
  periodLabel,
  withLabel,
  type Period,
} from '@steady/task-sync/list-filter'
import { firstView } from '@steady/task-sync/view-state'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import { observer } from 'mobx-react-lite'
import { useRef, useState } from 'react'
import { ScrollView, Text, View, type HostInstance } from 'react-native'
import { LabelFilterSheet, LabelsChip } from '@/modules/labels'
import { Menu, MenuChoice, useMenuAnchor } from '@/shared/ui/menu'
import { Segment, Segments } from '@/shared/ui/segments'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import type { ListRows } from '../model/list-rows'

/** «Ещё ▾» with the periods that seldom are chosen; it bears the name of the one that is. */
function MorePeriods({ period, onChange }: { period: Period; onChange: (period: Period) => void }) {
  const colors = useColors()
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const chosen = morePeriods.includes(period)
  return (
    <>
      <Segment
        ref={trigger}
        label={chosen ? periodLabel(period) : 'Ещё'}
        accessibilityLabel={chosen ? 'Ещё периоды: ' + periodLabel(period) : 'Ещё периоды'}
        chosen={chosen}
        expanded={menu.open}
        icon={<ChevronDown size={12} color={colors['muted-foreground']} />}
        testID="more-periods"
        onPress={menu.show}
      />
      {menu.open && (
        <Menu anchor={menu.anchor} label="Ещё периоды" width={208} onClose={menu.close}>
          {morePeriods.map((value) => (
            <MenuChoice
              key={value}
              label={periodLabel(value)}
              icon={null}
              selected={value === period}
              onPress={() => {
                menu.close()
                if (value !== period) onChange(value)
              }}
            />
          ))}
        </Menu>
      )}
    </>
  )
}

/**
 * What narrows the open list: the periods of a project or a label and the chip «Метки», in a row that
 * scrolls, and the number of the found tasks. Nothing where a list has no filters, see `filtersOf`,
 * and no chip while there is no label to choose.
 */
export const ListFilters = observer(function ListFilters({ shown }: { shown: ListRows }) {
  const { list, stores } = shown
  const { working, project } = shown.space
  /** As the user chose it, also what does not work here. */
  const { filter } = stores.place.view ?? firstView
  const { narrow } = stores.place
  const colors = useColors()
  const [choosing, setChoosing] = useState(false)
  const labels = stores.labels.data ?? []
  const offered = filtersOf(list, project)
  const byLabels = offered.labels && labels.length > 0
  // The last label was deleted: the sheet does not come back with the next one.
  if (choosing && !byLabels) setChoosing(false)
  if (!offered.periods && !byLabels) return null
  const own = listLabel(list)
  const chosen = chosenLabels(list, working)
  // The heading joins the labels with «и» or «или»: a list without a period names nothing else.
  const heading = listHeading(own === null ? 'all' : list, working, { labels })
  const words = own === null ? (heading.narrowed[0] ?? null) : heading.title
  const { found } = shown
  const count = found !== null && (
    <Text
      accessibilityLiveRegion="polite"
      testID="found-count"
      style={{
        marginLeft: 'auto',
        color: colors['muted-foreground'],
        fontSize: typography.label.size - 1,
      }}
    >
      {foundLabel(found, stores.tasks.hasMore)}
    </Text>
  )
  // A long row scrolls out under the edges of the screen, past the margins of the list.
  const bleed = offered.periods ? spacing['space-4'] + spacing['space-1'] : 0
  return (
    <View style={{ marginTop: -spacing['space-2'], paddingHorizontal: spacing['space-1'] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-2'] }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel="Фильтры списка"
          testID="list-filters"
          style={{ flexGrow: 0, flexShrink: 1, marginHorizontal: -bleed }}
          contentContainerStyle={{
            alignItems: 'center',
            gap: spacing['space-2'],
            paddingHorizontal: bleed,
          }}
        >
          {offered.periods && (
            <Segments
              label="Период"
              options={mainPeriods.map((value) => ({ value, name: periodLabel(value) }))}
              value={working.period}
              testID="period"
              onChange={(period) => narrow({ ...filter, period })}
            >
              <MorePeriods
                period={working.period}
                onChange={(period) => narrow({ ...filter, period })}
              />
            </Segments>
          )}
          {byLabels && <LabelsChip chosen={words} onPress={() => setChoosing(true)} />}
        </ScrollView>
        {!offered.periods && count}
      </View>
      {offered.periods && count}
      {choosing && (
        <LabelFilterSheet
          labels={labels}
          chosen={chosen}
          own={own}
          match={working.match}
          onToggle={(label) => narrow(withLabel(filter, label))}
          onMatch={(match) => narrow({ ...filter, match })}
          onClose={() => setChoosing(false)}
        />
      )}
    </View>
  )
})
