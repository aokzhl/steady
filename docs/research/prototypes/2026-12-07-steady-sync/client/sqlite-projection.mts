import type { ArrayQueryDefinition, CommonPowerSyncDatabase } from '@powersync/common'
import { createCollection } from '@tanstack/db'

export function sqliteProjection<T extends { id: string }>(
  db: CommonPowerSyncDatabase,
  query: ArrayQueryDefinition<T>,
) {
  return createCollection<T, string>({
    getKey: (row) => row.id,
    sync: {
      sync({ begin, write, commit, markReady, fail, reportError, reportHealthy }) {
        const watched = db.query<T>(query).watch({ reportFetching: false })
        let active = true
        let ready = false

        function applied() {
          if (!active) return
          if (ready) reportHealthy()
          else { ready = true; markReady() }
        }

        function failed(error: unknown) {
          if (!active) return
          if (ready) reportError(error)
          else {
            active = false
            fail(error)
            void watched.close().catch(() => {})
          }
        }

        const unsubscribe = watched.registerListener({
          onData(rows) {
            if (!active) return
            begin({ snapshot: true })
            for (const row of rows) write({ type: 'insert', value: row })
            const receipt = commit()
            if (receipt === true) applied()
            else void receipt.then(applied, failed)
          },
          onError: failed,
        })
        return { cleanup: async () => {
          active = false
          unsubscribe()
          await watched.close()
        } }
      },
    },
  })
}
