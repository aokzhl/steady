type Held = {
  /** Saves the input; false if it could not. */
  save: () => Promise<boolean>
  /** What the user loses by leaving without it, in words. */
  loss: string
}

const held = new Set<Held>()

/**
 * Counts what the user typed as not saved yet until the returned function is called. Only input that
 * outlives its field needs it: what a sheet holds keeps the sheet open.
 */
export function holdUnsavedInput(input: Held) {
  held.add(input)
  return () => void held.delete(input)
}

/**
 * Saves everything that is held, before the user leaves the space it belongs to. Tells what they
 * would lose with what could not be saved; null for nothing.
 */
export async function saveUnsavedInput(): Promise<string | null> {
  const lost = await Promise.all(
    [...held].map(async ({ save, loss }) => ((await save()) ? [] : [loss])),
  )
  return lost.flat().join(' ') || null
}
