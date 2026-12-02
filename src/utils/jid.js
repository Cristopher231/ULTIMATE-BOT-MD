'use strict';

function normalizeJid(value) {
  if (!value) return '';
  let jid = String(value).trim();
  if (!jid.includes('@')) {
    const digits = jid.replace(/\D/g, '');
    return digits ? `${digits}@s.whatsapp.net` : '';
  }
  const [left, domain] = jid.split('@');
  const user = left.includes(':') ? left.split(':')[0] : left;
  return `${user}@${domain}`;
}

function jidNumber(value) {
  if (!value) return '';
  const jid = normalizeJid(value);
  return jid.split('@')[0];
}

function isGroupJid(value) {
  return /@g\.us$/i.test(String(value || ''));
}

function isLid(value) {
  return /@lid$/i.test(String(value || ''));
}

function isUserJid(value) {
  return /@(s\.whatsapp\.net|lid)$/i.test(String(value || ''));
}

function toJid(value) {
  const raw = String(value || '').trim();
  if (raw.includes('@')) return normalizeJid(raw);
  const digits = raw.replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : '';
}

function uniqueJids(values) {
  const seen = new Set();
  const result = [];
  for (const value of values || []) {
    if (!value) continue;
    const normalized = normalizeJid(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function matchesAnyJid(jids, candidates) {
  const left = new Set(uniqueJids(jids));
  const right = new Set(uniqueJids(candidates));
  for (const jid of left) {
    if (right.has(jid)) return true;
  }
  return false;
}

function samePhone(left, right) {
  const a = normalizeJid(left);
  const b = normalizeJid(right);
  if (!a || !b) return false;
  if (a === b) return true;
  if (/@s\.whatsapp\.net$/i.test(a) && /@s\.whatsapp\.net$/i.test(b)) {
    return jidNumber(a) === jidNumber(b);
  }
  return false;
}

function displayJid(value) {
  const jid = normalizeJid(value);
  return jid ? `+${jidNumber(jid)}` : '';
}

function groupName(metadata, fallback = '') {
  return (metadata && (metadata.subject || metadata.name)) || fallback || 'Grupo';
}

module.exports = {
  normalizeJid,
  jidNumber,
  isGroupJid,
  isLid,
  isUserJid,
  toJid,
  uniqueJids,
  digitsOnly,
  matchesAnyJid,
  samePhone,
  displayJid,
  groupName
};
