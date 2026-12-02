'use strict';

const { getDb, nowIso, transaction } = require('./index');
const { normalizeJid, uniqueJids, matchesAnyJid } = require('../utils/jid');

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
    is_primary: Boolean(row.is_primary),
    jids: uniqueJids([row.jid, ...parseAlt(row)])
  };
}

function allOwners() {
  return getDb().prepare('SELECT * FROM owners ORDER BY is_primary DESC, created_at ASC').all().map(hydrate);
}

function choosePrimaryJid(jids) {
  const list = uniqueJids(jids);
  return list.find((jid) => /@s\.whatsapp\.net$/i.test(jid)) || list.find((jid) => /@lid$/i.test(jid)) || list[0] || '';
}

function findOwnerByJids(jids) {
  return allOwners().find((owner) => matchesAnyJid(owner.jids, jids)) || null;
}

function getPrimaryOwner() {
  return allOwners().find((owner) => owner.is_primary) || null;
}

function hasPrimaryOwner() {
  return Boolean(getPrimaryOwner());
}

function ensurePrimaryOwner(jid, name = null) {
  const normalized = normalizeJid(jid);
  if (!normalized) throw new Error('El JID del propietario principal no es válido.');
  if (getPrimaryOwner()) return getPrimaryOwner();

  const existing = findOwnerByJids([normalized]);
  if (existing) {
    getDb().prepare('UPDATE owners SET is_primary = 1, name = COALESCE(?, name) WHERE jid = ?').run(name, existing.jid);
    return getPrimaryOwner();
  }

  getDb()
    .prepare('INSERT INTO owners (jid, alt_jids, name, is_primary, added_by, created_at) VALUES (?, ?, ?, 1, ?, ?)')
    .run(normalized, JSON.stringify([]), name, 'config', nowIso());
  return getPrimaryOwner();
}

function addOwner(jids, { name = null, addedBy = null, isPrimary = false } = {}) {
  const list = uniqueJids(jids);
  if (!list.length) throw new Error('No se indicó un JID válido.');

  return transaction(() => {
    const existing = findOwnerByJids(list);
    if (existing) {
      const merged = uniqueJids([...existing.jids, ...list]);
      const primary = existing.is_primary ? existing.jid : choosePrimaryJid(merged);
      const alt = merged.filter((jid) => jid !== primary);
      getDb()
        .prepare('UPDATE owners SET jid = ?, alt_jids = ?, name = COALESCE(?, name), is_primary = ? WHERE jid = ?')
        .run(primary, JSON.stringify(alt), name, existing.is_primary || isPrimary ? 1 : 0, existing.jid);
      return findOwnerByJids(merged);
    }

    if (isPrimary && hasPrimaryOwner()) {
      throw new Error('Ya existe un propietario principal. Usa #delowner solo para secundarios.');
    }

    const primary = choosePrimaryJid(list);
    const alt = list.filter((jid) => jid !== primary);
    getDb()
      .prepare('INSERT INTO owners (jid, alt_jids, name, is_primary, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(primary, JSON.stringify(alt), name, isPrimary ? 1 : 0, addedBy, nowIso());
    return findOwnerByJids(list);
  });
}

function removeOwner(jids) {
  const owner = findOwnerByJids(jids);
  if (!owner) return { removed: false, reason: 'not_found' };
  if (owner.is_primary) return { removed: false, reason: 'primary' };
  getDb().prepare('DELETE FROM owners WHERE jid = ?').run(owner.jid);
  return { removed: true, owner };
}

function listOwners() {
  return allOwners();
}

function isOwnerJids(jids) {
  return Boolean(findOwnerByJids(jids));
}

function isPrimaryJids(jids) {
  const owner = findOwnerByJids(jids);
  return Boolean(owner && owner.is_primary);
}

function seedEnvironmentOwners(primaryNumber = '', secondaryNumbers = []) {
  if (primaryNumber && /^\d{8,15}$/.test(primaryNumber)) {
    ensurePrimaryOwner(`${primaryNumber}@s.whatsapp.net`, 'Propietario principal');
  }
  for (const number of secondaryNumbers || []) {
    if (!/^\d{8,15}$/.test(number)) continue;
    addOwner([`${number}@s.whatsapp.net`], { name: 'Propietario secundario', addedBy: 'config' });
  }
}

module.exports = {
  hydrate,
  allOwners,
  findOwnerByJids,
  getPrimaryOwner,
  hasPrimaryOwner,
  ensurePrimaryOwner,
  addOwner,
  removeOwner,
  listOwners,
  isOwnerJids,
  isPrimaryJids,
  seedEnvironmentOwners
};
