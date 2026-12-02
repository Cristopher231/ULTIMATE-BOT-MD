'use strict';

const config = require('../config');
const { getDb, nowIso, transaction } = require('./index');

const DEFAULTS = {
  bot_name: config.botName,
  bot_bio: 'Bot modular de WhatsApp Multi-Device',
  active_prefix: config.defaultPrefix,
  disabled_commands: '[]',
  maintenance: '0',
  language: 'es',
  donate_text: config.donations.text,
  donate_link: config.donations.link,
  script_url: config.repoUrl
};

function ensureDefaults() {
  const db = getDb();
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
  transaction(() => {
    for (const [key, value] of Object.entries(DEFAULTS)) insert.run(key, String(value ?? ''), nowIso());
  });
}

function getSetting(key, fallback = '') {
  ensureDefaults();
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(String(key));
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  ensureDefaults();
  getDb()
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(String(key), String(value ?? ''), nowIso());
  return getSetting(key, '');
}

function getBool(key, fallback = false) {
  const value = getSetting(key, fallback ? '1' : '0');
  return ['1', 'true', 'yes', 'on', 'si', 'sí'].includes(String(value).toLowerCase());
}

function setBool(key, value) {
  setSetting(key, value ? '1' : '0');
}

function getJson(key, fallback) {
  const raw = getSetting(key, '');
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function setJson(key, value) {
  setSetting(key, JSON.stringify(value));
}

function getBotName() {
  return getSetting('bot_name', config.botName) || config.botName;
}

function getBotBio() {
  return getSetting('bot_bio', 'Bot modular de WhatsApp Multi-Device');
}

function getActivePrefix() {
  const prefix = getSetting('active_prefix', config.defaultPrefix);
  return prefix || config.defaultPrefix;
}

function setActivePrefix(prefix) {
  setSetting('active_prefix', prefix);
}

function getAcceptedPrefixes() {
  return [...new Set([...config.prefixes, getActivePrefix()].filter(Boolean))];
}

function isMaintenance() {
  return getBool('maintenance', false);
}

function setMaintenance(value) {
  setBool('maintenance', value);
}

function getDisabledCommands() {
  const list = getJson('disabled_commands', []);
  return Array.isArray(list) ? list.map((item) => String(item).toLowerCase()) : [];
}

function setDisabledCommands(list) {
  setJson('disabled_commands', [...new Set((list || []).map((item) => String(item).toLowerCase()))].sort());
}

function isCommandDisabled(name) {
  return getDisabledCommands().includes(String(name).toLowerCase());
}

module.exports = {
  DEFAULTS,
  ensureDefaults,
  getSetting,
  setSetting,
  getBool,
  setBool,
  getJson,
  setJson,
  getBotName,
  getBotBio,
  getActivePrefix,
  setActivePrefix,
  getAcceptedPrefixes,
  isMaintenance,
  setMaintenance,
  getDisabledCommands,
  setDisabledCommands,
  isCommandDisabled
};
