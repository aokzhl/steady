/** A list of ids in a column of a local row, a JSON array; anything else reads as none. */
export function readIds(stored: string | null): string[] {
  if (!stored) return []
  try {
    const ids: unknown = JSON.parse(stored)
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}
