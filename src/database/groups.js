'use strict';

const { getDb, nowIso } = require('./index');
const { normalizeJid } = require('../utils/jid');

const SETTING_COLUMNS = new Set([
  'welcome',
  'goodbye',
  'antilink',
  'antispam',
  'antifake',
  'welcome_text',
  'goodbye_text'
]);

function hydrate(row) {
  if (!row) return null;
  return {
    ...row,
    welcome: Boolean(row.welcome),
    goodbye: Boolean(row.goodbye),
    antilink: Boolean(row.antilink),
    antispam: Boolean(row.antispam),
    antifake: Boolean(row.antifake)
  };
}

function ensureGroup(jid, subject = null) {
  const groupJid = normalizeJid(jid);
  if (!groupJid) return null;
  const existing = getDb().prepare('SELECT * FROM groups WHERE jid = ?').get(groupJid);
  const timestamp = nowIso();

  if (existing) {
    if (subject && subject !== existing.subject) {
      getDb().prepare('UPDATE groups SET subject = ?, updated_at = ? WHERE jid = ?').run(subject, timestamp, groupJid);
    }
    return getGroup(groupJid);
  }

  getDb()
    .prepare(
      `INSERT INTO groups (jid, subject, welcome, goodbye, antilink, antispam, antifake, created_at, updated_at)
       VALUES (?, ?, 0, 0, 0, 0, 0, ?, ?)`
    )
    .run(groupJid, subject, timestamp, timestamp);
  return getGroup(groupJid);
}

function getGroup(jid) {
  return hydrate(getDb().prepare('SELECT * FROM groups WHERE jid = ?').get(normalizeJid(jid)));
}

function updateGroupSetting(jid, key, value) {
  if (!SETTING_COLUMNS.has(key)) throw new Error(`Ajuste de grupo no permitido: ${key}`);
  ensureGroup(jid);
  const groupJid = normalizeJid(jid);
  const normalized = key.endsWith('_text') ? String(value ?? '') : value ? 1 : 0;
  getDb().prepare(`UPDATE groups SET ${key} = ?, updated_at = ? WHERE jid = ?`).run(normalized, nowIso(), groupJid);
  return getGroup(groupJid);
}

function getGroupSetting(jid, key) {
  const group = getGroup(jid);
  if (!group) return false;
  return group[key];
}

function listGroups(limit = 100) {
  return getDb()
    .prepare('SELECT * FROM groups ORDER BY updated_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(500, Number(limit) || 100)))
    .map(hydrate);
}

function getAllGroups() {
  return getDb().prepare('SELECT * FROM groups ORDER BY subject COLLATE NOCASE ASC').all().map(hydrate);
}

function countGroups() {
  return Number(getDb().prepare('SELECT COUNT(*) AS count FROM groups').get().count) || 0;
}

function deleteGroup(jid) {
  getDb().prepare('DELETE FROM groups WHERE jid = ?').run(normalizeJid(jid));
}

module.exports = {
  SETTING_COLUMNS,
  hydrate,
  ensureGroup,
  getGroup,
  getGroupSetting,
  updateGroupSetting,
  listGroups,
  getAllGroups,
  countGroups,
  deleteGroup
};
