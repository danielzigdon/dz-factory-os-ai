# Local single-user install (LOCAL-RUN-01)

For the owner's own Mac only: real data, one user, nothing reachable from the network (the app listens on
127.0.0.1). Asked for by Daniel on 2026-12-24 as the free option until the paid cloud setup is approved.

1. Postgres 16+ binaries: Postgres.app in /Applications, or Homebrew `postgresql@16`/`@17` (or set `PG_BIN`).
2. Node 22+ (nvm is picked up) and pnpm 10 (corepack).
3. From a copy of this repository's `factory/` folder: `bash scripts/local/install.sh`, then `bash scripts/local/mac-setup.sh`.

Result: `~/YuvalControl/` holds `app/` (code), `pgdata/` (database), `config.env` (random secrets, mode 600),
`logs/`. A desktop icon "Yuval Control" opens the system; the app starts at login; a backup runs daily at 13:00
and at login into iCloud Drive `YuvalControl-backups/` (newest 30 kept), and is restored into a scratch database
each time to prove it works (`logs/backup.log`).

Restore on a new Mac: install as above, `bash scripts/local/stop.sh`, start Postgres only, then
`pg_restore --clean --if-exists -d yuval <newest .dump>` with the credentials from the old `config.env`, or create
the database fresh and restore into it.

Moving to the cloud later: restore the newest dump into the hosted database, then run `prisma migrate deploy`.
