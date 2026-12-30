const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    cleanupStaleSqliteLock,
    cleanupStaleSqliteLocks,
    withPanelDatabase,
    isTransientSqliteOpenError,
    hasSqliteHotJournal,
    quarantineSqliteJournals,
} = require('../dist/models/panel-database');

test('cleanupStaleSqliteLocks removes orphaned empty .sqlite.lock directories and preserves non-empty ones', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-lock-'));
    try {
        const emptyLock = path.join(dir, 'panel.sqlite.lock');
        const nonEmptyLock = path.join(dir, 'other.sqlite.lock');
        fs.mkdirSync(emptyLock);
        fs.mkdirSync(nonEmptyLock);
        fs.writeFileSync(path.join(nonEmptyLock, 'keep.txt'), 'do-not-delete', 'utf8');

        const removed = cleanupStaleSqliteLocks(dir);
        assert.deepEqual(removed, [emptyLock]);
        assert.equal(fs.existsSync(emptyLock), false);
        assert.equal(fs.existsSync(nonEmptyLock), true);
        assert.equal(fs.existsSync(path.join(nonEmptyLock, 'keep.txt')), true);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('withPanelDatabase recovers cleanly when an orphaned empty panel.sqlite.lock exists on startup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-recover-'));
    try {
        const legacyFile = path.join(dir, 'panel-users.json');
        const lockDir = path.join(dir, 'panel.sqlite.lock');
        fs.mkdirSync(lockDir);

        const row = withPanelDatabase(legacyFile, db => {
            db.run("INSERT OR REPLACE INTO panel_meta(section, revision, metadata) VALUES('probe', 1, '{}')");
            return db.get("SELECT revision FROM panel_meta WHERE section = 'probe'");
        });

        assert.equal(Number(row.revision), 1);
        assert.equal(fs.existsSync(lockDir), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('cleanupStaleSqliteLock respects staleMs age threshold when forceEmpty is false', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-age-'));
    try {
        const dbFile = path.join(dir, 'panel.sqlite');
        const lockDir = `${dbFile}.lock`;
        fs.mkdirSync(lockDir);

        const freshTime = fs.statSync(lockDir).mtimeMs;
        assert.equal(cleanupStaleSqliteLock(dbFile, { forceEmpty: false, staleMs: 10_000, now: freshTime + 2_000 }), false);
        assert.equal(fs.existsSync(lockDir), true);

        assert.equal(cleanupStaleSqliteLock(dbFile, { forceEmpty: false, staleMs: 10_000, now: freshTime + 15_000 }), true);
        assert.equal(fs.existsSync(lockDir), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('isTransientSqliteOpenError treats disk I/O / locked as retryable and business errors as fatal', () => {
    assert.equal(isTransientSqliteOpenError(new Error('disk I/O error')), true);
    assert.equal(isTransientSqliteOpenError(new Error('SQLITE_IOERR: disk I/O error')), true);
    assert.equal(isTransientSqliteOpenError(new Error('database is locked')), true);
    assert.equal(isTransientSqliteOpenError(new Error('SQLITE_BUSY')), true);
    assert.equal(isTransientSqliteOpenError(new Error('no such table: panel_meta')), false);
    assert.equal(isTransientSqliteOpenError(new Error('UNIQUE constraint failed')), false);
    assert.equal(isTransientSqliteOpenError(null), false);
});

test('quarantineSqliteJournals renames journal/wal sidecars with a .bak suffix and reports them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-journal-'));
    try {
        const dbFile = path.join(dir, 'panel.sqlite');
        fs.writeFileSync(dbFile, 'main', 'utf8');
        fs.writeFileSync(`${dbFile}-journal`, 'hot', 'utf8');
        fs.writeFileSync(`${dbFile}-wal`, 'wal', 'utf8');
        assert.equal(hasSqliteHotJournal(dbFile), true);

        const moved = quarantineSqliteJournals(dbFile);
        assert.equal(moved.length, 2);
        assert.equal(fs.existsSync(`${dbFile}-journal`), false);
        assert.equal(fs.existsSync(`${dbFile}-wal`), false);
        for (const dest of moved) {
            assert.match(dest, /\.bak-\d+$/);
            assert.equal(fs.existsSync(dest), true);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('withPanelDatabase survives a leftover empty (non-hot) journal file on reopen', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-emptyjournal-'));
    try {
        const legacyFile = path.join(dir, 'panel-users.json');
        withPanelDatabase(legacyFile, db => {
            db.run("INSERT OR REPLACE INTO panel_meta(section, revision, metadata) VALUES('probe', 7, '{}')");
        });
        // simulate a zero-length journal leftover; SQLite must ignore it (or recovery must self-heal)
        const dbFile = path.join(dir, 'panel.sqlite');
        fs.writeFileSync(`${dbFile}-journal`, '');
        const row = withPanelDatabase(legacyFile, db => db.get("SELECT revision FROM panel_meta WHERE section = 'probe'"));
        assert.equal(Number(row.revision), 7);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
