import fs from 'node:fs';
import path from 'node:path';
import { Database } from 'node-sqlite3-wasm';

const { getDataFile } = require('../config/runtime-paths');
const { createModuleLogger } = require('../services/logger');
const dbLogger = createModuleLogger('database');

const SQLITE_BUSY_TIMEOUT_MS = 1500;
const STALE_LOCK_MIN_AGE_MS = 10_000;
const DB_OPEN_MAX_ATTEMPTS = 4;
const DB_OPEN_RETRY_DELAY_MS = 120;
const cleanedOnStartup = new Set<string>();

type Row = { id: string };
export interface AuditEntry {
    actor: string;
    action: string;
    target?: string;
    details?: string;
    at: number;
}

function isSqliteLockedError(error: unknown): boolean {
    const message = String((error as any)?.message || error || '').toLowerCase();
    return message.includes('database is locked') || message.includes('sqlite_busy');
}

/**
 * Returns true for transient SQLite failures a bounded retry / journal recovery can resolve.
 * `node-sqlite3-wasm` surfaces `disk I/O error` (SQLITE_IOERR) when a hot rollback journal is left
 * behind by an abruptly terminated process, and `database is locked` during concurrent opens.
 */
export function isTransientSqliteOpenError(error: unknown): boolean {
    if (isSqliteLockedError(error)) return true;
    const message = String((error as any)?.message || error || '').toLowerCase();
    return message.includes('disk i/o error') || message.includes('sqlite_ioerr') || message.includes('i/o error');
}

/** Synchronous bounded sleep for retry backoff (these DB helpers are synchronous, no timers). */
function sleepSync(ms: number): void {
    if (ms <= 0) return;
    try {
        const shared = new SharedArrayBuffer(4);
        Atomics.wait(new Int32Array(shared), 0, 0, ms);
    } catch {
        const end = Date.now() + ms;
        while (Date.now() < end) { /* busy-wait fallback */ }
    }
}

/** True when a rollback journal (or WAL sidecar) is present, i.e. a previous write did not commit cleanly. */
export function hasSqliteHotJournal(dbFile: string): boolean {
    return fs.existsSync(`${dbFile}-journal`) || fs.existsSync(`${dbFile}-wal`);
}

/**
 * Last-resort quarantine: rename leftover journal/WAL sidecars so a subsequent open no longer trips
 * over a corrupt hot journal. Files are preserved with a `.bak-<ts>` suffix for inspection/rollback.
 * Prefer recoverPanelDatabaseByCopy, which performs a real SQLite rollback instead of discarding it.
 */
export function quarantineSqliteJournals(dbFile: string): string[] {
    const sidecars = [`${dbFile}-journal`, `${dbFile}-wal`, `${dbFile}-shm`];
    const moved: string[] = [];
    const ts = Date.now();
    for (const sidecar of sidecars) {
        try {
            if (fs.existsSync(sidecar)) {
                const dest = `${sidecar}.bak-${ts}`;
                fs.renameSync(sidecar, dest);
                moved.push(dest);
            }
        } catch { /* best-effort */ }
    }
    if (moved.length > 0) {
        dbLogger.warn('quarantined sqlite journal sidecars after unrecoverable open failure', { dbFile, moved });
    }
    return moved;
}

/**
 * Safe hot-journal rollback: copy the DB (and journal) to a temp file, let SQLite perform a real
 * rollback on the copy, verify via `PRAGMA quick_check`, then swap the recovered copy back over the
 * original and drop the hot journal. Returns true only when the recovered copy verifies as 'ok'.
 * This avoids the data-integrity risk of deleting a hot journal directly.
 */
