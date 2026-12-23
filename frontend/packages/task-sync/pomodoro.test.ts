import { describe, expect, test } from 'vitest'

import { activeSecondsOf, type FinishedSession } from './model/time-results.ts'
import {
  afterRestart,
  adjustedTime,
  applyCommand,
  canAdjust,
  cycleResetLabel,
  defaultPlan,
  planLabel,
  sessionActions,
  sessionBusyProblem,
  sessionStatus,
  sessionTime,
  shownSession,
  stageEnds,
  type PomodoroPlan,
  type SessionCommand,
  type TimeSession,
} from './model/time-session.ts'

const nine = Date.parse('2026-12-24T09:00:00.000Z')
const minute = 60_000
const second = 1 / 60
const owner = { task: 'task', occurrence: 'occurrence', parent: null, source: null }

type Step = [
  Exclude<SessionCommand, { name: 'start' }>['name'],
  at: number,
  /** Only of `adjust`. */
  minutes?: number,
]

/** A pomodoro begun at nine and the commands at minutes after it, each on what the last one left. */
function run(
  steps: Step[],
  {
    plan = {},
    free = false,
    cycle = 0,
    ownerOpen = true,
  }: { plan?: Partial<PomodoroPlan>; free?: boolean; cycle?: number; ownerOpen?: boolean } = {},
) {
  let applied = applyCommand(
    null,
    {
      name: 'start',
      id: 'session',
      tool: 'pomodoro',
      owner: free ? null : owner,
      title: null,
      timeZone: 'UTC',
      plan: { ...defaultPlan, ...plan },
    },
    nine,
    { cycle },
  )
  const results: FinishedSession[] = []
  for (const [name, at, minutes = 0] of steps) {
    applied = applyCommand(
      applied.session,
      name === 'adjust' ? { name, minutes } : { name },
      nine + at * minute,
      {
        cycle: applied.cycle,
        ownerOpen,
      },
    )
    if (applied.result) results.push(applied.result)
  }
  const last = steps.at(-1)?.[1] ?? 0
  return {
    session: applied.session,
    results,
    cycle: applied.cycle,
    shown: applied.session && shown(applied.session, last),
  }
}

const shown = (session: TimeSession, at: number) => {
  const view = shownSession(session, { title: null, at: nine + at * minute, unsaved: false })
  const { text } = sessionTime(view, 0)
  return [sessionStatus(view), text, sessionActions(view)[0], view.running] as const
}
/** The segments as `work 0–25`, in minutes after nine. */
const segmentsOf = ({ segments }: FinishedSession) =>
  segments.map(({ kind, startedAt, endedAt }) =>
    [kind, [startedAt, endedAt].map((at) => (Date.parse(at) - nine) / minute).join('–')].join(' '),
  )
const saved = (results: readonly FinishedSession[]) =>
  results.map((result) => [
    result.endReason,
    result.fullPomodoros,
    activeSecondsOf(result.segments) / 60,
  ])

test('25 minutes of work are one full pomodoro, and neither a pause nor a break is work', () => {
  const { shown, cycle, session } = run([
    ['pause', 10],
    ['resume', 40],
    ['settle', 55],
  ])
  expect(shown).toEqual(['Короткий отдых', '05:00', 'startBreak', false])
  expect(cycle).toBe(1)
  const { result } = applyCommand(session, { name: 'startBreak' }, nine + 56 * minute, { cycle: 1 })
  expect(result).toBeNull()
  const { results } = run([
    ['pause', 10],
    ['resume', 40],
    ['startBreak', 56],
    ['stop', 59],
  ])
  expect(saved(results)).toEqual([['stopped', 1, 25]])
  expect(segmentsOf(results[0]!)).toEqual(['work 0–10', 'work 40–55', 'break 56–59'])
  expect(results[0]).toMatchObject({ tool: 'pomodoro', plan: defaultPlan })
})

