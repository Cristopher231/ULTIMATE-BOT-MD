'use strict';

const { getDb, nowIso } = require('./index');

let writes = 0;

function increment(key, amount = 1) {
  getDb()
    .prepare(
      `INSERT INTO stats (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = value + excluded.value`
    )
    .run(String(key), Math.trunc(Number(amount) || 0));
}

function recordCommand({ userJid, groupJid = null, command, args = '', success = true }) {
  getDb()
    .prepare('INSERT INTO command_history (user_jid, group_jid, command, args, success, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userJid || null, groupJid || null, String(command || 'unknown'), String(args || '').slice(0, 500), success ? 1 : 0, nowIso());

  increment('commands_total', 1);
  increment(success ? 'commands_success' : 'commands_failed', 1);
  increment(`command:${String(command || 'unknown').toLowerCase()}`, 1);

  writes += 1;
  if (writes % 100 === 0) {
    getDb()
      .prepare(
        'DELETE FROM command_history WHERE id NOT IN (SELECT id FROM command_history ORDER BY id DESC LIMIT 10000)'
      )
      .run();
  }
}

function getRecentCommands(limit = 10) {
  return getDb()
    .prepare('SELECT * FROM command_history ORDER BY id DESC LIMIT ?')
    .all(Math.max(1, Math.min(50, Number(limit) || 10)));
}

function getCommandUsage(limit = 10) {
  return getDb()
    .prepare('SELECT command, COUNT(*) AS uses FROM command_history GROUP BY command ORDER BY uses DESC LIMIT ?')
    .all(Math.max(1, Math.min(50, Number(limit) || 10)));
}

function getTopCommands(limit = 10) {
  return getDb()
    .prepare(
      `SELECT key, value FROM stats
       WHERE key LIKE 'command:%'
       ORDER BY value DESC LIMIT ?`
    )
    .all(Math.max(1, Math.min(50, Number(limit) || 10)))
    .map((row) => ({ command: row.key.replace('command:', ''), uses: Number(row.value) }));
}

function getStats() {
  const db = getDb();
  const count = (table, where = '') => Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table} ${where}`).get().count) || 0;
  return {
    commandsTotal: Number((db.prepare("SELECT value FROM stats WHERE key = 'commands_total'").get() || {}).value) || 0,
    commandsToday:
      Number(
        (
          db
            .prepare("SELECT COUNT(*) AS count FROM command_history WHERE created_at >= datetime('now', '-1 day')")
            .get() || {}
        ).count
      ) || 0,
    users: count('users'),
    registered: count('users', 'WHERE registered = 1'),
    groups: count('groups'),
    owners: count('owners'),
    blocked: count('blocked_users'),
    warnings: count('warnings'),
    specialTags: count('special_tags'),
    activePranks: count('pranks', 'WHERE active = 1'),
    transactions: count('transactions'),
    history: count('command_history')
  };
}

function getDatabaseSize() {
  try {
    return Number(getDb().prepare('SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()').get().size) || 0;
  } catch {
    return 0;
  }
}

module.exports = {
  increment,
  recordCommand,
  getRecentCommands,
  getCommandUsage,
  getTopCommands,
  getStats,
  getDatabaseSize
};