export function recoverPanelDatabaseByCopy(dbFile: string): boolean {
    const journal = `${dbFile}-journal`;
    if (!fs.existsSync(journal)) return false;
    const stamp = Date.now();
    const tmp = `${dbFile}.recover-${stamp}.sqlite`;
    const tmpJournal = `${tmp}-journal`;
    try {
        fs.copyFileSync(dbFile, tmp);
        fs.copyFileSync(journal, tmpJournal);
        let healthy = false;
        const probe = new Database(tmp);
        try {
            probe.exec(`PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};`);
            const rows = probe.all('PRAGMA quick_check;') as Array<Record<string, unknown>>;
            const verdict = rows.length === 1 ? String(Object.values(rows[0])[0] || '').toLowerCase() : '';
            healthy = verdict === 'ok';
        } finally {
            try { probe.close(); } catch { /* ignore */ }
        }
        if (!healthy) {
            dbLogger.warn('hot-journal rollback copy failed integrity check; not swapping', { dbFile });
            return false;
        }
        fs.copyFileSync(tmp, dbFile);
        try { fs.rmSync(journal, { force: true }); } catch { /* ignore */ }
        dbLogger.warn('recovered panel database via copy-rollback (hot journal replay)', { dbFile });
        return true;
    } catch (error: any) {
        dbLogger.warn('copy-based hot-journal recovery failed', { dbFile, error: String(error?.message || error) });
        return false;
    } finally {
        for (const leftover of [tmp, tmpJournal]) {
            try { if (fs.existsSync(leftover)) fs.rmSync(leftover, { force: true }); } catch { /* ignore */ }
        }
    }
}

/**
 * Safely removes an orphaned empty `<db>.lock` directory left behind by `node-sqlite3-wasm`
 * after a crash or forced process termination. Never touches non-empty directories or files.
 */
export function cleanupStaleSqliteLock(dbFile: string, options: { forceEmpty?: boolean; staleMs?: number; now?: number } = {}): boolean {
    const lockDir = `${dbFile}.lock`;
    try {
        const stat = fs.lstatSync(lockDir);
        if (!stat.isDirectory()) return false;
        const entries = fs.readdirSync(lockDir);
        if (entries.length > 0) return false;
        const now = options.now ?? Date.now();
        const staleMs = options.staleMs ?? STALE_LOCK_MIN_AGE_MS;
        if (!options.forceEmpty && now - stat.mtimeMs < staleMs) return false;
        fs.rmdirSync(lockDir);
        dbLogger.warn('cleaned stale sqlite lock directory', { lockDir, forceEmpty: !!options.forceEmpty });
        return true;
    } catch (error: any) {
        if (error?.code === 'ENOENT' || error?.code === 'ENOTEMPTY') return false;
        return false;
    }
}

/**
 * Scans a data directory on process startup and removes any orphaned empty `*.sqlite.lock` directories.
 */
export function cleanupStaleSqliteLocks(dataDir: string): string[] {
    const removed: string[] = [];
    try {
        if (!dataDir || !fs.existsSync(dataDir)) return removed;
        for (const entry of fs.readdirSync(dataDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || !entry.name.endsWith('.sqlite.lock')) continue;
            const dbFile = path.join(dataDir, entry.name.slice(0, -'.lock'.length));
            if (cleanupStaleSqliteLock(dbFile, { forceEmpty: true })) {
                cleanedOnStartup.add(path.resolve(dbFile));
                removed.push(path.join(dataDir, entry.name));
            }
        }
    } catch {
        // Best-effort cleanup at startup.
    }
    return removed;
}

const PANEL_DATABASE_SCHEMA = `
            PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};
            CREATE TABLE IF NOT EXISTS panel_meta (section TEXT PRIMARY KEY, revision INTEGER NOT NULL, metadata TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_users (id TEXT PRIMARY KEY, lookup TEXT NOT NULL UNIQUE, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_vouchers (id TEXT PRIMARY KEY, lookup TEXT UNIQUE, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_free_pools (id TEXT PRIMARY KEY, lookup TEXT, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS game_accounts (id TEXT PRIMARY KEY, lookup TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS game_account_owner ON game_accounts(lookup);
            CREATE TABLE IF NOT EXISTS panel_totp (
                actor TEXT PRIMARY KEY, sealed_secret TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL, enabled_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS panel_audit (
                id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
                target TEXT, details TEXT, at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS panel_audit_target ON panel_audit(target, id);
        `;

/** Opens the DB and ensures the schema exists. Retryable: only open/DDL runs here, never user work. */
function openPanelDatabase(file: string): Database {
    const db = new Database(file);
    let opened = false;
    try {
        db.exec(PANEL_DATABASE_SCHEMA);
        opened = true;
        return db;
    } finally {
        if (!opened) { try { db.close(); } catch { /* ignore */ } }
    }
}

