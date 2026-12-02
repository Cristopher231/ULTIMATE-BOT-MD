'use strict';

const config = require('../config');
const settings = require('../database/settings');
const { findParticipant, participantJids } = require('../handlers/permissions');
const { getMentions, getQuoted } = require('../utils/text');
const { uniqueJids, matchesAnyJid, jidNumber } = require('../utils/jid');
const { isRegistered, registerUser } = require('../database/users');
const { formatNumber } = require('../utils/format');

function targetJids(ctx, text = ctx.argsText) {
  const mentions = getMentions(ctx.message.message);
  const quoted = getQuoted(ctx.message.message);
  const jids = [...mentions];
  if (quoted && quoted.participant) jids.push(quoted.participant);

  for (const token of String(text || '').split(/\s+/)) {
    if (!token.startsWith('@')) continue;
    const digits = token.slice(1).replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15) jids.push(`${digits}@s.whatsapp.net`);
  }

  if (!jids.length) {
    const digitTokens = String(text || '')
      .split(/\s+/)
      .filter((token) => /^\d{8,15}$/.test(token));
    for (const digits of digitTokens) jids.push(`${digits}@s.whatsapp.net`);
  }

  const expanded = [...jids];
  const participant = findParticipant(ctx.metadata, jids);
  if (participant) expanded.push(...participantJids(participant));
  return uniqueJids(expanded);
}

function targetName(ctx, jids) {
  const participant = findParticipant(ctx.metadata, jids);
  if (participant && (participant.name || participant.notify)) return participant.name || participant.notify;
  const jid = jids && jids[0];
  return jid ? `@${jidNumber(jid)}` : 'Usuario';
}

function targetDisplay(ctx, jids) {
  const participant = findParticipant(ctx.metadata, jids);
  if (participant && (participant.name || participant.notify)) {
    return `${participant.name || participant.notify} (@${jidNumber(jids[0])})`;
  }
  return `@${jidNumber(jids[0] || '')}`;
}

function mentionList(jids) {
  return uniqueJids(jids).map((jid) => `@${jidNumber(jid)}`).join(', ');
}

async function sendChunks(ctx, text, { quoteFirst = true } = {}) {
  const chunks = [];
  const value = String(text || '');
  for (let index = 0; index < value.length; index += 3200) chunks.push(value.slice(index, index + 3200));
  if (!chunks.length) return;
  for (let index = 0; index < chunks.length; index += 1) {
    if (index === 0 && quoteFirst) await ctx.reply(chunks[index]);
    else await ctx.send(chunks[index]);
  }
}

async function requireRegistered(ctx, { auto = false } = {}) {
  if (isRegistered(ctx.senderJids)) return true;
  if (auto) {
    registerUser(ctx.senderJids, ctx.pushName);
    return true;
  }
  await ctx.reply(
    `📝 Primero regístrate con *${ctx.usedPrefix}reg*. Tu cuenta guardará monedas, nivel e inventario.`
  );
  return false;
}

function formatCoins(value) {
  return `🪙 ${formatNumber(value)}`;
}

function accountText(account) {
  return [
    `🪙 Cartera: ${formatNumber(account.coins)}`,
    `🏦 Banco: ${formatNumber(account.bank)}`,
    `⭐ Nivel: ${account.level}`,
    `✨ XP: ${formatNumber(account.xp)}`
  ].join('\n');
}

function requestText(ctx) {
  return String(ctx.argsText || '').trim() || String(ctx.quotedText || '').trim();
}

function participantName(ctx, jids) {
  const participant = findParticipant(ctx.metadata, jids);
  return (participant && (participant.name || participant.notify)) || ctx.pushName;
}

function isSelfTarget(ctx, jids) {
  return matchesAnyJid(ctx.senderJids, jids);
}

function parsePositiveInt(value, fallback = null) {
  const number = Number(String(value || '').replace(/[^\d]/g, ''));
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function activePrefix(ctx) {
  return ctx.usedPrefix || settings.getActivePrefix() || config.defaultPrefix;
}

function usage(ctx, usageText) {
  return `▸ Uso: *${usageText.replace(/^[.#!/]/, activePrefix(ctx))}*`;
}

function groupDisplayName(ctx) {
  return (ctx.metadata && ctx.metadata.subject) || 'Grupo';
}

function ownerJidForNotify() {
  const { getPrimaryOwner } = require('../database/owners');
  const owner = getPrimaryOwner();
  return owner ? owner.jid : '';
}

async function withTyping(ctx) {
  try {
    await ctx.sock.sendPresenceUpdate('composing', ctx.chatJid);
  } catch {
    // La presencia es opcional.
  }
}

module.exports = {
  targetJids,
  targetName,
  targetDisplay,
  mentionList,
  sendChunks,
  requireRegistered,
  formatCoins,
  accountText,
  requestText,
  participantName,
  isSelfTarget,
  parsePositiveInt,
  activePrefix,
  usage,
  groupDisplayName,
  ownerJidForNotify,
  withTyping
};
