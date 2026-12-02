'use strict';

const { getDb, nowIso, transaction } = require('./index');
const { findUserByJids, touchUser } = require('./users');
const { randomInt } = require('../utils/time');

const SHOP_ITEMS = [
  { id: 'picopala', name: 'Pico de diamante', price: 2500, description: 'Herramienta legendaria para minar.' },
  { id: 'loteria', name: 'Boleto de la suerte', price: 800, description: 'Un amuleto para tus apuestas.' },
  { id: 'mascota', name: 'Mascota virtual', price: 1500, description: 'Compañía para tu perfil.' },
  { id: 'corona', name: 'Corona de cartón', price: 5000, description: 'Elegancia simbólica para el ranking.' },
  { id: 'pocion', name: 'Poción de energía', price: 600, description: 'Objeto coleccionable de la tienda.' }
];

const COOLDOWN_FIELDS = new Set([
  'last_daily',
  'last_work',
  'last_mine',
  'last_claim',
  'last_rob',
  'last_crime',
  'last_casino',
  'last_slut',
  'last_game'
]);

function findItem(itemId) {
  return SHOP_ITEMS.find((item) => item.id === String(itemId || '').toLowerCase()) || null;
}

function hydrate(row) {
  if (!row) return null;
  return {
    ...row,
    coins: Number(row.coins) || 0,
    bank: Number(row.bank) || 0,
    xp: Number(row.xp) || 0,
    level: Number(row.level) || 1,
    last_level_claim: Number(row.last_level_claim) || 0
  };
}

function canonicalJid(jids) {
  const user = findUserByJids(jids) || touchUser(jids);
  return user ? user.jid : '';
}

function ensureAccount(jids) {
  return transaction(() => {
    const jid = canonicalJid(jids);
    if (!jid) throw new Error('No se pudo identificar al usuario.');
    getDb()
      .prepare('INSERT OR IGNORE INTO economy (jid, updated_at) VALUES (?, ?)')
      .run(jid, nowIso());
    return hydrate(getDb().prepare('SELECT * FROM economy WHERE jid = ?').get(jid));
  });
}

function getAccount(jids) {
  return ensureAccount(jids);
}

function accountByJid(jid) {
  return hydrate(getDb().prepare('SELECT * FROM economy WHERE jid = ?').get(jid));
}

function levelForXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 100)) + 1);
}

function xpForLevel(level) {
  const value = Math.max(1, Number(level) || 1);
  return (value - 1) ** 2 * 100;
}