/**
 * Opens the DB, transparently recovering from the `node-sqlite3-wasm` failure modes that previously
 * crashed the panel: (1) stale empty `.sqlite.lock` dirs, (2) hot rollback journals left by a
 * crashed writer (surfaces as `disk I/O error`). Recovery is bounded and only retries opening —
 * the caller's `use` callback runs exactly once against a healthy connection, so writes are never
 * replayed.
 */
function openPanelDatabaseWithRecovery(file: string): Database {
    let lastError: unknown;
    for (let attempt = 0; attempt < DB_OPEN_MAX_ATTEMPTS; attempt++) {
        try {
            return openPanelDatabase(file);
        } catch (error) {
            lastError = error;
            if (!isTransientSqliteOpenError(error)) throw error;
            const clearedLock = cleanupStaleSqliteLock(file, { forceEmpty: attempt > 0 });
            let recovered = false;
            if (hasSqliteHotJournal(file)) {
                recovered = recoverPanelDatabaseByCopy(file);
                if (!recovered) recovered = quarantineSqliteJournals(file).length > 0;
            }
            dbLogger.warn('panel database open failed; retrying', {
                attempt: attempt + 1,
                maxAttempts: DB_OPEN_MAX_ATTEMPTS,
                file,
                clearedLock,
                recovered,
                error: String((error as any)?.message || error),
            });
            sleepSync(DB_OPEN_RETRY_DELAY_MS * (attempt + 1));
        }
    }
    throw lastError;
}

export function withPanelDatabase<T>(legacyFile: string, use: (db: Database) => T): T {
    const file = path.resolve(path.dirname(legacyFile), 'panel.sqlite');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try { fs.closeSync(fs.openSync(file, 'wx', 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }

    if (!cleanedOnStartup.has(file)) {
        cleanedOnStartup.add(file);
        cleanupStaleSqliteLock(file, { forceEmpty: true });
    }

    const db = openPanelDatabaseWithRecovery(file);
    try {
        return use(db);
    } finally {
        try { db.close(); } catch { /* ignore */ }
    }
}

export function inPanelTransaction<T>(db: Database, use: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = use();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        if (db.inTransaction) db.exec('ROLLBACK');
        throw error;
    }
}

type Table = 'panel_users' | 'panel_vouchers' | 'panel_free_pools' | 'game_accounts';

export function readRecords<T>(db: Database, table: Table): T[] {
    return db.all(`SELECT payload FROM ${table} ORDER BY rowid`).map(row => JSON.parse(String(row.payload)));
}

export function syncRecords<T extends Row>(db: Database, table: Table, records: T[], lookup: (row: T) => string | null, removeMissing = false): void {
    const ids = new Set(records.map(row => row.id));
    if (ids.size !== records.length) throw new Error('存储记录存在重复标识');
    if (removeMissing) {
        for (const { id } of db.all(`SELECT id FROM ${table}`)) {
            if (!ids.has(String(id))) db.run(`DELETE FROM ${table} WHERE id = ?`, [String(id)]);
        }
    }
    const write = db.prepare(`INSERT INTO ${table} (id, lookup, payload) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET lookup = excluded.lookup, payload = excluded.payload
        WHERE payload <> excluded.payload`);
    try {
        for (const row of records) write.run([row.id, lookup(row), JSON.stringify(row)]);
    } finally {
        write.finalize();
    }
}

export function insertAudit(db: Database, entry: AuditEntry): void {
    db.run('INSERT INTO panel_audit (actor, action, target, details, at) VALUES (?, ?, ?, ?, ?)', [
        entry.actor, entry.action, entry.target ?? null, entry.details ?? null, entry.at,
    ]);
}

export function listPanelAudit(query: { target: string, actor: string, from: number, until: number, before: number }) {
    return withPanelDatabase(getDataFile('panel-users.json'), db => (
        db.all(`SELECT id, actor, action, target, details, at FROM panel_audit
                WHERE id < ? AND at >= ? AND at < ? AND (? = '' OR target = ?)
                AND (? = '' OR actor = ?) ORDER BY id DESC LIMIT 50`, [
            query.before, query.from, query.until, query.target, query.target, query.actor, query.actor,
        ])
    ));
}
