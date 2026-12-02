'use strict';

const { log } = require('../lib/logger');
const { getGroupMetadata, invalidate } = require('../lib/groupCache');
const { senderJidsFor, participantJids, resolvePermissions, findParticipant } = require('./permissions');
const { getGroup, ensureGroup } = require('../database/groups');
const { getMute, muteUser, addWarning } = require('../database/moderation');
const pranks = require('../database/pranks');
const { extractText, getQuotedText } = require('../utils/text');
const { isGroupJid, jidNumber } = require('../utils/jid');

const rateBuckets = new Map();

function linkLike(text) {
  return /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/)/i.test(String(text || ''));
}

function shouldIgnoreChat(key) {
  const jid = String((key && key.remoteJid) || '');
  return !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast');
}

function rateExceeded(chatJid, senderJid) {
  const key = `${chatJid}:${senderJid}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key) || [];
  const recent = bucket.filter((timestamp) => now - timestamp < 8000);
  recent.push(now);
  rateBuckets.set(key, recent);
  return recent.length > 7;
}

async function deleteMessage(sock, chatJid, message) {
  try {
    await sock.sendMessage(chatJid, { delete: message.key });
    return true;
  } catch (error) {
    log.warn(`No se pudo borrar un mensaje en ${chatJid}: ${error.message}`);
    return false;
  }
}

function groupIsAdmin(metadata, sock, senderJids) {
  const participant = findParticipant(metadata, senderJids);
  return Boolean(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
}

async function handlePassiveMessage(sock, message) {
  const key = message.key || {};
  if (key.fromMe || shouldIgnoreChat(key)) return { blocked: false };
  const chatJid = key.remoteJid;
  const senderJids = senderJidsFor(message, sock);
  if (!senderJids.length) return { blocked: false };

  const senderJid = senderJids[0];
  const groupJid = isGroupJid(chatJid) ? chatJid : null;
  let metadata = null;
  if (groupJid) {
    try {
      metadata = await getGroupMetadata(sock, groupJid);
    } catch (error) {
      log.debug(`Sin metadatos de ${groupJid}: ${error.message}`);
    }
  }

  const permissions = resolvePermissions({ sock, metadata, senderJids });
  if (permissions.isBlocked) return { blocked: false };

  const text = extractText(message.message);
  const quotedText = getQuotedText(message.message);
  const fullText = `${text} ${quotedText}`.trim();

  if (groupJid && metadata) {
    ensureGroup(groupJid, metadata.subject);
    const settings = getGroup(groupJid);

    const mute = getMute(groupJid, senderJids);
    if (mute && !permissions.isOwner && !permissions.isGroupAdmin) {
      await deleteMessage(sock, groupJid, message);
      return { blocked: true, reason: 'muted' };
    }

    if (settings && settings.antispam && !permissions.isOwner && !permissions.isGroupAdmin) {
      if (rateExceeded(groupJid, senderJid)) {
        muteUser({
          groupJid,
          userJids: senderJids,
          until: Date.now() + 10 * 60 * 1000,
          mutedBy: permissions.isOwner ? senderJid : 'antispam',
          reason: 'Exceso de mensajes (antispam)'
        });
        await deleteMessage(sock, groupJid, message);
        await sock
          .sendMessage(groupJid, {
            text: `🔇 @${jidNumber(senderJid)} fue silenciado 10 minutos por exceso de mensajes.`,
            mentions: senderJids
          })
          .catch(() => {});
        return { blocked: true, reason: 'antispam' };
      }
    }

    if (settings && settings.antilink && !permissions.isOwner && !permissions.isGroupAdmin && linkLike(fullText)) {
      const deleted = await deleteMessage(sock, groupJid, message);
      const warning = addWarning({
        groupJid,
        userJids: senderJids,
        reason: 'Enlace no permitido',
        warnedBy: 'antilink'
      });
      await sock
        .sendMessage(groupJid, {
          text: deleted
            ? `🔗 Enlace eliminado. @${jidNumber(senderJid)} tiene ${warning.count} advertencia(s).`
            : `⚠️ Detecté un enlace, pero no pude borrarlo (¿soy administrador?). @${jidNumber(senderJid)} tiene ${warning.count} advertencia(s).`,
          mentions: senderJids
        })
        .catch(() => {});
      return { blocked: true, reason: 'antilink' };
    }
  }

  if (!permissions.isOwner) {
    const eco = pranks.findActive('eco', senderJids, groupJid);
    if (eco && text) {
      const data = eco.data || {};
      const now = Date.now();
      const windowStart = Number(data.windowStart) || 0;
      const windowCount = windowStart && now - windowStart < 60000 ? Number(data.windowCount) || 0 : 0;
      const sent = Number(data.sent) || 0;
      const maxMessages = Number(data.maxMessages) || 25;
      if (sent >= maxMessages || windowCount >= 6) {
        pranks.deactivatePrank({ type: 'eco', targetJids: senderJids, groupJid });
        await sock
          .sendMessage(chatJid, {
            text: `🦜 El eco de @${jidNumber(senderJid)} alcanzó su límite y se detuvo.`,
            mentions: senderJids
          })
          .catch(() => {});
      } else {
        await sock
          .sendMessage(chatJid, {
            text: `🦜 ${text}`,
            mentions: senderJids
          }, { quoted: message })
          .catch(() => {});
        pranks.updatePrankData(eco.id, {
          ...data,
          sent: sent + 1,
          windowStart: windowCount ? windowStart : now,
          windowCount: windowCount + 1,
          maxMessages
        });
      }
    }
  }

  return { blocked: false };
}

function formatTemplate(template, groupName, userMention, count) {
  return String(template || '')
    .replace(/\{grupo\}/gi, groupName)
    .replace(/\{group\}/gi, groupName)
    .replace(/\{usuario\}/gi, userMention)
    .replace(/\{user\}/gi, userMention)
    .replace(/\{miembros\}/gi, String(count))
    .replace(/\{count\}/gi, String(count));
}

async function handleGroupParticipants(sock, event) {
  if (!event || !event.id) return;
  invalidate(event.id);
  let metadata = null;
  try {
    metadata = await getGroupMetadata(sock, event.id, { force: true });
  } catch (error) {
    log.warn(`No se pudieron actualizar los participantes de ${event.id}: ${error.message}`);
    return;
  }
  ensureGroup(event.id, metadata.subject);
  const settings = getGroup(event.id);
  if (!settings) return;

  const participants = Array.isArray(event.participants) ? event.participants : [];
  const action = String(event.action || '').toLowerCase();

  for (const participant of participants) {
    const jids = participantJids(participant);
    if (!jids.length) continue;
    const jid = jids[0];
    const mention = `@${jidNumber(jid)}`;
    const count = Array.isArray(metadata.participants) ? metadata.participants.length : 0;

    if (action === 'add') {
      if (settings.antifake) {
        const digits = jidNumber(jid).replace(/\D/g, '');
        if (digits.length < 8 || digits.length > 15) {
          await sock
            .sendMessage(event.id, {
              text: `⚠️ *ANTIFAKE:* el número ${mention} tiene un formato sospechoso (${digits.length} dígitos). Revisen si es real.`,
              mentions: jids
            })
            .catch(() => {});
        }
      }
      if (settings.welcome) {
        const template =
          settings.welcome_text || '👋 Bienvenido/a {usuario} a *{grupo}*. Ahora somos {miembros} miembros.';
        await sock
          .sendMessage(event.id, {
            text: formatTemplate(template, metadata.subject || 'el grupo', mention, count),
            mentions: jids
          })
          .catch(() => {});
      }
    }

    if (action === 'remove' && settings.goodbye) {
      const template = settings.goodbye_text || '👋 {usuario} salió de *{grupo}*. Quedamos {miembros}.';
      await sock
        .sendMessage(event.id, {
          text: formatTemplate(template, metadata.subject || 'el grupo', mention, count),
          mentions: jids
        })
        .catch(() => {});
    }
  }
}

async function handleGroupsUpdate(sock, events) {
  for (const event of events || []) {
    if (!event || !event.id) continue;
    invalidate(event.id);
    if (event.subject) {
      try {
        ensureGroup(event.id, event.subject);
      } catch (error) {
        log.debug(`No se pudo actualizar el grupo ${event.id}: ${error.message}`);
      }
    }
  }
}

module.exports = {
  handlePassiveMessage,
  handleGroupParticipants,
  handleGroupsUpdate,
  deleteMessage,
  rateExceeded,
  linkLike
};
