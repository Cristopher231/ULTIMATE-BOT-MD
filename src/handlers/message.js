'use strict';

const config = require('../config');
const { logger, log } = require('../lib/logger');
const { loadCommands, getCommand, listCommands } = require('../lib/commandRegistry');
const settings = require('../database/settings');
const { touchUser } = require('../database/users');
const { getSpecialTag, isBlocked } = require('../database/moderation');
const pranks = require('../database/pranks');
const stats = require('../database/stats');
const { getDb } = require('../database');
const confirmation = require('../lib/confirmation');
const { getGroupMetadata } = require('../lib/groupCache');
const { extractText, parseCommand, getQuotedText, cleanText } = require('../utils/text');
const { isGroupJid } = require('../utils/jid');
const { extractGroupJid } = require('../utils/validate');
const { formatCooldown } = require('../utils/format');
const { sleep, randomInt } = require('../utils/time');
const { senderJidsFor, resolvePermissions } = require('./permissions');
const { createContext } = require('./context');
const { handlePassiveMessage } = require('./events');

const SPECIAL_MESSAGE = 'No puedes usar el bot y tú sabes porqué.';
const processed = new Set();
const processedOrder = [];
const spamBuckets = new Map();

const FRIENDLY_ERROR_CODES = new Set([
  'FFMPEG_MISSING',
  'FFMPEG_FAILED',
  'FONT_MISSING',
  'TOO_LARGE',
  'YTDLP_MISSING',
  'YTDLP_FAILED',
  'AI_NOT_CONFIGURED',
  'AI_PROVIDER_ERROR',
  'AI_INPUT',
  'AI_EMPTY',
  'USAGE',
  'SPOTIFY_NOT_CONFIGURED',
  'REMOVEBG_NOT_CONFIGURED',
  'EVAL_DISABLED',
  'MISSING_PERMISSION'
]);

function remember(id) {
  if (!id) return true;
  if (processed.has(id)) return false;
  processed.add(id);
  processedOrder.push(id);
  if (processedOrder.length > 1000) {
    const old = processedOrder.shift();
    processed.delete(old);
  }
  return true;
}

function markSpam(senderJid) {
  const now = Date.now();
  const bucket = (spamBuckets.get(senderJid) || []).filter((timestamp) => now - timestamp < 10000);
  bucket.push(now);
  spamBuckets.set(senderJid, bucket);
  return bucket.length > 12;
}

function cooldownKey(senderJid, commandName, groupJid) {
  return `${senderJid}:${commandName}:${groupJid || 'dm'}`;
}

function takeCooldown(key, ms) {
  const db = getDb();
  const now = Date.now();
  const row = db.prepare('SELECT expires_at FROM cooldowns WHERE key = ?').get(key);
  if (row && Number(row.expires_at) > now) return { ok: false, remaining: Number(row.expires_at) - now };
  db.prepare(
    `INSERT INTO cooldowns (key, expires_at) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at`
  ).run(key, now + ms);
  return { ok: true };
}

