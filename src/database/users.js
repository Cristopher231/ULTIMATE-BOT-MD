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
  return {
    ...row,
    registered: Boolean(row.registered),
    jids: uniqueJids([row.jid, ...parseAlt(row)])
  };
}

function allUsers() {
  return getDb().prepare('SELECT * FROM users').all().map(hydrate);
}

function findUserByJids(jids) {
  const list = uniqueJids(jids);
  if (!list.length) return null;

  for (const jid of list) {
    const exact = getDb().prepare('SELECT * FROM users WHERE jid = ?').get(jid);
    if (exact) return hydrate(exact);
  }

  return allUsers().find((user) => matchesAnyJid(user.jids, list)) || null;
}

function choosePrimaryJid(jids) {
  const list = uniqueJids(jids);
  return list.find((jid) => /@s\.whatsapp\.net$/i.test(jid)) || list.find((jid) => /@lid$/i.test(jid)) || list[0] || '';
}

function touchUser(jids, pushName = null) {
  const list = uniqueJids(jids);
  if (!list.length) return null;
  const existing = findUserByJids(list);
  const timestamp = nowIso();

  if (existing) {
    const merged = uniqueJids([...existing.jids, ...list]);
    const primary = choosePrimaryJid(merged);
    const alt = merged.filter((jid) => jid !== primary);
    getDb()
      .prepare('UPDATE users SET jid = ?, alt_jids = ?, push_name = COALESCE(?, push_name), last_seen = ? WHERE jid = ?')
      .run(primary, JSON.stringify(alt), pushName || null, timestamp, existing.jid);
    return findUserByJids(merged);
  }

  const primary = choosePrimaryJid(list);
  const alt = list.filter((jid) => jid !== primary);
  getDb()
    .prepare('INSERT INTO users (jid, alt_jids, push_name, registered, created_at, last_seen) VALUES (?, ?, ?, 0, ?, ?)')
    .run(primary, JSON.stringify(alt), pushName || null, timestamp, timestamp);
  return findUserByJids(list);
}

function registerUser(jids, pushName = null) {
  return transaction(() => {
    const user = touchUser(jids, pushName);
    if (!user) throw new Error('No se pudo registrar el usuario.');
    getDb().prepare('UPDATE users SET registered = 1, last_seen = ? WHERE jid = ?').run(nowIso(), user.jid);
    return findUserByJids(user.jids);
  });
}

function isRegistered(jids) {
  const user = findUserByJids(jids);
  return Boolean(user && user.registered);
}

function getUserByJids(jids) {
  return findUserByJids(jids);
}

function getUserCount() {
  return Number(getDb().prepare('SELECT COUNT(*) AS count FROM users').get().count) || 0;
}

function getRegisteredCount() {
  return Number(getDb().prepare('SELECT COUNT(*) AS count FROM users WHERE registered = 1').get().count) || 0;
}

function listRecentUsers(limit = 10) {
  return getDb()
    .prepare('SELECT * FROM users ORDER BY last_seen DESC LIMIT ?')
    .all(Math.max(1, Math.min(100, Number(limit) || 10)))
    .map(hydrate);
}

module.exports = {
  hydrate,
  allUsers,
  findUserByJids,
  touchUser,
  registerUser,
  isRegistered,
  getUserByJids,
  getUserCount,
  getRegisteredCount,
  listRecentUsers
};
