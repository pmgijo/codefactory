# Storage cleanup

> Status: **built**, 2026-12-06.

## Why

Everything CodeFactory records lives in one SQLite file (`~/.codefactory/codefactory.db`). The event log (§6 of `DESIGN.md`) only grows: every change to a session is a whole new copy of it, and every streamed piece of a reply is a record of its own. After weeks of agent work, or after something goes wrong and writes the same change over and over, the file reaches hundreds of megabytes and the app gets slower. People who run CodeFactory need a way to bring it back down themselves, without a terminal.

## What it does

**Settings › Storage** has three parts.

- **Database:** the file's size and where it is, a bar and a list of what takes the space (history log, transcripts, search index, access tokens, everything else, unused space) with record counts, how many sessions there are and how far back the history goes.
- **Clean up now:**
  - **Keep history from the last** 1 day, 7 days, 30 days, 90 days or 1 year. Nothing newer is touched.
  - **Also delete transcripts of old archived sessions** (off by default).
  - **Save a backup copy first** (on by default).
  - A preview of what would go and about how much space it frees, before anything happens. **Clean up** asks for confirmation, then runs. The app pauses for the few seconds it takes.
  - The result of the last cleanup.
- **Clean up automatically:** once a day, the same cleanup with the days and transcript choice set here, without a backup copy, when there is something to remove. Off by default (`settings.storage`).

## What goes, and what stays

Every session stays listed, with its newest state, its turns, cost and outcome. The projections (`DESIGN.md` §6) can still be rebuilt from what is left of the log. Older than the cutoff, the cleanup removes:

| What | Why it can go |
|---|---|
| Every `session.updated` but each session's newest | Each one is a whole copy of the session; the newest has it all. |
| `agent.item.delta` | The streamed pieces of a reply; the item's update or completion records the whole text. |
| `agent.item.updated` that a later update or the item's completion replaces | Each one is a whole copy of the item. |
| Access tokens revoked over a day ago (any age of history) | They no longer open anything. This also runs every day, whatever the setting. |

With **Also delete transcripts**, sessions archived before the cutoff also lose their transcript entries (`items`), their search entries (`item_search`) and every log record but their newest `session.updated`.

Then the file is compacted (`VACUUM`, and the write-ahead log emptied), so the space goes back to the disk.

## The backup copy

`VACUUM INTO` writes a consistent, compact copy to `~/.codefactory/backups/database/codefactory-<time>.db` before anything is removed. The newest two copies are kept. When the disk has less free space than the database takes, the cleanup refuses to run with a backup and says so. To restore, stop CodeFactory (`codefactory stop`) and put the copy in place of `codefactory.db`.

## Code

- Contracts: `packages/contracts/src/storage.ts` (`StorageSettings`, `StorageCleanupOptions`, `StorageCleanupPreview`, `StorageCleanupResult`, `StorageStatus`).
- Server: `apps/server/src/services/storage/` (`prune.ts` holds the SQL, `storage-service.ts` the backup, cleanup, status and daily run), routes `apps/server/src/routes/storage.ts` (`GET /api/storage`, `POST /api/storage/preview`, `POST /api/storage/cleanup`). The last result is kept in `~/.codefactory/storage-cleanup.json`.
- Web: `apps/web/src/components/settings/storage-settings.tsx`, `apps/web/src/lib/storage.ts`.
