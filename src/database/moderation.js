'use strict';

const { getDb, nowIso, transaction } = require('./index');
const { uniqueJids, matchesAnyJid } = require('../utils/jid');

function parseAlt(row) {
  try {
    const value = JSON.parse(row.alt_jids || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function hydrate(row) {
  if (!row) return null;
  // blocked_users y special_tags usan jid; warnings y mutes usan user_jid.
  const primary = row.jid || row.user_jid || '';
  return {
    ...row,
    jids: uniqueJids([primary, ...parseAlt(row)])
  };
}

function choosePrimaryJid(jids) {
  const list = uniqueJids(jids);
  return list.find((jid) => /@s\.whatsapp\.net$/i.test(jid)) || list.find((jid) => /@lid$/i.test(jid)) || list[0] || '';
}

function blockUser(jids, { kind = 'ban', reason = '', blockedBy = null } = {}) {
  const list = uniqueJids(jids);
  if (!list.length) throw new Error('No hay un usuario válido para bloquear.');
  return transaction(() => {
    const existing = listBlocked().find((item) => matchesAnyJid(item.jids, list));
    if (existing) {
      getDb()
        .prepare('UPDATE blocked_users SET kind = ?, reason = ?, blocked_by = ? WHERE jid = ?')
        .run(kind, reason, blockedBy, existing.jid);
      return listBlocked().find((item) => item.jid === existing.jid);
    }
    const primary = choosePrimaryJid(list);
    const alt = list.filter((jid) => jid !== primary);
    getDb()
      .prepare(
        'INSERT INTO blocked_users (jid, alt_jids, kind, reason, blocked_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(primary, JSON.stringify(alt), kind, reason, blockedBy, nowIso());
    return listBlocked().find((item) => item.jid === primary);
  });
}

function unblockUser(jids) {
  const entry = listBlocked().find((item) => matchesAnyJid(item.jids, jids));
  if (!entry) return { removed: false };
  getDb().prepare('DELETE FROM blocked_users WHERE jid = ?').run(entry.jid);
  return { removed: true, entry };
}

function isBlocked(jids) {
  return listBlocked().find((item) => matchesAnyJid(item.jids, jids)) || null;
}

function listBlocked() {
  return getDb().prepare('SELECT * FROM blocked_users ORDER BY created_at DESC').all().map(hydrate);
}

function addWarning({ groupJid, userJids, reason, warnedBy }) {
  const list = uniqueJids(userJids);
  if (!list.length) throw new Error('No hay un usuario válido para advertir.');
  const primary = choosePrimaryJid(list);
  const alt = list.filter((jid) => jid !== primary);
  const result = getDb()
    .prepare(
      'INSERT INTO warnings (group_jid, user_jid, alt_jids, reason, warned_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(groupJid, primary, JSON.stringify(alt), reason || 'Sin motivo', warnedBy, nowIso());
  return { id: Number(result.lastInsertRowid), count: countWarnings(groupJid, list) };
}

function listWarnings(groupJid, userJids = null) {
  const rows = getDb()
    .prepare('SELECT * FROM warnings WHERE group_jid = ? ORDER BY created_at DESC')
    .all(groupJid)
    .map(hydrate);
  if (!userJids) return rows;
  return rows.filter((row) => matchesAnyJid(row.jids, userJids));
}

function countWarnings(groupJid, userJids) {
  return listWarnings(groupJid, userJids).length;
}

function clearWarnings(groupJid, userJids) {
  const rows = listWarnings(groupJid, userJids);
  if (!rows.length) return 0;
  const statement = getDb().prepare('DELETE FROM warnings WHERE id = ?');
  transaction(() => {
    for (const row of rows) statement.run(row.id);
  });
  return rows.length;
}

function muteUser({ groupJid, userJids, until, mutedBy, reason = '' }) {
  const list = uniqueJids(userJids);
  if (!list.length) throw new Error('No hay un usuario válido para silenciar.');
  const primary = choosePrimaryJid(list);
  const alt = list.filter((jid) => jid !== primary);
  getDb()
    .prepare(
      `INSERT INTO mutes (group_jid, user_jid, alt_jids, until, muted_by, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(group_jid, user_jid) DO UPDATE SET
         alt_jids = excluded.alt_jids,
         until = excluded.until,
         muted_by = excluded.muted_by,
         reason = excluded.reason,
         created_at = excluded.created_at`
    )
    .run(groupJid, primary, JSON.stringify(alt), until, mutedBy, reason, nowIso());
  return { jid: primary, until };
}

function getMute(groupJid, userJids) {
  const now = Date.now();
  const rows = getDb()
    .prepare('SELECT * FROM mutes WHERE group_jid = ? AND until > ?')
    .all(groupJid, now)
    .map(hydrate);
  return rows.find((row) => matchesAnyJid(row.jids, userJids)) || null;
}

function listMutes(groupJid) {
  return getDb()
    .prepare('SELECT * FROM mutes WHERE group_jid = ? AND until > ? ORDER BY until ASC')
    .all(groupJid, Date.now())
    .map(hydrate);
}

function unmuteUser(groupJid, userJids) {
  const rows = getDb().prepare('SELECT * FROM mutes WHERE group_jid = ?').all(groupJid).map(hydrate);
  const row = rows.find((entry) => matchesAnyJid(entry.jids, userJids));
  if (!row) return false;
  getDb().prepare('DELETE FROM mutes WHERE group_jid = ? AND user_jid = ?').run(groupJid, row.user_jid);
  return true;
}

function pruneMutes() {
  getDb().prepare('DELETE FROM mutes WHERE until <= ?').run(Date.now());
}

function addSpecialTag({ userJids, reason = '', addedBy = null }) {
  const list = uniqueJids(userJids);
  if (!list.length) throw new Error('No hay un usuario válido.');
  const existing = getSpecialTag(list);
  if (existing) {
    getDb().prepare('UPDATE special_tags SET reason = ?, added_by = ? WHERE jid = ?').run(reason, addedBy, existing.jid);
    return getSpecialTag(list);
  }
  const primary = choosePrimaryJid(list);
  const alt = list.filter((jid) => jid !== primary);
  getDb()
    .prepare('INSERT INTO special_tags (jid, alt_jids, reason, added_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(primary, JSON.stringify(alt), reason, addedBy, nowIso());
  return getSpecialTag(list);
}

function removeSpecialTag(jids) {
  const entry = getSpecialTag(jids);
  if (!entry) return false;
  getDb().prepare('DELETE FROM special_tags WHERE jid = ?').run(entry.jid);
  return true;
}

function getSpecialTag(jids) {
  return listSpecialTags().find((item) => matchesAnyJid(item.jids, jids)) || null;
}

function listSpecialTags() {
  return getDb().prepare('SELECT * FROM special_tags ORDER BY created_at DESC').all().map(hydrate);
}

function getModerationCounts() {
  const db = getDb();
  return {
    blocked: Number(db.prepare('SELECT COUNT(*) AS count FROM blocked_users').get().count) || 0,
    warnings: Number(db.prepare('SELECT COUNT(*) AS count FROM warnings').get().count) || 0,
    specialTags: Number(db.prepare('SELECT COUNT(*) AS count FROM special_tags').get().count) || 0,
    mutes: Number(db.prepare('SELECT COUNT(*) AS count FROM mutes WHERE until > ?').get(Date.now()).count) || 0
  };
}

module.exports = {
  choosePrimaryJid,
  blockUser,
  unblockUser,
  isBlocked,
  listBlocked,
  addWarning,
  listWarnings,
  countWarnings,
  clearWarnings,
  muteUser,
  getMute,
  listMutes,
  unmuteUser,
  pruneMutes,
  addSpecialTag,
  removeSpecialTag,
  getSpecialTag,
  listSpecialTags,
  getModerationCounts
};
