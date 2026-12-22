import { useEffect } from 'react'
import { setUnsavedInput } from '@/shared/api'

/** Writes what one part of the window holds; false if it could not. */
type Save = () => Promise<boolean>

const inputs = new Set<Save>()

function report() {
  setUnsavedInput(inputs.size > 0).catch(() => {})
}

/**
 * Tells main while `unsaved` that quitting or closing the window would lose input, which `save`
 * writes.
 */
export function useUnsavedInput(unsaved: boolean, save: Save) {
  useEffect(() => {
    if (!unsaved) return
    inputs.add(save)
    report()
    return () => {
      inputs.delete(save)
      report()
    }
  }, [unsaved, save])
}

/** Writes everything the window holds; false if something is still not saved. */
export async function saveUnsavedInput() {
  const saved = await Promise.all([...inputs].map((save) => save()))
  return saved.every(Boolean)
}
