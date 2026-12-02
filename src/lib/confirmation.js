'use strict';

const { randomInt } = require('../utils/time');
const { normalizeJid } = require('../utils/jid');

const pending = new Map();
const TTL_MS = 2 * 60 * 1000;

function keyFor(ctx) {
  return normalizeJid(ctx.senderJid || (ctx.senderJids && ctx.senderJids[0]) || ctx.chatJid);
}

function prune() {
  const now = Date.now();
  for (const [key, entry] of pending) {
    if (entry.expiresAt <= now) pending.delete(key);
  }
}

function buildPrompt(ctx, code, action) {
  const prefix = ctx.usedPrefix || ctx.config.defaultPrefix;
  return [
    '⚠️ *CONFIRMACIÓN REQUERIDA*',
    '',
    `▸ Acción: ${action}`,
    `▸ Código: *${code}*`,
    `▸ Caduca en: 2 minutos`,
    '',
    `Escribe *${prefix}confirm ${code}* para continuar.`,
    `Escribe *${prefix}confirm cancelar* para anular.`
  ].join('\n');
}

async function request(ctx, action, callback) {
  prune();
  const code = String(randomInt(100000, 999999));
  const key = keyFor(ctx);
  pending.set(key, {
    code,
    action,
    callback,
    expiresAt: Date.now() + TTL_MS,
    createdAt: Date.now()
  });
  await ctx.reply(buildPrompt(ctx, code, action));
  return { code };
}

async function consume(ctx, code) {
  prune();
  const key = keyFor(ctx);
  const entry = pending.get(key);
  if (!entry) return { ok: false, reason: 'none' };
  if (entry.expiresAt <= Date.now()) {
    pending.delete(key);
    return { ok: false, reason: 'expired' };
  }
  if (String(code).trim().toLowerCase() === 'cancelar' || String(code).trim().toLowerCase() === 'cancel') {
    pending.delete(key);
    await ctx.reply('✅ Confirmación cancelada.');
    return { ok: true, cancelled: true };
  }
  if (String(code).trim() !== entry.code) {
    return { ok: false, reason: 'wrong' };
  }

  pending.delete(key);
  try {
    await entry.callback(ctx);
  } catch (error) {
    await ctx.reply(`❌ La acción confirmada falló: ${String(error.message || error).slice(0, 300)}`);
    return { ok: false, reason: 'failed', error };
  }
  return { ok: true, executed: true };
}

function hasPending(ctx) {
  prune();
  return pending.has(keyFor(ctx));
}

function cancel(ctx) {
  return pending.delete(keyFor(ctx));
}

module.exports = { request, consume, hasPending, cancel, prune };