test('an early break gives no pomodoro and keeps what is left of the interval', () => {
  const steps: Step[] = [
    ['takeBreak', 10],
    ['backToWork', 13],
  ]
  expect(run(steps.slice(0, 1)).shown).toEqual(['Короткий отдых', '05:00', 'pause', true])
  const back = run(steps)
  expect(back.shown).toEqual(['Интервал 1 из 4', '15:00', 'pause', true])
  expect(back.cycle).toBe(0)
  const done = run([...steps, ['settle', 28], ['stop', 30]])
  expect(done.cycle).toBe(1)
  expect(saved(done.results)).toEqual([['stopped', 1, 25]])
})

test('an early break that is over waits for the rest of the interval', () => {
  const { session, shown: waits } = run([
    ['takeBreak', 10],
    ['settle', 20],
  ])
  expect(waits).toEqual(['Интервал 1 из 4', '15:00', 'backToWork', false])
  const back = applyCommand(session, { name: 'backToWork' }, nine + 20 * minute)
  expect(shown(back.session!, 21)).toEqual(['Интервал 1 из 4', '14:00', 'pause', true])
  // Auto Next goes on with the same interval.
  expect(
    run(
      [
        ['takeBreak', 10],
        ['settle', 16],
      ],
      { plan: { autoNext: true } },
    ).shown,
  ).toEqual(['Интервал 1 из 4', '14:00', 'pause', true])
})

test('an early break from a pause, and a pause in a break, keep what was left', () => {
  const steps: Step[] = [
    ['pause', 10],
    ['takeBreak', 12],
    ['pause', 14],
    ['resume', 20],
  ]
  expect(run(steps.slice(0, 3)).shown).toEqual(['Короткий отдых', '03:00', 'resume', false])
  expect(run([...steps, ['backToWork', 21]]).shown).toEqual([
    'Интервал 1 из 4',
    '15:00',
    'pause',
    true,
  ])
})

test('a stop at work and in a break keeps the time of work', () => {
  expect(saved(run([['stop', 7]]).results)).toEqual([['stopped', 0, 7]])
  const { results } = run([
    ['takeBreak', 7],
    ['stop', 9],
  ])
  expect(saved(results)).toEqual([['stopped', 0, 7]])
  expect(segmentsOf(results[0]!)).toEqual(['work 0–7', 'break 7–9'])
  expect(run([['stop', 0.5 * second]]).results).toEqual([])
})

describe('the end of an interval', () => {
  const single = { plan: { intervals: 1 } }

  test.each(['stop', 'completeOwner', 'pause'] as const)(
    'in the same second as «%s» leaves one result',
    (name) => {
      const { session, results, cycle } = run(
        [
          [name, 25 + 0.4 * second],
          ['stop', 26],
        ],
        single,
      )
      expect(session).toBeNull()
      expect(saved(results)).toEqual([['finished', 1, 25]])
      expect(results[0]!.endedAt).toBe('2026-12-24T09:25:00.000Z')
      expect(cycle).toBe(1)
    },
  )

  test('told late is still at its own moment', () => {
    const { session, results } = run([
      ['settle', 90],
      ['stop', 90],
    ])
    expect(session).toBeNull()
    expect(segmentsOf(results[0]!)).toEqual(['work 0–25'])
    expect(saved(results)).toEqual([['stopped', 1, 25]])
  })

  test('is not there a moment before', () => {
    expect(run([['settle', 25 - second / 1000]]).shown).toEqual([
      'Интервал 1 из 4',
      '00:01',
      'pause',
      true,
    ])
    expect(saved(run([['stop', 25 - second]]).results)).toEqual([['stopped', 0, 25 - second]])
  })

  test('meets a press for a break or for a pause with the break itself', () => {
    expect(run([['takeBreak', 25 + second]]).shown).toEqual([
      'Короткий отдых',
      '05:00',
      'pause',
      true,
    ])
    expect(run([['pause', 25 + second]]).shown![0]).toBe('Короткий отдых')
  })
})