function usageFor(ctx, command) {
  const prefix = ctx.usedPrefix || settings.getActivePrefix();
  const usage = command.usage
    ? command.usage.replace(/^[.#!/]+/, prefix)
    : `${prefix}${command.name}`;
  return [
    `⚠️ *USO CORRECTO*`,
    '',
    `▸ *Comando:* ${prefix}${command.name}`,
    `▸ *Ejemplo:* ${usage}`,
    command.description ? `▸ ${command.description}` : '',
    command.groupOnly ? '▸ Solo funciona en grupos o con un JID de grupo.' : ''
  ]
    .filter(Boolean)
    .join('\n');
}

function replyPermission(ctx, message) {
  return ctx.reply(message);
}

async function handleIncomingMessage(sock, message) {
  const key = message && message.key;
  if (!key || !key.remoteJid || !message.message) return;
  if (key.fromMe) return;
  if (key.remoteJid === 'status@broadcast' || key.remoteJid.endsWith('@newsletter') || key.remoteJid.endsWith('@broadcast')) {
    return;
  }
  if (!remember(key.id)) return;

  const senderJids = senderJidsFor(message, sock);
  if (!senderJids.length) return;
  const senderJid = senderJids[0];
  const chatJid = key.remoteJid;
  const pushName = cleanText(message.pushName || 'Usuario', 80);

  touchUser(senderJids, pushName);

  const prefixes = settings.getAcceptedPrefixes();
  const text = extractText(message.message);
  const parsed = parseCommand(text, prefixes);
  const isCommandLike = Boolean(parsed);

  if (isCommandLike) {
    const special = getSpecialTag(senderJids);
    if (special) {
      await sock.sendMessage(chatJid, { text: SPECIAL_MESSAGE });
      return;
    }

    const blocked = isBlocked(senderJids);
    if (blocked) {
      await sock.sendMessage(chatJid, { text: '🚫 Estás bloqueado del bot.' });
      return;
    }
  }

  let passive;
  try {
    passive = await handlePassiveMessage(sock, message);
  } catch (error) {
    log.warn(`Error en eventos pasivos: ${error.message}`);
  }
  if (passive && passive.blocked) return;

  if (!parsed || !parsed.name) return;

  const isOwner = Boolean(
    require('../database/owners').findOwnerByJids(senderJids)
  );

  if (parsed.name === 'confirm') {
    if (!isOwner) return;
    const confirmCtx = {
      sock,
      message,
      config,
      chatJid,
      senderJid,
      senderJids,
      usedPrefix: parsed.usedPrefix,
      prefix: settings.getActivePrefix(),
      async reply(content, options = {}) {
        const { mentions = [], ...sendOptions } = options;
        const payload = typeof content === 'string'
          ? { text: content, ...(mentions.length ? { mentions } : {}) }
          : { ...content, ...(mentions.length ? { mentions } : {}) };
        return sock.sendMessage(chatJid, payload, { quoted: message, ...sendOptions });
      },
      async send(content, options = {}) {
        return sock.sendMessage(chatJid, typeof content === 'string' ? { text: content } : content, options);
      }
    };
    const result = await confirmation.consume(confirmCtx, parsed.args[0] || '');
    if (!result.ok) {
      if (result.reason === 'none') await sock.sendMessage(chatJid, { text: 'ℹ️ No hay ninguna acción pendiente de confirmación.' });
      else if (result.reason === 'wrong') await sock.sendMessage(chatJid, { text: '❌ El código de confirmación no coincide.' });
      else if (result.reason === 'expired') await sock.sendMessage(chatJid, { text: '⌛ La confirmación caducó.' });
    }
    return;
  }

  const command = getCommand(parsed.name);
  if (!command) return;

  if (settings.isMaintenance() && !isOwner) {
    await sock.sendMessage(chatJid, { text: '🛠️ El bot está en mantenimiento. Inténtalo más tarde.' });
    return;
  }

  if (settings.isCommandDisabled(command.name) && !command.essential) {
    await sock.sendMessage(chatJid, {
      text: `🚫 El comando *${parsed.usedPrefix}${command.name}* está desactivado por el propietario.`
    });
    return;
  }

  let groupJid = isGroupJid(chatJid) ? chatJid : null;
  let args = parsed.args.slice();
  let argsText = parsed.argsText;
  let isExternalGroup = false;

  if (!groupJid && isOwner && command.groupOnly) {
    const targetGroup = extractGroupJid(args);
    if (targetGroup) {
      groupJid = targetGroup;
      args = args.filter((arg) => arg !== targetGroup);
      argsText = args.join(' ');
      isExternalGroup = true;
    }
  }

  if (command.groupOnly && !groupJid) {
    await sock.sendMessage(chatJid, {
      text: [
        '⚠️ *ESTE COMANDO NECESITA UN GRUPO*',
        '',
        `▸ Úsalo dentro de un grupo.`,
        `▸ Si eres propietario, envía: ${parsed.usedPrefix}${command.name} 120000000000@g.us ...`,
        `▸ Ejemplo: ${parsed.usedPrefix}${command.name} 120000000000@g.us`
      ].join('\n')
    });
    return;
  }

  let metadata = null;
  if (groupJid) {
    try {
      metadata = await getGroupMetadata(sock, groupJid);
    } catch (error) {
      if (command.groupOnly || command.adminOnly || command.botAdmin) {
        await sock.sendMessage(chatJid, {
          text: `❌ No pude obtener la información del grupo ${groupJid}. Verifica que el bot siga dentro.`
        });
        return;
      }
      log.debug(`Metadata no disponible para ${groupJid}: ${error.message}`);
    }
  }

  const permissions = resolvePermissions({ sock, metadata, senderJids });

  if (permissions.blocked && command.category !== 'owner') {
    await sock.sendMessage(chatJid, { text: '🚫 Estás bloqueado del bot.' });
    return;
  }

  const fantasma = !permissions.isOwner && pranks.findActive('fantasma', senderJids, groupJid);
  if (fantasma) {
    await sleep(randomInt(1000, 2600));
    return;
  }

  if (command.primaryOnly && !permissions.isPrimaryOwner) {
    await replyPermission(
      { reply: (text) => sock.sendMessage(chatJid, { text }) },
      '👑 Solo el propietario principal puede usar este comando.'
    );
    return;
  }

  if (command.ownerOnly && !permissions.isOwner) {
    await replyPermission(
      { reply: (text) => sock.sendMessage(chatJid, { text }) },
      '👑 Solo un propietario autorizado puede usar este comando.'
    );
    stats.increment('permission_denied_owner');
    return;
  }

  if (command.adminOnly && !permissions.isOwner && !permissions.isGroupAdmin) {
    await sock.sendMessage(chatJid, { text: '🛡️ Solo los administradores del grupo pueden usar este comando.' });
    stats.increment('permission_denied_admin');
    return;
  }

  if (command.botAdmin && !permissions.isBotAdmin) {
    await sock.sendMessage(chatJid, { text: '🤖 Necesito ser administrador del grupo para hacer eso.' });
    stats.increment('permission_denied_bot');
    return;
  }

  if (!permissions.isOwner && markSpam(senderJid)) {
    await sock.sendMessage(chatJid, { text: '⏳ Demasiados comandos seguidos. Espera unos segundos.' });
    return;
  }

  const cooldownMs = command.cooldown === null ? config.commandCooldownMs : command.cooldown;
  if (!permissions.isOwner && cooldownMs > 0) {
    const cooldown = takeCooldown(cooldownKey(senderJid, command.name, groupJid), cooldownMs);
    if (!cooldown.ok) {
      await sock.sendMessage(chatJid, { text: `⏳ Espera ${formatCooldown(Date.now() + cooldown.remaining)} antes de usar ${parsed.usedPrefix}${command.name} otra vez.` });
      return;
    }
  }

  const commands = listCommands({ includeHidden: false });
  const ctx = await createContext({
    sock,
    message,
    command,
    chatJid,
    groupJid,
    metadata,
    permissions,
    senderJids,
    senderJid,
    pushName,
    args,
    argsText,
    usedPrefix: parsed.usedPrefix,
    isExternalGroup,
    commands,
    logger
  });
  ctx.quotedText = getQuotedText(message.message);

  try {
    const result = await command.execute(ctx);
    if (typeof result === 'string' && result.trim()) await ctx.reply(result.trim());
    stats.recordCommand({
      userJid: senderJid,
      groupJid,
      command: command.name,
      args: argsText,
      success: true
    });
  } catch (error) {
    const code = error && error.code;
    const detail = cleanText(error && error.message ? error.message : 'Error desconocido', 300);
    log.error(`Comando ${command.name} falló: ${error && error.stack ? error.stack : error}`);
    stats.recordCommand({ userJid: senderJid, groupJid, command: command.name, args: argsText, success: false });
    try {
      if (code && FRIENDLY_ERROR_CODES.has(code)) {
        await ctx.reply(`❌ ${detail}`);
      } else if (code === 'MISSING_PERMISSION') {
        await ctx.reply(`🛡️ ${detail}`);
      } else {
        await ctx.reply('❌ Ocurrió un error al ejecutar el comando. Revisa los logs del bot.');
      }
    } catch {
      // Si WhatsApp ya no acepta mensajes, no hay nada más que hacer.
    }
  }
}

module.exports = {
  handleIncomingMessage,
  SPECIAL_MESSAGE,
  takeCooldown,
  usageFor,
  loadCommands,
  getCommand
};
