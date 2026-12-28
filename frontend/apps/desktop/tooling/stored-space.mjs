// What the storage of the open space has now, whatever the window shows: the snapshot the window itself
// reads, once, for the scenarios of the packaged app.

/**
 * The snapshot of the space open in `page`, with the items of `list` for the local day `today` if one is
 * named. The projects and the labels of the space are in it whatever is asked.
 */
export function storedSpace(page, list = null, today = '2026-01-01') {
  const filter = { period: 'all', labels: [], match: 'any' }
  const request = { today, list: list && { list, filter }, period: null, occurrence: null }
  return page.evaluate(async (request) => {
    const { scope } = await window.steady.getAccountContext()
    return new Promise((resolve, reject) => {
      const stop = window.steady.watchSpace(scope, request, (snapshot) => {
        stop()
        if (snapshot) resolve(snapshot)
        else reject(new Error('The space cannot be read'))
      })
    })
  }, request)
}

/** The items of `list` in the storage for the local day `today`, each with the fields of its task. */
export async function storedItems(page, list, today) {
  const { list: rows, occurrences, tasks, labels } = await storedSpace(page, list, today)
  const itemOf = ({ id, children, ...row }) => {
    const occurrence = occurrences.find((record) => record.id === id)
    const { title, priority, projectId, labelIds } = tasks.find(
      (record) => record.id === occurrence.taskId,
    )
    return {
      ...occurrence,
      ...row,
      ...{ title, priority },
      project: projectId,
      labels: labels
        .filter((label) => labelIds.includes(label.id))
        .map(({ id, name }) => ({ id, name })),
      children: children.map(itemOf),
    }
  }
  return rows.map(itemOf)
}

/** The local day of this Mac, `YYYY-MM-DD`. */
export const localToday = () => new Date().toLocaleDateString('sv')