describe('Auto Break and Auto Next', () => {
  // What it shows half an hour after the start, and a minute later.
  test.each([
    [false, false, false, 'Короткий отдых', false],
    [true, false, false, 'Интервал 2 из 4', false],
    [false, true, false, 'Короткий отдых', false],
    [true, true, false, 'Интервал 2 из 4', true],
    [true, true, true, 'Интервал 2 из 4', false],
    [true, false, true, 'Интервал 2 из 4', false],
  ])('%s and %s, without a task: %s', (autoBreak, autoNext, free, status, running) => {
    const after = run([['settle', 31]], { plan: { autoBreak, autoNext }, free })
    expect([after.shown![0], after.shown![3]]).toEqual([status, running])
    // Two ends at once, as a timer that came late meets them, are the same as one by one.
    const steps: Step[] = [
      ['settle', 25],
      ['settle', 30],
      ['settle', 31],
    ]
    expect(run(steps, { plan: { autoBreak, autoNext }, free })).toEqual(after)
  })

  test('Auto Next goes on by itself after a break the user began', () => {
    const { shown } = run(
      [
        ['startBreak', 40],
        ['settle', 46],
      ],
      { plan: { autoNext: true } },
    )
    expect(shown).toEqual(['Интервал 2 из 4', '24:00', 'pause', true])
  })

  test('Auto Next begins no interval of a task that is done or gone, and its work stays', () => {
    const auto = { plan: { autoBreak: true, autoNext: true }, ownerOpen: false }
    expect(run([['settle', 40]], auto).shown).toEqual([
      'Интервал 2 из 4',
      '25:00',
      'startNextInterval',
      false,
    ])
    // The rest of an interrupted one waits too, and the user may go on.
    const early: Step[] = [
      ['takeBreak', 10],
      ['settle', 40],
    ]
    expect(run(early, auto).shown).toEqual(['Интервал 1 из 4', '15:00', 'backToWork', false])
    expect(run([...early, ['backToWork', 41]], auto).shown![3]).toBe(true)
    expect(
      saved(
        run(
          [
            ['settle', 40],
            ['stop', 41],
          ],
          auto,
        ).results,
      ),
    ).toEqual([['stopped', 1, 25]])
  })

  test('both run the whole session with its long break', () => {
    const { session, results, cycle } = run([['settle', 1000]], {
      plan: { autoBreak: true, autoNext: true },
    })
    expect(session).toBeNull()
    expect(cycle).toBe(0)
    // Four intervals, three short breaks and the long one.
    expect(results[0]!.endedAt).toBe(new Date(nine + (100 + 15 + 15) * minute).toISOString())
    expect(saved(results)).toEqual([['finished', 4, 100]])
  })
})

test('by default four intervals of 25 minutes end with a long break, which may be skipped', () => {
  const steps: Step[] = [0, 30, 60].flatMap((from): Step[] => [
    ['startBreak', from + 25],
    ['startNextInterval', from + 30],
  ])
  const { shown, session, cycle } = run([...steps, ['settle', 115]])
  expect(shown).toEqual(['Длинный отдых', '15:00', 'startBreak', false])
  expect(cycle).toBe(4)
  const view = shownSession(session!, { title: null, at: nine, unsaved: false })
  expect(sessionActions(view)).toEqual(['startBreak', 'skipBreak', 'stop'])
  // There is no work to go back to.
  expect(run([...steps, ['backToWork', 116]]).session).toEqual(session)
  for (const last of [
    [['skipBreak', 116]],
    [
      ['startBreak', 116],
      ['skipBreak', 120],
    ],
    [
      ['startBreak', 116],
      ['settle', 131],
    ],
  ] as Step[][]) {
    const over = run([...steps, ...last])
    expect(over.session).toBeNull()
    expect(over.cycle).toBe(0)
    expect(saved(over.results)).toEqual([['finished', 4, 100]])
  }
})

test('without the long break the session ends with its last interval', () => {
  const { session, results, cycle } = run(
    [
      ['startBreak', 25],
      ['backToWork', 26],
      ['settle', 51],
    ],
    { plan: { intervals: 2 } },
  )
  expect(session).toBeNull()
  expect(saved(results)).toEqual([['finished', 2, 50]])
  expect(cycle).toBe(2)
})

