import type { TaskSchedule } from '@steady/task-sync'
import {
  dayProblem,
  enteredDay,
  typedDay,
  withDay,
  withTime,
} from '@steady/task-sync/task-schedule'
import { useState } from 'react'

type Draft = {
  schedule: TaskSchedule
  /** The text of the day field; until it is read it may differ from the day. */
  typed: string
  /** Why the typed day could not be read. */
  problem: string | null
  /** A day of the month in view. */
  month: string
}

/**
 * The draft of «Расписание», opened on `schedule`: the day is chosen or typed, the time is chosen,
 * and nothing is applied until `read` gives the result. What arrives from another device meanwhile
 * does not change it.
 */
export function useScheduleDraft(schedule: TaskSchedule, today: string) {
  const [draft, setDraft] = useState<Draft>({
    schedule,
    typed: typedDay(schedule.day),
    problem: null,
    month: schedule.day ?? today,
  })

  /** The draft moved to `schedule`; the month follows a chosen day. */
  const moved = (from: Draft, schedule: TaskSchedule, chosen = false): Draft => ({
    schedule,
    typed: typedDay(schedule.day),
    problem: null,
    month:
      schedule.day !== null && (chosen || schedule.day !== from.schedule.day)
        ? schedule.day
        : from.month,
  })

  /** The draft with the typed day read into it; the same one with the problem if it is not a day. */
  function reading(): Draft {
    const { schedule, typed } = draft
    // A time chosen beside a typed day that was wrong still needs a day.
    if (typed === typedDay(schedule.day))
      return moved(draft, withTime(schedule, schedule.plannedTime, today))
    const day = enteredDay(typed, today)
    return day === null
      ? { ...draft, problem: dayProblem }
      : moved(draft, withDay(schedule, day), true)
  }

  return {
    ...draft.schedule,
    typed: draft.typed,
    problem: draft.problem,
    month: draft.month,
    showMonth: (month: string) => setDraft({ ...draft, month }),
    type: (typed: string) => setDraft({ ...draft, typed, problem: null }),
    /** Null is «Без даты», which takes the time away too. */
    chooseDay: (day: string | null) => setDraft(moved(draft, withDay(draft.schedule, day), true)),
    /** Null removes the time; a time without a date takes today. */
    chooseTime(minutes: number | null) {
      const read = reading()
      setDraft(
        read.problem === null
          ? moved(read, withTime(read.schedule, minutes, today))
          : { ...read, schedule: { ...read.schedule, plannedTime: minutes } },
      )
    },
    /** The chosen schedule with the typed day; null if that is not a day, which `problem` tells. */
    read(): TaskSchedule | null {
      const read = reading()
      setDraft(read)
      return read.problem === null ? read.schedule : null
    },
  }
}
