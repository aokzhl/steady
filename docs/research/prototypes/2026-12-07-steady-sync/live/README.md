# PowerSync upload and read isolation lab

Two file-backed Node SDK clients sync against the same local PowerSync service. The service replicates a disposable PostgreSQL source database and stores sync buckets in a second database in the same disposable cluster. A loopback HTTP endpoint models the application's write path and atomically commits an immutable time-tool result and receipt. The fixtures represent two clients of one account, with a second account's row excluded by the Sync Stream.

## Run

Tested on macOS ARM64 with PostgreSQL 17.12, Node 24.22.3, PowerSync Service 1.31.1, PowerSync Node SDK 1.4.0 and PowerSync Common SDK 2.5.1. The exact package and transitive versions are in the lockfile.

```sh
npm ci
npm run lab
PS_CHECKPOINT_MODE=requests npm run lab
PS_SQLITE_DRIVER=better-sqlite3 PS_CHECKPOINT_MODE=requests npm run lab
```

The default SQLite driver is the bundled `node:sqlite` driver. The last command uses `better-sqlite3` 13.2.0. PowerSync describes the npm service as an unsupported packaging option for this version. [PowerSync service README](https://github.com/powersync-ja/powersync-service/blob/main/service/README.md#how-to-use-the-npm-package)

Each run starts its own services on ephemeral loopback ports. `loopback.mjs` constrains the service process to IPv4 loopback because its entry point binds to all interfaces. The script generates a throwaway database password and JWT signing key. The PowerSync configuration opts out of telemetry and uses local PostgreSQL, an inline JWKS and account-scoped fixture data.

The script prints JSON observations and `PASS`. It stops the service and PostgreSQL on success or test failure. On a successful run it removes scratch files by default. Run with `PS_KEEP_RUN=1` to keep the temporary directory for inspecting PowerSync and PostgreSQL logs. Failures keep their temporary directory for diagnostics. The first observation gives the scratch path. After the processes stop, that named directory can be discarded. Copy evidence logs separately from the generated service configuration, SQLite files and database data.

## What the lab covers

- An HTTP 503 before the write transaction holds the first managed upload. A later managed upload is never attempted while that record remains queued. The other client's own committed result becomes confirmed on its replica. The first client's normal rows remain unchanged until its head is replayed and its queue drains. A real server commit followed by a dropped HTTP connection results in a retry of the same UUID and exactly one server receipt.
- In the same scenario, a priority-0-only update was held at the first client. In the test versions the server emitted a full checkpoint when only the priority-0 bucket changed. A commit that changed both priority-0 and normal buckets emitted a priority-0 partial checkpoint, at which point the priority-0 inserts appeared and the earlier deletion stayed visible until the full checkpoint.
- With a download-only connection, a SQLite transaction writes the local result and its `localOnly` outbox entry, and both survive closing and reopening the same file. The test driver explicitly chooses the second independent command while the first is unavailable. Both that command and an unrelated result from the other client become visible through the PowerSync projection while the first remains queued. The driver is a deterministic experiment in dispatch order. The application's retry schedule, per-entity dependencies, and conflict policy are outside the experiment.
- Losing the acknowledgment after commit lets the confirmed projection receive the result while its local command remains pending. The history query shows one row by result ID. Reopening SQLite and retrying the same command UUID gets the original receipt and clears the pending entry.
- The projection client disconnects its PowerSync stream and still submits to the local write API. Two concurrent HTTP submissions produce one PostgreSQL result and one receipt. The other client sees the result first and the writer reconnects to catch up.
- In requests mode, an explicit checkpoint on the managed client remains unapplied while a managed upload fails. It applies after the queue drains. In download-only mode an explicit checkpoint applies with a failing command still in the application outbox.

HTTP 503 models a transient application endpoint failure before the PostgreSQL transaction. The dropped socket models an unknown outcome after commit. Neither fault models a domain conflict, validation rejection or production network/authentication configuration. The loopback write endpoint is a fixture with a hard-coded account, and launch validation covers Node on macOS rather than packaged Electron or a mobile SDK.