test('the count of full pomodoros goes on over sessions, also of one interval', () => {
  const single = { plan: { intervals: 1 } }
  expect(run([['settle', 25]], { ...single, cycle: 2 }).cycle).toBe(3)
  // The break is long as soon as there are enough of them, whichever session they are of.
  expect(run([['settle', 25]], { cycle: 3 }).shown![0]).toBe('Длинный отдых')
  // A session of one interval has no break, so the next one gets it.
  expect(run([['settle', 25]], { ...single, cycle: 3 })).toMatchObject({ session: null, cycle: 4 })
  expect(run([['settle', 25]], { cycle: 4 }).shown![0]).toBe('Длинный отдых')
  // After the long break in the middle a new count begins, and the work goes on.
  expect(
    run(
      [
        ['startBreak', 25],
        ['backToWork', 30],
      ],
      { cycle: 3 },
    ),
  ).toMatchObject({ cycle: 0, shown: ['Интервал 2 из 4', '25:00', 'pause', true] })
  // Another threshold counts from the next full pomodoro on.
  expect(run([['settle', 24]], { plan: { longBreakAfter: 2 }, cycle: 3 }).shown![0]).toBe(
    'Интервал 1 из 4',
  )
  expect(run([['settle', 25]], { plan: { longBreakAfter: 2 }, cycle: 3 }).shown![0]).toBe(
    'Длинный отдых',
  )
})

test('a stop instead of the long break begins a new count, and one before it does not', () => {
  const stopped: Step[] = [
    ['settle', 25],
    ['stop', 26],
  ]
  expect(run(stopped, { cycle: 3 })).toMatchObject({ session: null, cycle: 0 })
  expect(run(stopped, { cycle: 1 })).toMatchObject({ session: null, cycle: 2 })
})

test('a second start is refused at work, on a pause, in a break and while a stage waits', () => {
  for (const steps of [
    [],
    [['pause', 5]],
    [['takeBreak', 5]],
    [['settle', 25]],
    [
      ['startBreak', 25],
      ['settle', 30],
    ],
  ] as Step[][])
    expect(() =>
      applyCommand(
        run(steps).session,
        { name: 'start', id: 'b', tool: 'stopwatch', owner: null, title: null, timeZone: 'UTC' },
        nine + 40 * minute,
      ),
    ).toThrow(sessionBusyProblem)
})

test('a second press does nothing to the stage the first one began', () => {
  for (const [name, at] of [
    ['takeBreak', 5],
    ['startBreak', 26],
    ['backToWork', 26],
  ] as Step[]) {
    const once = run([[name, at]])
    expect(
      run([
        [name, at],
        [name, at + second / 10],
      ]).session,
    ).toEqual(once.session)
  }
  // «Продолжить» of a pause that is gone begins no stage.
  expect(run([['resume', 26]]).shown).toEqual(['Короткий отдых', '05:00', 'startBreak', false])
})

