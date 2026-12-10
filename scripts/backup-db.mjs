#!/usr/bin/env node
/**
 * Daily PostgreSQL backup.
 *
 *   node scripts/backup-db.mjs
 *
 * - Reads DATABASE_URL from the environment, or from backend/.env when unset.
 * - Writes a custom-format dump to backups/loyalty-<timestamp>.dump
 *   (BACKUP_DIR overrides the folder).
 * - Prunes dumps older than BACKUP_KEEP_DAYS (default 14).
 * - PG_DUMP can point at a specific pg_dump binary (PostgreSQL bin folder).
 *
 * Schedule it daily (cron on Linux, Task Scheduler on Windows) and copy the
 * dumps off the machine: a backup on the same disk is not a backup.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

function loadEnvFile(path) {
  if (!existsSync(path)) return;
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    const value = match[2].replace(/^"(.*)"$/, '$1');
    if (!process.env[match[1]]) process.env[match[1]] = value;
  }
}

loadEnvFile(resolve('backend/.env'));

const rawDatabaseUrl = process.env.DATABASE_URL;
if (!rawDatabaseUrl) {
  console.error('DATABASE_URL is not set (environment or backend/.env).');
  process.exit(1);
}

// Prisma accepts extra query params (?schema=public, connection_limit, …)
// that libpq/pg_dump reject: keep only what pg_dump understands.
function toLibpqUrl(raw) {
  try {
    const url = new URL(raw);
    for (const key of ['schema', 'connection_limit', 'pool_timeout', 'socket_timeout']) {
      url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return raw;
  }
}
const databaseUrl = toLibpqUrl(rawDatabaseUrl);

const pgDump = process.env.PG_DUMP ?? 'pg_dump';
const backupDir = resolve(process.env.BACKUP_DIR ?? 'backups');
const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 14);

mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = join(backupDir, `loyalty-${stamp}.dump`);

console.log(`dumping database to ${file} …`);
try {
  execFileSync(
    pgDump,
    ['--dbname', databaseUrl, '--format', 'custom', '--no-owner', '--file', file],
    { stdio: 'inherit' },
  );
} catch (error) {
  // Never leave a truncated dump behind that looks like a backup.
  rmSync(file, { force: true });
  console.error('backup failed:', error instanceof Error ? error.message : error);
  process.exit(1);
}

const cutoff = Date.now() - keepDays * 86_400_000;
let pruned = 0;
for (const name of readdirSync(backupDir)) {
  if (!name.endsWith('.dump')) continue;
  const full = join(backupDir, name);
  if (statSync(full).mtimeMs < cutoff) {
    rmSync(full);
    pruned += 1;
  }
}

console.log(`backup complete${pruned ? ` (${pruned} old dump(s) pruned)` : ''}.`);
