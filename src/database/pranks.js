'use strict';

const { getDb, nowIso, transaction } = require('./index');
const { uniqueJids, matchesAnyJid } = require('../utils/jid');

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value || '');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function hydrate(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    active: Boolean(row.active),
    expires_at: Number(row.expires_at),
    target_jids: parseJson(row.target_jids, []),
    data: parseJson(row.data, {})
  };
}

function createPrank({ type, targetJids, groupJid = null, durationMs = 0, data = {}, createdBy = null }) {
  const targets = uniqueJids(targetJids);
  if (!targets.length) throw new Error('No hay un objetivo válido.');
  const expiresAt = Date.now() + Math.max(0, Number(durationMs) || 0);
  const result = getDb()
    .prepare(
      `INSERT INTO pranks (type, target_jids, group_jid, data, expires_at, active, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .run(String(type), JSON.stringify(targets), groupJid || null, JSON.stringify(data), expiresAt, createdBy, nowIso());
  return hydrate(getDb().prepare('SELECT * FROM pranks WHERE id = ?').get(Number(result.lastInsertRowid)));
}

function purgeExpired() {
  getDb().prepare('UPDATE pranks SET active = 0 WHERE active = 1 AND expires_at <= ?').run(Date.now());
}

function listActive(groupJid = null) {
  purgeExpired();
  const rows = getDb()
    .prepare('SELECT * FROM pranks WHERE active = 1 AND expires_at > ? ORDER BY created_at DESC')
    .all(Date.now())
    .map(hydrate);
  if (!groupJid) return rows;
  return rows.filter((row) => !row.group_jid || row.group_jid === groupJid);
}

function findActive(type, targetJids, groupJid = null) {
  purgeExpired();
  const rows = getDb()
    .prepare('SELECT * FROM pranks WHERE active = 1 AND type = ? AND expires_at > ? ORDER BY id DESC')
    .all(String(type), Date.now())
    .map(hydrate);

  return (
    rows.find((row) => {
      const groupMatches = !row.group_jid || !groupJid || row.group_jid === groupJid;
      return groupMatches && matchesAnyJid(row.target_jids, targetJids);
    }) || null
  );
}

function deactivatePrank({ type, targetJids, groupJid = null }) {
  purgeExpired();
  const rows = getDb()
    .prepare('SELECT * FROM pranks WHERE active = 1 AND type = ?')
    .all(String(type))
    .map(hydrate)
    .filter((row) => {
      const groupMatches = !groupJid || !row.group_jid || row.group_jid === groupJid;
      return groupMatches && matchesAnyJid(row.target_jids, targetJids);
    });
  if (!rows.length) return 0;
  const statement = getDb().prepare('UPDATE pranks SET active = 0 WHERE id = ?');
  transaction(() => {
    for (const row of rows) statement.run(row.id);
  });
  return rows.length;
}

function deactivateAllForTarget(targetJids, groupJid = null) {
  purgeExpired();
  const rows = getDb()
    .prepare('SELECT * FROM pranks WHERE active = 1')
    .all()
    .map(hydrate)
    .filter((row) => {
      const groupMatches = !groupJid || !row.group_jid || row.group_jid === groupJid;
      return groupMatches && matchesAnyJid(row.target_jids, targetJids);
    });
  if (!rows.length) return 0;
  const statement = getDb().prepare('UPDATE pranks SET active = 0 WHERE id = ?');
  transaction(() => {
    for (const row of rows) statement.run(row.id);
  });
  return rows.length;
}

function updatePrankData(id, data) {
  getDb().prepare('UPDATE pranks SET data = ? WHERE id = ?').run(JSON.stringify(data || {}), Number(id));
}

function countActive() {
  purgeExpired();
  return Number(getDb().prepare('SELECT COUNT(*) AS count FROM pranks WHERE active = 1 AND expires_at > ?').get(Date.now()).count) || 0;
}

module.exports = {
  hydrate,
  createPrank,
  purgeExpired,
  listActive,
  findActive,
  deactivatePrank,
  deactivateAllForTarget,
  updatePrankData,
  countActive
};