describe('what is left of an interval', () => {
  test('gets five minutes twice without a stop, and its own end is still one pomodoro', () => {
    const steps: Step[] = [
      ['adjust', 10, 5],
      ['adjust', 10, 5],
    ]
    expect(run(steps).shown).toEqual(['Интервал 1 из 4', '25:00', 'pause', true])
    const { results, cycle } = run([...steps, ['settle', 36], ['stop', 37]])
    expect(cycle).toBe(1)
    expect(saved(results)).toEqual([['stopped', 1, 35]])
    expect(segmentsOf(results[0]!)).toEqual(['work 0–35'])
    // The settings of the session stay, and the next interval has its own length.
    expect(results[0]!.plan).toEqual(defaultPlan)
    expect(run([...steps, ['startBreak', 36], ['backToWork', 37]]).shown![1]).toBe('25:00')
  })

  test('changes on a pause without going on, and waits as changed in an early break', () => {
    const steps: Step[] = [
      ['pause', 10],
      ['adjust', 12, -3],
    ]
    expect(run(steps).shown).toEqual(['Интервал 1 из 4', '12:00', 'resume', false])
    const back = run([...steps, ['takeBreak', 13], ['backToWork', 14]])
    expect(back.shown).toEqual(['Интервал 1 из 4', '12:00', 'pause', true])
  })

  describe('at zero', () => {
    const ended: Step[] = [['adjust', 18, -20]]
    const auto = { plan: { autoBreak: true, autoNext: true } }

    test('ends by hand: no pomodoro, no break by itself, and the session waits', () => {
      for (const options of [{}, auto]) {
        const { shown, cycle, session, results } = run([...ended, ['settle', 90]], options)
        expect(shown).toEqual(['Короткий отдых', '05:00', 'startBreak', false])
        expect(cycle).toBe(0)
        expect(results).toEqual([])
        const { result } = applyCommand(session, { name: 'stop' }, nine + 91 * minute)
        expect(saved([result!])).toEqual([['stopped', 0, 18]])
      }
      expect(
        run([
          ['pause', 18],
          ['adjust', 19, -7],
        ]).shown![2],
      ).toBe('startBreak')
    })

    test('goes on with a break or with the next interval', () => {
      expect(run([...ended, ['startBreak', 20], ['settle', 26]]).shown).toEqual([
        'Интервал 2 из 4',
        '25:00',
        'startNextInterval',
        false,
      ])
      const next = run([...ended, ['backToWork', 20]])
      expect(next.shown).toEqual(['Интервал 2 из 4', '25:00', 'pause', true])
      expect(saved(run([...ended, ['backToWork', 20], ['stop', 25]]).results)).toEqual([
        ['stopped', 0, 23],
      ])
    })

    test('of the last interval, and of the only one, still waits for the user', () => {
      const only = run(ended, { plan: { intervals: 1 } })
      expect(only.shown).toEqual(['Короткий отдых', '05:00', 'startBreak', false])
      const over = run([...ended, ['skipBreak', 20]], { plan: { intervals: 1 } })
      expect(over.session).toBeNull()
      expect(saved(over.results)).toEqual([['finished', 0, 18]])
    })
  })

  test('is of a work interval alone', () => {
    const view = (steps: Step[]) =>
      shownSession(run(steps).session!, {
        title: null,
        at: nine + (steps.at(-1)?.[1] ?? 0) * minute,
        unsaved: false,
      })
    for (const steps of [
      [['takeBreak', 5]],
      [['settle', 25]],
      [
        ['startBreak', 25],
        ['settle', 30],
      ],
    ] as Step[][]) {
      expect(canAdjust(view(steps))).toBe(false)
      const last = steps.at(-1)![1]
      expect(run([...steps, ['adjust', last, 5]]).session).toEqual(run(steps).session)
    }
    const stopwatch = applyCommand(
      null,
      { name: 'start', id: 's', tool: 'stopwatch', owner: null, title: null, timeZone: 'UTC' },
      nine,
    ).session
    const { session } = applyCommand(stopwatch, { name: 'adjust', minutes: 5 }, nine + minute)
    expect(session).toEqual(stopwatch)
    expect(canAdjust(view([]))).toBe(true)
    // At its own end in the same moment it is the break that is not changed.
    expect(run([['adjust', 25, 5]])).toMatchObject({ cycle: 1, session: { running: null } })
  })

  test('is told beforehand, as it goes down', () => {
    const view = shownSession(run([]).session!, { title: null, at: nine, unsaved: false })
    expect(adjustedTime(view, 5, 0).text).toBe('30:00')
    expect(adjustedTime(view, 5, 61_000).text).toBe('28:59')
    expect(adjustedTime(view, -20, 10 * minute).text).toBe('00:00')
  })
})

