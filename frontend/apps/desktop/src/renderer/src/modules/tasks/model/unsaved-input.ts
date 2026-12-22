import { useEffect } from 'react'
import { setUnsavedInput } from '@/shared/api'

/** Writes what one part of the window holds; false if it could not. */
type Save = () => Promise<boolean>

/** What the user leaves: the window, or the task space by signing in or out. */
export type Leaving = 'window' | 'space'

/** Asks the user about input that could not be saved; true to leave without it. */
type Question = (leaving: Leaving) => Promise<boolean>

const inputs = new Set<Save>()
let question: Question | null = null

function report() {
  setUnsavedInput(inputs.size > 0).catch(() => {})
}

/** Counts input that `save` writes as not saved until the returned function is called. */
export function holdUnsavedInput(save: Save) {
  inputs.add(save)
  report()
  return () => {
    inputs.delete(save)
    report()
  }
}

/**
 * Tells while `unsaved` that quitting, closing the window or changing the account would lose
 * input, which `save` writes.
 */
export function useUnsavedInput(unsaved: boolean, save: Save) {
  useEffect(() => {
    if (unsaved) return holdUnsavedInput(save)
  }, [unsaved, save])
}

/** Writes everything the window holds; false if something is still not saved. */
export async function saveUnsavedInput() {
  const saved = await Promise.all([...inputs].map((save) => save()))
  return saved.every(Boolean)
}

/** Takes the question of the window; returns the function that takes it back. */
export function onUnsavedQuestion(ask: Question) {
  question = ask
  return () => {
    if (question === ask) question = null
  }
}

/**
 * Whether the user may leave: at once when everything they entered is saved, else by their answer
 * to the question.
 */
export async function mayLeave(leaving: Leaving) {
  if (await saveUnsavedInput()) return true
  return question ? question(leaving) : false
}