function recordTransaction({ fromJid = null, toJid = null, amount, type, meta = {} }) {
  getDb()
    .prepare('INSERT INTO transactions (from_jid, to_jid, amount, type, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(fromJid, toJid, Math.trunc(amount), type, JSON.stringify(meta), nowIso());
}

function addCoins(jids, amount, type = 'adjust', meta = {}) {
  const delta = Math.trunc(Number(amount) || 0);
  return transaction(() => {
    const account = ensureAccount(jids);
    const next = Math.max(0, account.coins + delta);
    getDb().prepare('UPDATE economy SET coins = ?, updated_at = ? WHERE jid = ?').run(next, nowIso(), account.jid);
    if (delta !== 0) recordTransaction({ fromJid: delta < 0 ? account.jid : null, toJid: delta > 0 ? account.jid : null, amount: Math.abs(delta), type, meta });
    return { ...account, coins: next };
  });
}

function debitCoins(jids, amount, type = 'debit', meta = {}) {
  const value = Math.trunc(Number(amount) || 0);
  if (value <= 0) return { ok: false, reason: 'invalid' };
  return transaction(() => {
    const account = ensureAccount(jids);
    if (account.coins < value) return { ok: false, reason: 'insufficient', account };
    const next = account.coins - value;
    getDb().prepare('UPDATE economy SET coins = ?, updated_at = ? WHERE jid = ?').run(next, nowIso(), account.jid);
    recordTransaction({ fromJid: account.jid, amount: value, type, meta });
    return { ok: true, account: { ...account, coins: next } };
  });
}

function addXp(jids, amount) {
  const value = Math.max(0, Math.trunc(Number(amount) || 0));
  if (!value) return { account: getAccount(jids), levelUp: false };
  return transaction(() => {
    const account = ensureAccount(jids);
    const xp = account.xp + value;
    const level = levelForXp(xp);
    getDb().prepare('UPDATE economy SET xp = ?, level = ?, updated_at = ? WHERE jid = ?').run(xp, level, nowIso(), account.jid);
    return { account: { ...account, xp, level }, levelUp: level > account.level };
  });
}

function cooldownRemaining(account, field) {
  if (!COOLDOWN_FIELDS.has(field)) throw new Error(`Cooldown no permitido: ${field}`);
  const raw = account[field];
  if (!raw) return 0;
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : 0;
}

function takeCooldown(jids, field, durationMs) {
  if (!COOLDOWN_FIELDS.has(field)) throw new Error(`Campo de cooldown no permitido: ${field}`);
  return transaction(() => {
    const account = ensureAccount(jids);
    const remaining = cooldownRemaining(account, field);
    if (remaining > 0) return { ok: false, remaining, account };
    const expiresAt = new Date(Date.now() + Math.max(0, Number(durationMs) || 0)).toISOString();
    getDb()
      .prepare(`UPDATE economy SET ${field} = ?, updated_at = ? WHERE jid = ?`)
      .run(expiresAt, nowIso(), account.jid);
    return { ok: true, account: { ...account, [field]: expiresAt } };
  });
}

function rewardWithCooldown(jids, { field, durationMs, min, max, type = 'reward' }) {
  if (!COOLDOWN_FIELDS.has(field)) throw new Error(`Campo de cooldown no permitido: ${field}`);
  return transaction(() => {
    const account = ensureAccount(jids);
    const remaining = cooldownRemaining(account, field);
    if (remaining > 0) return { ok: false, remaining, account };

    const amount = randomInt(min, max);
    const now = nowIso();
    const expiresAt = new Date(Date.now() + Math.max(0, Number(durationMs) || 0)).toISOString();
    getDb()
      .prepare(`UPDATE economy SET coins = coins + ?, ${field} = ?, updated_at = ? WHERE jid = ?`)
      .run(amount, expiresAt, now, account.jid);
    recordTransaction({ toJid: account.jid, amount, type, meta: { field } });
    return {
      ok: true,
      amount,
      account: { ...account, coins: account.coins + amount, [field]: expiresAt }
    };
  });
}

function claimLevel(jids) {
  return transaction(() => {
    const account = ensureAccount(jids);
    const level = levelForXp(account.xp);
    if (account.last_level_claim >= level) {
      return { ok: false, reason: 'already', level, account };
    }
    const reward = level * 200;
    getDb()
      .prepare('UPDATE economy SET coins = coins + ?, level = ?, last_level_claim = ?, updated_at = ? WHERE jid = ?')
      .run(reward, level, level, nowIso(), account.jid);
    recordTransaction({ toJid: account.jid, amount: reward, type: 'levelup', meta: { level } });
    return { ok: true, level, reward, account: { ...account, coins: account.coins + reward, level, last_level_claim: level } };
  });
}

function transferCoins(fromJids, toJids, amount) {
  const value = Math.trunc(Number(amount) || 0);
  if (value <= 0) return { ok: false, reason: 'invalid' };
  return transaction(() => {
    const from = ensureAccount(fromJids);
    const to = ensureAccount(toJids);
    if (from.jid === to.jid) return { ok: false, reason: 'same' };
    if (from.coins < value) return { ok: false, reason: 'insufficient' };

    const fee = Math.max(1, Math.floor(value * 0.02));
    const net = value - fee;
    getDb().prepare('UPDATE economy SET coins = coins - ?, updated_at = ? WHERE jid = ?').run(value, nowIso(), from.jid);
    getDb().prepare('UPDATE economy SET coins = coins + ?, updated_at = ? WHERE jid = ?').run(net, nowIso(), to.jid);
    recordTransaction({ fromJid: from.jid, toJid: to.jid, amount: value, type: 'transfer', meta: { fee, net } });
    return { ok: true, amount: value, fee, net, from: { ...from, coins: from.coins - value }, to: { ...to, coins: to.coins + net } };
  });
}

function depositCoins(jids, amount) {
  const value = Math.trunc(Number(amount) || 0);
  if (value <= 0) return { ok: false, reason: 'invalid' };
  return transaction(() => {
    const account = ensureAccount(jids);
    if (account.coins < value) return { ok: false, reason: 'insufficient', account };
    getDb().prepare('UPDATE economy SET coins = coins - ?, bank = bank + ?, updated_at = ? WHERE jid = ?').run(value, value, nowIso(), account.jid);
    recordTransaction({ fromJid: account.jid, amount: value, type: 'deposit' });
    return { ok: true, account: { ...account, coins: account.coins - value, bank: account.bank + value } };
  });
}

function withdrawCoins(jids, amount) {
  const value = Math.trunc(Number(amount) || 0);
  if (value <= 0) return { ok: false, reason: 'invalid' };
  return transaction(() => {
    const account = ensureAccount(jids);
    if (account.bank < value) return { ok: false, reason: 'insufficient', account };
    getDb().prepare('UPDATE economy SET coins = coins + ?, bank = bank - ?, updated_at = ? WHERE jid = ?').run(value, value, nowIso(), account.jid);
    recordTransaction({ toJid: account.jid, amount: value, type: 'withdraw' });
    return { ok: true, account: { ...account, coins: account.coins + value, bank: account.bank - value } };
  });
}

function placeBet(jids, amount, multiplier, type = 'bet', meta = {}) {
  const value = Math.trunc(Number(amount) || 0);
  if (value <= 0) return { ok: false, reason: 'invalid' };
  return transaction(() => {
    const account = ensureAccount(jids);
    if (account.coins < value) return { ok: false, reason: 'insufficient', account };
    const payout = Math.floor(value * multiplier);
    const coins = account.coins - value + payout;
    getDb().prepare('UPDATE economy SET coins = ?, updated_at = ? WHERE jid = ?').run(coins, nowIso(), account.jid);
    recordTransaction({
      fromJid: account.jid,
      toJid: payout > 0 ? account.jid : null,
      amount: value,
      type,
      meta: { ...meta, multiplier, payout }
    });
    return { ok: true, bet: value, payout, profit: payout - value, account: { ...account, coins } };
  });
}

function adventure(jids, { field, durationMs, successChance, winMin, winMax, lossMin, lossMax, type, meta = {} }) {
  if (!COOLDOWN_FIELDS.has(field)) throw new Error(`Campo de cooldown no permitido: ${field}`);
  return transaction(() => {
    const account = ensureAccount(jids);
    const remaining = cooldownRemaining(account, field);
    if (remaining > 0) return { ok: false, reason: 'cooldown', remaining, account };

    const success = Math.random() < successChance;
    const delta = success ? randomInt(winMin, winMax) : -Math.min(account.coins, randomInt(lossMin, lossMax));
    const coins = Math.max(0, account.coins + delta);
    const now = nowIso();
    const expiresAt = new Date(Date.now() + Math.max(0, Number(durationMs) || 0)).toISOString();
    getDb()
      .prepare(`UPDATE economy SET coins = ?, ${field} = ?, updated_at = ? WHERE jid = ?`)
      .run(coins, expiresAt, now, account.jid);
    recordTransaction({
      fromJid: delta < 0 ? account.jid : null,
      toJid: delta > 0 ? account.jid : null,
      amount: Math.abs(delta),
      type,
      meta: { ...meta, success }
    });
    return { ok: true, success, delta, account: { ...account, coins, [field]: expiresAt } };
  });
}

function robCoins(fromJids, toJids, percent = 0.12, durationMs = 60 * 60 * 1000) {
  return transaction(() => {
    const from = ensureAccount(fromJids);
    const to = ensureAccount(toJids);
    if (from.jid === to.jid) return { ok: false, reason: 'same' };
    const remaining = cooldownRemaining(from, 'last_rob');
    if (remaining > 0) return { ok: false, reason: 'cooldown', remaining, account: from };
    if (to.coins < 20) return { ok: false, reason: 'targetPoor', account: from };

    const success = Math.random() < 0.45;
    const now = nowIso();
    const expiresAt = new Date(Date.now() + Math.max(0, Number(durationMs) || 0)).toISOString();
    let stolen = 0;
    let penalty = 0;

    if (success) {
      stolen = Math.max(1, Math.floor(to.coins * percent));
      getDb().prepare('UPDATE economy SET coins = coins - ?, updated_at = ? WHERE jid = ?').run(stolen, now, to.jid);
      getDb()
        .prepare('UPDATE economy SET coins = coins + ?, last_rob = ?, updated_at = ? WHERE jid = ?')
        .run(stolen, expiresAt, now, from.jid);
      recordTransaction({ fromJid: to.jid, toJid: from.jid, amount: stolen, type: 'rob', meta: { success } });
    } else {
      penalty = Math.min(from.coins, Math.max(10, Math.floor(from.coins * 0.05)));
      getDb()
        .prepare('UPDATE economy SET coins = coins - ?, last_rob = ?, updated_at = ? WHERE jid = ?')
        .run(penalty, expiresAt, now, from.jid);
      recordTransaction({ fromJid: from.jid, amount: penalty, type: 'rob-fail', meta: { success } });
    }

    return { ok: true, success, stolen, penalty, account: { ...from, coins: from.coins + (success ? stolen : -penalty) } };
  });
}

function getTop(limit = 10) {
  return getDb()
    .prepare(
      `SELECT e.*, u.push_name
       FROM economy e LEFT JOIN users u ON u.jid = e.jid
       ORDER BY (e.coins + e.bank) DESC, e.level DESC LIMIT ?`
    )
    .all(Math.max(1, Math.min(50, Number(limit) || 10)))
    .map((row) => ({ ...hydrate(row), push_name: row.push_name || null }));
}

function listInventory(jids) {
  const account = ensureAccount(jids);
  return getDb()
    .prepare('SELECT * FROM inventory WHERE jid = ? AND quantity > 0 ORDER BY item_id')
    .all(account.jid)
    .map((row) => {
      const item = findItem(row.item_id);
      return { ...row, quantity: Number(row.quantity), item };
    });
}

function buyItem(jids, itemId, quantity = 1) {
  const item = findItem(itemId);
  const qty = Math.max(1, Math.min(99, Math.trunc(Number(quantity) || 1)));
  if (!item) return { ok: false, reason: 'item' };
  return transaction(() => {
    const account = ensureAccount(jids);
    const cost = item.price * qty;
    if (account.coins < cost) return { ok: false, reason: 'insufficient', account, item, cost };
    getDb().prepare('UPDATE economy SET coins = coins - ?, updated_at = ? WHERE jid = ?').run(cost, nowIso(), account.jid);
    getDb()
      .prepare(
        `INSERT INTO inventory (jid, item_id, quantity) VALUES (?, ?, ?)
         ON CONFLICT(jid, item_id) DO UPDATE SET quantity = quantity + excluded.quantity`
      )
      .run(account.jid, item.id, qty);
    recordTransaction({ fromJid: account.jid, amount: cost, type: 'buy', meta: { itemId: item.id, quantity: qty } });
    return { ok: true, item, quantity: qty, cost, account: { ...account, coins: account.coins - cost } };
  });
}

function sellItem(jids, itemId, quantity = 1) {
  const item = findItem(itemId);
  const qty = Math.max(1, Math.min(99, Math.trunc(Number(quantity) || 1)));
  if (!item) return { ok: false, reason: 'item' };
  return transaction(() => {
    const account = ensureAccount(jids);
    const row = getDb().prepare('SELECT * FROM inventory WHERE jid = ? AND item_id = ?').get(account.jid, item.id);
    if (!row || Number(row.quantity) < qty) return { ok: false, reason: 'notOwned', item, account };
    const price = Math.max(1, Math.floor(item.price * 0.5)) * qty;
    getDb().prepare('UPDATE inventory SET quantity = quantity - ? WHERE jid = ? AND item_id = ?').run(qty, account.jid, item.id);
    getDb().prepare('UPDATE economy SET coins = coins + ?, updated_at = ? WHERE jid = ?').run(price, nowIso(), account.jid);
    recordTransaction({ toJid: account.jid, amount: price, type: 'sell', meta: { itemId: item.id, quantity: qty } });
    return { ok: true, item, quantity: qty, price, account: { ...account, coins: account.coins + price } };
  });
}

function getEconomyCounts() {
  const db = getDb();
  return {
    accounts: Number(db.prepare('SELECT COUNT(*) AS count FROM economy').get().count) || 0,
    totalCoins: Number(db.prepare('SELECT COALESCE(SUM(coins + bank), 0) AS total FROM economy').get().total) || 0,
    inventoryRows: Number(db.prepare('SELECT COUNT(*) AS count FROM inventory').get().count) || 0
  };
}

module.exports = {
  SHOP_ITEMS,
  findItem,
  hydrate,
  canonicalJid,
  ensureAccount,
  getAccount,
  accountByJid,
  levelForXp,
  xpForLevel,
  recordTransaction,
  addCoins,
  debitCoins,
  addXp,
  cooldownRemaining,
  takeCooldown,
  rewardWithCooldown,
  claimLevel,
  transferCoins,
  depositCoins,
  withdrawCoins,
  placeBet,
  adventure,
  robCoins,
  getTop,
  listInventory,
  buyItem,
  sellItem,
  getEconomyCounts
};
