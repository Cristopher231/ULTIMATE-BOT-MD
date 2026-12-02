'use strict';

const migrations = [
  {
    version: 1,
    up: `
      CREATE TABLE IF NOT EXISTS users (
        jid TEXT PRIMARY KEY,
        alt_jids TEXT NOT NULL DEFAULT '[]',
        push_name TEXT,
        registered INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_seen TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS owners (
        jid TEXT PRIMARY KEY,
        alt_jids TEXT NOT NULL DEFAULT '[]',
        name TEXT,
        is_primary INTEGER NOT NULL DEFAULT 0,
        added_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_owners_primary
        ON owners(is_primary) WHERE is_primary = 1;

      CREATE TABLE IF NOT EXISTS groups (
        jid TEXT PRIMARY KEY,
        subject TEXT,
        welcome INTEGER NOT NULL DEFAULT 0,
        goodbye INTEGER NOT NULL DEFAULT 0,
        antilink INTEGER NOT NULL DEFAULT 0,
        antispam INTEGER NOT NULL DEFAULT 0,
        antifake INTEGER NOT NULL DEFAULT 0,
        welcome_text TEXT,
        goodbye_text TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS economy (
        jid TEXT PRIMARY KEY,
        coins INTEGER NOT NULL DEFAULT 0,
        bank INTEGER NOT NULL DEFAULT 0,
        xp INTEGER NOT NULL DEFAULT 0,
        level INTEGER NOT NULL DEFAULT 1,
        last_daily TEXT,
        last_work TEXT,
        last_mine TEXT,
        last_claim TEXT,
        last_rob TEXT,
        last_crime TEXT,
        last_casino TEXT,
        last_slut TEXT,
        last_game TEXT,
        last_level_claim INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory (
        jid TEXT NOT NULL,
        item_id TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (jid, item_id)
      );

      CREATE TABLE IF NOT EXISTS warnings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_jid TEXT NOT NULL,
        user_jid TEXT NOT NULL,
        alt_jids TEXT NOT NULL DEFAULT '[]',
        reason TEXT,
        warned_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_warnings_group_user ON warnings(group_jid, user_jid);

      CREATE TABLE IF NOT EXISTS blocked_users (
        jid TEXT PRIMARY KEY,
        alt_jids TEXT NOT NULL DEFAULT '[]',
        kind TEXT NOT NULL DEFAULT 'ban',
        reason TEXT,
        blocked_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS special_tags (
        jid TEXT PRIMARY KEY,
        alt_jids TEXT NOT NULL DEFAULT '[]',
        reason TEXT,
        added_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pranks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        target_jids TEXT NOT NULL,
        group_jid TEXT,
        data TEXT NOT NULL DEFAULT '{}',
        expires_at INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pranks_active ON pranks(active, expires_at);

      CREATE TABLE IF NOT EXISTS command_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_jid TEXT,
        group_jid TEXT,
        command TEXT NOT NULL,
        args TEXT,
        success INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_history_created ON command_history(created_at);

      CREATE TABLE IF NOT EXISTS cooldowns (
        key TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS stats (
        key TEXT PRIMARY KEY,
        value INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS mutes (
        group_jid TEXT NOT NULL,
        user_jid TEXT NOT NULL,
        alt_jids TEXT NOT NULL DEFAULT '[]',
        until INTEGER NOT NULL,
        muted_by TEXT,
        reason TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (group_jid, user_jid)
      );

      CREATE TABLE IF NOT EXISTS game_sessions (
        key TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_jid TEXT,
        to_jid TEXT,
        amount INTEGER NOT NULL,
        type TEXT NOT NULL,
        meta TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at);
    `
  }
];

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((row) => Number(row.version))
  );

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.up);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        new Date().toISOString()
      );
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // La transacción ya pudo haber sido revertida por SQLite.
      }
      throw error;
    }
  }
}

module.exports = { migrations, migrate };