describe('a restart', () => {
  const at = (minutes: number) => nine + minutes * minute
  const restart = (
    session: TimeSession,
    checkpoint: number,
    now: number,
    to: 'pause' | 'goOn',
    cycle = 0,
  ) => afterRestart(session, { checkpoint: at(checkpoint), now: at(now), cycle }, to)

  test('0.9 s after a checkpoint loses that much and counts no absence', () => {
    // It was gone at 10 minutes and 0.9 s, and is back an hour later.
    const back = restart(run([]).session!, 10, 70, 'pause')
    expect(shown(back.session!, 70)).toEqual(['Интервал 1 из 4', '15:00', 'resume', false])
    expect(saved([applyCommand(back.session, { name: 'stop' }, at(71)).result!])).toEqual([
      ['stopped', 0, 10],
    ])
  })

  test('keeps the stage, the interval, what is left and the rest of an early break', () => {
    const second = run([
      ['startBreak', 25],
      ['startNextInterval', 30],
      ['takeBreak', 40],
    ])
    const back = restart(second.session!, 42, 99, 'pause', second.cycle)
    expect(back.cycle).toBe(1)
    expect(shown(back.session!, 99)).toEqual(['Короткий отдых', '03:00', 'resume', false])
    const work = applyCommand(back.session, { name: 'backToWork' }, at(100))
    expect(shown(work.session!, 100)).toEqual(['Интервал 2 из 4', '15:00', 'pause', true])
    // A stage that waited still does.
    const waits = run([['settle', 25]]).session!
    expect(restart(waits, 25, 99, 'pause').session).toEqual(waits)
  })

  test('of a phone goes on by the ends of the stages, and a pause of the user stays', () => {
    // Half an hour without the app: the interval and the break are over at their own ends.
    const auto = run([], { plan: { autoBreak: true } })
    const back = restart(auto.session!, 5, 35, 'goOn')
    expect(back.cycle).toBe(1)
    expect(shown(back.session!, 35)).toEqual([
      'Интервал 2 из 4',
      '25:00',
      'startNextInterval',
      false,
    ])
    const { result } = applyCommand(back.session, { name: 'stop' }, at(36), { cycle: 1 })
    expect(segmentsOf(result!)).toEqual(['work 0–25', 'break 25–30'])
    const paused = run([['pause', 5]]).session!
    expect(restart(paused, 5, 35, 'goOn').session).toEqual(paused)
    // Its clock was put back meanwhile: what is known stays.
    expect(shown(restart(run([]).session!, 10, 3, 'goOn').session!, 10)[1]).toBe('15:00')
  })
})

test('a phone knows the ends ahead for its notifications', () => {
  const ends = (plan: Partial<PomodoroPlan>, steps: Step[] = [], cycle = 0, ownerOpen = true) => {
    const of = run(steps, { plan, cycle })
    return stageEnds(of.session!, { cycle: of.cycle, ownerOpen }, 3).map(({ at, ...end }) => [
      (at - nine) / minute,
      ...Object.values(end),
    ])
  }
  expect(ends({})).toEqual([[25, 'work', 'shortBreak', false]])
  expect(ends({ autoBreak: true, autoNext: true }, [], 3)).toEqual([
    [25, 'work', 'longBreak', true],
    [40, 'longBreak', 'work', true],
    [65, 'work', 'shortBreak', true],
  ])
  // A task that is done, or deleted, begins no interval more.
  expect(ends({ autoBreak: true, autoNext: true }, [], 0, false)).toEqual([
    [25, 'work', 'shortBreak', true],
    [30, 'shortBreak', 'work', false],
  ])
  expect(ends({ intervals: 1 })).toEqual([[25, 'work', null, false]])
  expect(ends({}, [['pause', 5]])).toEqual([])
})

test('the time left goes down by whole seconds and stops at zero', () => {
  const view = shownSession(run([]).session!, { title: null, at: nine, unsaved: false })
  const texts = [0, 1, 1000, 1001, 1_499_001, 1_500_000, 1_600_000]
  expect(texts.map((passed) => sessionTime(view, passed))).toEqual([
    { text: '25:00', changesIn: 1000 },
    { text: '25:00', changesIn: 999 },
    { text: '24:59', changesIn: 1000 },
    { text: '24:59', changesIn: 999 },
    { text: '00:01', changesIn: 999 },
    { text: '00:00', changesIn: null },
    { text: '00:00', changesIn: null },
  ])
})

test('the plan and the count read as in the design', () => {
  expect(planLabel(defaultPlan)).toBe('4 × 25 мин · отдых 5 / 15 мин')
  expect(planLabel({ ...defaultPlan, intervals: 1, work: 50 })).toBe('1 интервал · 50 мин')
  expect(cycleResetLabel(2, defaultPlan)).toBe('Сбросить цикл: 2 из 4')
  expect(cycleResetLabel(6, defaultPlan)).toBe('Сбросить цикл: 4 из 4')
})
