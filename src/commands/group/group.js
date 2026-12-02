'use strict';

const { getGroup, ensureGroup, updateGroupSetting } = require('../../database/groups');
const { addWarning, listWarnings, countWarnings, clearWarnings, muteUser, unmuteUser, listMutes } = require('../../database/moderation');
const { isOwnerJids } = require('../../database/owners');
const { targetJids, mentionList, activePrefix } = require('../../lib/commandHelpers');
const { findParticipant, participantJids, botJids } = require('../../handlers/permissions');
const { normalizeJid, jidNumber, matchesAnyJid, uniqueJids } = require('../../utils/jid');
const { formatDate, formatDuration } = require('../../utils/format');
const { getGroupMetadata } = require('../../lib/groupCache');
const ffmpeg = require('../../services/ffmpeg');

function usageError(message) {
  return Object.assign(new Error(message), { code: 'USAGE' });
}

function actionJid(ctx, jids) {
  const participant = findParticipant(ctx.metadata, jids);
  if (participant) {
    return normalizeJid(participant.id || participant.lid || participant.jid || participant.phoneNumber);
  }
  return normalizeJid(jids[0]);
}

function participantFor(ctx, jids) {
  return findParticipant(ctx.metadata, jids);
}

function isProtectedTarget(ctx, jids) {
  if (!jids.length) return { protected: true, reason: 'No se indicó un usuario.' };
  if (matchesAnyJid(botJids(ctx.sock), jids)) return { protected: true, reason: 'No puedo actuar contra el propio bot.' };
  if (isOwnerJids(jids)) return { protected: true, reason: 'No puedo aplicar esta acción a un propietario del bot.' };
  if (matchesAnyJid(ctx.senderJids, jids)) return { protected: true, reason: 'No puedes aplicar esta acción contra ti mismo.' };
  return { protected: false };
}

function statusText(results) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return 'WhatsApp no devolvió un resultado; no se puede confirmar la operación.';
  const descriptions = list.map((result) => {
    const status = String(result.status || 'sin estado');
    const jid = result.jid ? `@${jidNumber(result.jid)}` : 'destino';
    const labels = {
      '200': '✅ operación confirmada',
      '201': '✅ operación confirmada',
      '204': '✅ operación confirmada',
      '403': '❌ sin permiso',
      '404': '❌ no encontrado',
      '405': '❌ no permitido',
      '408': '❌ invitación requerida',
      '409': 'ℹ️ ya estaba en ese estado',
      '500': '❌ error del servidor'
    };
    return `▸ ${jid}: ${labels[status] || `estado ${status}`}`;
  });
  return descriptions.join('\n');
}

function anyConfirmed(results) {
  return (Array.isArray(results) ? results : []).some((result) =>
    ['200', '201', '204'].includes(String(result.status || ''))
  );
}

async function sendResult(ctx, title, results, extra = '') {
  await ctx.reply([title, '', statusText(results), extra].filter(Boolean).join('\n'), { mentions: [] });
}

async function updateParticipants(ctx, action, targetJidsList, verb) {
  const jids = uniqueJids(targetJidsList).filter(Boolean);
  if (!jids.length) throw usageError(`Menciona, responde o escribe el número del usuario para ${verb}.`);
  const results = await ctx.sock.groupParticipantsUpdate(ctx.groupJid, jids, action);
  await sendResult(ctx, `🛡️ *${verb.toUpperCase()}*`, results);
  return results;
}

const kick = {
  name: 'kick',
  aliases: ['expulsar', 'ban', 'echar'],
  category: 'group',
  description: 'Expulsa a uno o varios miembros del grupo.',
  usage: '#kick @usuario (o responde a su mensaje)',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 2500,
  async execute(ctx) {
    const jids = targetJids(ctx);
    const guard = isProtectedTarget(ctx, jids);
    if (guard.protected) throw usageError(guard.reason);
    const participant = participantFor(ctx, jids);
    if (!participant) throw usageError('El usuario no está en este grupo.');
    await updateParticipants(ctx, 'remove', [actionJid(ctx, jids)], 'expulsar');
  }
};

const add = {
  name: 'add',
  aliases: ['agregar', 'añadir'],
  category: 'group',
  description: 'Añade un número al grupo.',
  usage: '#add 5215555555555',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 3000,
  async execute(ctx) {
    const token = (ctx.argsText || '').trim().split(/\s+/).find((item) => /^\+?\d{8,15}$/.test(item));
    if (!token) throw usageError('Escribe el número con código de país, sin espacios: #add 5215555555555.');
    const digits = token.replace(/\D/g, '');
    if (ctx.metadata && Array.isArray(ctx.metadata.participants)) {
      const exists = ctx.metadata.participants.some((participant) =>
        participantJids(participant).some((jid) => jidNumber(jid) === digits)
      );
      if (exists) throw usageError('Ese número ya está en el grupo.');
    }
    const jid = `${digits}@s.whatsapp.net`;
    const results = await ctx.sock.groupParticipantsUpdate(ctx.groupJid, [jid], 'add');
    await sendResult(ctx, '🛡️ *AÑADIR MIEMBRO*', results);
  }
};

const promote = {
  name: 'promote',
  aliases: ['promover', 'admin'],
  category: 'group',
  description: 'Da permisos de administrador a un miembro.',
  usage: '#promote @usuario (o responde a su mensaje)',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 2500,
  async execute(ctx) {
    const jids = targetJids(ctx);
    const guard = isProtectedTarget(ctx, jids);
    if (guard.protected) throw usageError(guard.reason);
    const participant = participantFor(ctx, jids);
    if (!participant) throw usageError('El usuario no está en este grupo.');
    if (participant.admin === 'admin' || participant.admin === 'superadmin') {
      throw usageError('Ese usuario ya es administrador.');
    }
    await updateParticipants(ctx, 'promote', [actionJid(ctx, jids)], 'promover');
  }
};

const demote = {
  name: 'demote',
  aliases: ['quitaradmin', 'degradar'],
  category: 'group',
  description: 'Quita los permisos de administrador a un miembro.',
  usage: '#demote @usuario (o responde a su mensaje)',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 2500,
  async execute(ctx) {
    const jids = targetJids(ctx);
    const guard = isProtectedTarget(ctx, jids);
    if (guard.protected) throw usageError(guard.reason);
    const participant = participantFor(ctx, jids);
    if (!participant) throw usageError('El usuario no está en este grupo.');
    if (!(participant.admin === 'admin' || participant.admin === 'superadmin' || participant.admin === true)) {
      throw usageError('Ese usuario no es administrador.');
    }
    await updateParticipants(ctx, 'demote', [actionJid(ctx, jids)], 'quitar administración');
  }
};

function parseToggle(value, current) {
  const raw = String(value || '').toLowerCase();
  if (!raw) return null;
  if (['on', '1', 'true', 'si', 'sí', 'activar', 'encender'].includes(raw)) return true;
  if (['off', '0', 'false', 'no', 'desactivar', 'apagar'].includes(raw)) return false;
  return undefined;
}

function toggleCommand(name, setting, title, description) {
  return {
    name,
    aliases: name === 'antilink' ? ['antienlace'] : name === 'welcome' ? ['bienvenida'] : name === 'goodbye' ? ['despedida'] : [],
    category: 'group',
    description,
    usage: `#${name} on|off`,
    groupOnly: true,
    adminOnly: true,
    cooldown: 2000,
    async execute(ctx) {
      ensureGroup(ctx.groupJid, ctx.metadata && ctx.metadata.subject);
      const current = getGroup(ctx.groupJid);
      const state = parseToggle(ctx.args[0], current && current[setting]);
      if (state === null) {
        const enabled = Boolean(current && current[setting]);
        await ctx.reply(
          `⚙️ *${title}*: ${enabled ? '✅ activado' : '❌ desactivado'}\n` +
            `▸ Cambia con *${activePrefix(ctx)}${name} on* o *${activePrefix(ctx)}${name} off*.`
        );
        return;
      }
      if (state === undefined) throw usageError(`Usa ${activePrefix(ctx)}${name} on o ${activePrefix(ctx)}${name} off.`);
      updateGroupSetting(ctx.groupJid, setting, state);
      await ctx.reply(`⚙️ *${title}*: ${state ? '✅ activado' : '❌ desactivado'}.`);
    }
  };
}

const antilink = toggleCommand('antilink', 'antilink', 'ANTILINK', 'Elimina enlaces de usuarios no administradores.');
const welcome = toggleCommand('welcome', 'welcome', 'BIENVENIDA', 'Muestra un mensaje cuando alguien entra al grupo.');
const goodbye = toggleCommand('goodbye', 'goodbye', 'DESPEDIDA', 'Muestra un mensaje cuando alguien sale del grupo.');
const antispam = toggleCommand('antispam', 'antispam', 'ANTISPAM', 'Silencia temporalmente a quien escribe demasiado rápido.');
const antifake = toggleCommand('antifake', 'antifake', 'ANTIFAKE', 'Avisa cuando entra un número con formato sospechoso.');

const grupo = {
  name: 'grupo',
  aliases: ['group'],
  category: 'group',
  description: 'Abre, cierra o muestra información del grupo.',
  usage: '#grupo abrir|cerrar|info',
  groupOnly: true,
  cooldown: 2500,
  async execute(ctx) {
    const action = String(ctx.args[0] || '').toLowerCase();
    if (!action || action === 'info') {
      const metadata = ctx.metadata || (await getGroupMetadata(ctx.sock, ctx.groupJid, { force: true }));
      await ctx.reply(
        [
          '📋 *INFORMACIÓN DEL GRUPO*',
          '',
          `▸ Nombre: *${metadata.subject || '—'}*`,
          `▸ JID: ${ctx.groupJid}`,
          `▸ Miembros: ${Array.isArray(metadata.participants) ? metadata.participants.length : '—'}`,
          `▸ Ajuste: ${metadata.announce ? '🔒 Solo administradores' : '🔓 Todos pueden escribir'}`,
          `▸ Creado: ${metadata.creation ? formatDate(metadata.creation * 1000) : '—'}`
        ].join('\n')
      );
      return;
    }
    if (!['abrir', 'cerrar', 'open', 'close'].includes(action)) {
      throw usageError(`Usa ${activePrefix(ctx)}grupo abrir o ${activePrefix(ctx)}grupo cerrar.`);
    }
    if (!ctx.isOwner && !ctx.isGroupAdmin) throw usageError('Solo administradores del grupo pueden cambiar este ajuste.');
    const close = action === 'cerrar' || action === 'close';
    await ctx.sock.groupSettingUpdate(ctx.groupJid, close ? 'announcement' : 'not_announcement');
    await ctx.reply(close ? '🔒 El grupo quedó cerrado: solo administradores pueden escribir.' : '🔓 El grupo quedó abierto para todos los miembros.');
  }
};

function tagAllCommand(name, description, { silent = false } = {}) {
  return {
    name,
    aliases: name === 'tagall' ? ['todos', 'mencionartodos'] : name === 'invocar' ? ['invocartodos'] : ['tag'],
    category: 'group',
    description,
    usage: `#${name} <mensaje>`,
    groupOnly: true,
    adminOnly: true,
    cooldown: 5000,
    async execute(ctx) {
      const metadata = ctx.metadata || (await getGroupMetadata(ctx.sock, ctx.groupJid, { force: true }));
      const participants = Array.isArray(metadata.participants) ? metadata.participants : [];
      const mentions = uniqueJids(participants.flatMap((participant) => participantJids(participant))).slice(0, 500);
      const message = (ctx.argsText || '').trim() || '📢 Atención a todos los miembros del grupo.';
      const header = silent ? '' : `📢 *${message}*\n\n`;
      const body = silent ? message : mentions.map((jid) => `@${jidNumber(jid)}`).join(' ');
      await ctx.sock.sendMessage(ctx.groupJid, {
        text: `${header}${body}`.trim(),
        ...(silent ? {} : { mentions })
      });
      if (ctx.isExternalGroup) await ctx.reply(`✅ Mensaje enviado al grupo (${mentions.length} miembros).`);
    }
  };
}

const tagall = tagAllCommand('tagall', 'Menciona a todos los miembros con un mensaje.');
const invocar = tagAllCommand('invocar', 'Invoca (menciona) a todos los miembros.');
const hidetag = tagAllCommand('hidetag', 'Envía un mensaje sin mostrar las menciones.', { silent: true });

const link = {
  name: 'link',
  aliases: ['enlace', 'invitelink'],
  category: 'group',
  description: 'Obtiene el enlace de invitación del grupo.',
  usage: '#link',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 3000,
  async execute(ctx) {
    const code = await ctx.sock.groupInviteCode(ctx.groupJid);
    if (!code) throw new Error('WhatsApp no devolvió un código de invitación.');
    await ctx.reply(`🔗 *Enlace del grupo:*\nhttps://chat.whatsapp.com/${code}`);
  }
};

async function resetLink(ctx) {
  const code = await ctx.sock.groupRevokeInvite(ctx.groupJid);
  if (!code) throw new Error('WhatsApp no devolvió el nuevo enlace.');
  await ctx.reply(`♻️ *Enlace restablecido:*\nhttps://chat.whatsapp.com/${code}\n\n▸ El enlace anterior ya no funciona.`);
}

const resetlink = {
  name: 'resetlink',
  aliases: ['nuevolink', 'restablecerlink'],
  category: 'group',
  description: 'Revoca el enlace actual y genera uno nuevo.',
  usage: '#resetlink',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 5000,
  async execute(ctx) {
    await resetLink(ctx);
  }
};

const revoke = {
  name: 'revoke',
  aliases: ['revocarlink'],
  category: 'group',
  description: 'Revoca el enlace de invitación del grupo.',
  usage: '#revoke',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 5000,
  async execute(ctx) {
    await resetLink(ctx);
  }
};

const del = {
  name: 'delete',
  aliases: ['del', 'borrar'],
  category: 'group',
  description: 'Borra el mensaje al que respondes.',
  usage: '#delete (responde al mensaje)',
  groupOnly: true,
  adminOnly: true,
  cooldown: 1500,
  async execute(ctx) {
    if (!ctx.originIsGroup) throw usageError('Responde al mensaje dentro del grupo para borrarlo.');
    const quoted = ctx.getQuoted();
    if (!quoted || !quoted.stanzaId) throw usageError('Responde al mensaje que quieres borrar.');
    const fromBot = quoted.participant && matchesAnyJid(botJids(ctx.sock), [quoted.participant]);
    const key = {
      remoteJid: ctx.groupJid,
      id: quoted.stanzaId,
      participant: quoted.participant || undefined,
      fromMe: Boolean(fromBot)
    };
    await ctx.sock.sendMessage(ctx.groupJid, { delete: key });
    await ctx.reply('🗑️ Mensaje eliminado.');
  }
};

const warn = {
  name: 'warn',
  aliases: ['advertir', 'aviso'],
  category: 'group',
  description: 'Añade una advertencia; a las 3 intenta expulsar al usuario.',
  usage: '#warn @usuario [motivo]',
  groupOnly: true,
  adminOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = targetJids(ctx);
    const guard = isProtectedTarget(ctx, jids);
    if (guard.protected) throw usageError(guard.reason);
    if (!participantFor(ctx, jids)) throw usageError('El usuario no está en este grupo.');
    const reason = (ctx.argsText || '').replace(/@\S+/g, '').trim() || 'Sin motivo';
    const warning = addWarning({
      groupJid: ctx.groupJid,
      userJids: jids,
      reason: reason.slice(0, 300),
      warnedBy: ctx.senderJid
    });
    const mention = mentionList(jids);
    if (warning.count < 3) {
      await ctx.reply(
        `⚠️ *ADVERTENCIA ${warning.count}/3*\n\n▸ Usuario: ${mention}\n▸ Motivo: ${reason.slice(0, 300)}\n▸ Al llegar a 3 se intentará expulsar.`,
        { mentions: jids }
      );
      return;
    }

    clearWarnings(ctx.groupJid, jids);
    if (!ctx.isBotAdmin) {
      await ctx.reply(
        `⚠️ ${mention} llegó a 3 advertencias, pero *no soy administrador* del grupo. No se expulsó a nadie.`,
        { mentions: jids }
      );
      return;
    }
    try {
      const jid = actionJid(ctx, jids);
      const results = await ctx.sock.groupParticipantsUpdate(ctx.groupJid, [jid], 'remove');
      const confirmed = anyConfirmed(results);
      await ctx.reply(
        confirmed
          ? `🚪 ${mention} llegó a 3 advertencias y fue expulsado.\n\n${statusText(results)}`
          : `⚠️ ${mention} llegó a 3 advertencias. WhatsApp no confirmó la expulsión:\n${statusText(results)}`,
        { mentions: jids }
      );
    } catch (error) {
      await ctx.reply(
        `⚠️ ${mention} llegó a 3 advertencias, pero la expulsión falló: ${error.message}`,
        { mentions: jids }
      );
    }
  }
};

const unwarn = {
  name: 'unwarn',
  aliases: ['quitaraviso', 'perdonar'],
  category: 'group',
  description: 'Elimina las advertencias de un usuario.',
  usage: '#unwarn @usuario',
  groupOnly: true,
  adminOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = targetJids(ctx);
    if (!jids.length) throw usageError('Menciona o responde al usuario.');
    const count = countWarnings(ctx.groupJid, jids);
    if (!count) throw usageError('Ese usuario no tiene advertencias.');
    clearWarnings(ctx.groupJid, jids);
    await ctx.reply(`✅ Se eliminaron ${count} advertencia(s) de ${mentionList(jids)}.`, { mentions: jids });
  }
};

const warnings = {
  name: 'warnings',
  aliases: ['advertencias', 'avisos'],
  category: 'group',
  description: 'Consulta las advertencias del grupo o de un usuario.',
  usage: '#warnings [@usuario]',
  groupOnly: true,
  cooldown: 2500,
  async execute(ctx) {
    const jids = targetJids(ctx);
    const rows = listWarnings(ctx.groupJid, jids.length ? jids : null);
    if (!rows.length) {
      await ctx.reply('✅ No hay advertencias registradas' + (jids.length ? ' para ese usuario.' : ' en este grupo.'));
      return;
    }
    const lines = rows.slice(0, 30).map((row, index) => {
      return `${index + 1}. @${jidNumber(row.user_jid || row.jid || (row.jids && row.jids[0]) || '')} · ${row.reason || 'Sin motivo'} · ${formatDate(row.created_at)}`;
    });
    if (rows.length > lines.length) lines.push(`… y ${rows.length - lines.length} más.`);
    await ctx.reply(`⚠️ *ADVERTENCIAS (${rows.length})*\n\n${lines.join('\n')}`, {
      mentions: rows.flatMap((row) => row.jids)
    });
  }
};

const mute = {
  name: 'mute',
  aliases: ['silenciar'],
  category: 'group',
  description: 'Silencia los mensajes de un usuario durante un tiempo.',
  usage: '#mute @usuario [minutos]',
  groupOnly: true,
  adminOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = targetJids(ctx);
    const guard = isProtectedTarget(ctx, jids);
    if (guard.protected) throw usageError(guard.reason);
    if (!participantFor(ctx, jids)) throw usageError('El usuario no está en este grupo.');
    const numbers = (ctx.argsText || '')
      .split(/\s+/)
      .map((item) => Number(item.replace(/\D/g, '')))
      .filter((item) => Number.isInteger(item) && item > 0 && item <= 120);
    const minutes = numbers[0] || 10;
    const until = Date.now() + minutes * 60 * 1000;
    muteUser({
      groupJid: ctx.groupJid,
      userJids: jids,
      until,
      mutedBy: ctx.senderJid,
      reason: 'Silenciado por administrador'
    });
    await ctx.reply(
      `🔇 ${mentionList(jids)} quedó silenciado durante ${formatDuration(minutes * 60 * 1000)}.\n` +
        `▸ Puedo borrar sus mensajes solo si soy administrador.`,
      { mentions: jids }
    );
  }
};

const unmute = {
  name: 'unmute',
  aliases: ['desilenciar'],
  category: 'group',
  description: 'Quita el silencio de un usuario.',
  usage: '#unmute @usuario',
  groupOnly: true,
  adminOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = targetJids(ctx);
    if (!jids.length) throw usageError('Menciona o responde al usuario.');
    const removed = unmuteUser(ctx.groupJid, jids);
    await ctx.reply(removed ? `🔊 ${mentionList(jids)} ya puede escribir.` : 'ℹ️ Ese usuario no estaba silenciado.', {
      mentions: jids
    });
  }
};

const poll = {
  name: 'poll',
  aliases: ['encuesta', 'votacion'],
  category: 'group',
  description: 'Crea una encuesta en el grupo.',
  usage: '#poll ¿Pregunta? | Opción 1 | Opción 2',
  groupOnly: true,
  cooldown: 5000,
  async execute(ctx) {
    const raw = (ctx.argsText || '').trim();
    if (!raw) throw usageError(`Escribe: ${activePrefix(ctx)}poll ¿Pregunta? | Opción 1 | Opción 2`);
    const parts = raw.split('|').map((part) => part.trim()).filter(Boolean);
    if (parts.length < 3) throw usageError('La encuesta necesita una pregunta y al menos dos opciones separadas por |.');
    const question = parts.shift().slice(0, 200);
    const options = parts.slice(0, 12).map((option) => option.slice(0, 100));
    if (options.length < 2) throw usageError('Añade al menos dos opciones.');
    await ctx.sock.sendMessage(ctx.groupJid, {
      poll: {
        name: question,
        values: options,
        selectableCount: 1
      }
    });
    if (ctx.isExternalGroup) await ctx.reply('📊 Encuesta enviada al grupo.');
  }
};

const setname = {
  name: 'setname',
  aliases: ['setnombre', 'nombregrupo'],
  category: 'group',
  description: 'Cambia el nombre del grupo.',
  usage: '#setname <nuevo nombre>',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 3000,
  async execute(ctx) {
    const name = (ctx.argsText || '').trim();
    if (!name) throw usageError('Escribe el nuevo nombre del grupo.');
    await ctx.sock.groupUpdateSubject(ctx.groupJid, name.slice(0, 100));
    await ctx.reply(`✏️ Nombre del grupo actualizado a *${name.slice(0, 100)}*.`);
  }
};

const setdesc = {
  name: 'setdesc',
  aliases: ['setdescripcion', 'descgrupo'],
  category: 'group',
  description: 'Cambia la descripción del grupo.',
  usage: '#setdesc <nueva descripción>',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 3000,
  async execute(ctx) {
    const description = (ctx.argsText || '').trim();
    await ctx.sock.groupUpdateDescription(ctx.groupJid, description.slice(0, 512));
    await ctx.reply(description ? '✏️ Descripción del grupo actualizada.' : '🗑️ Descripción del grupo eliminada.');
  }
};

const setppgc = {
  name: 'setppgc',
  aliases: ['setfotogrupo', 'fotogrupo'],
  category: 'group',
  description: 'Cambia la foto del grupo con una imagen respondida.',
  usage: '#setppgc (responde a una imagen)',
  groupOnly: true,
  adminOnly: true,
  botAdmin: true,
  cooldown: 5000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw usageError('Responde a una imagen para usarla como foto del grupo.');
    if (!['image', 'sticker'].includes(media.type)) throw usageError('La foto debe ser una imagen.');
    const buffer = media.type === 'sticker' ? await ffmpeg.stickerToImage(media.buffer) : media.buffer;
    await ctx.sock.updateProfilePicture(ctx.groupJid, buffer);
    await ctx.reply('🖼️ Foto del grupo actualizada.');
  }
};

const admins = {
  name: 'admins',
  aliases: ['administradores'],
  category: 'group',
  description: 'Lista los administradores del grupo.',
  usage: '#admins',
  groupOnly: true,
  cooldown: 2500,
  async execute(ctx) {
    const metadata = ctx.metadata || (await getGroupMetadata(ctx.sock, ctx.groupJid, { force: true }));
    const list = (metadata.participants || []).filter(
      (participant) => participant.admin === 'admin' || participant.admin === 'superadmin' || participant.admin === true
    );
    if (!list.length) {
      await ctx.reply('ℹ️ No hay administradores detectados.');
      return;
    }
    const lines = list.map((participant, index) => {
      const jids = participantJids(participant);
      const role = participant.admin === 'superadmin' ? '👑 creador' : '🛡️ admin';
      return `${index + 1}. @${jidNumber(jids[0])} · ${role}`;
    });
    await ctx.reply(`🛡️ *ADMINISTRADORES (${list.length})*\n\n${lines.join('\n')}`, {
      mentions: uniqueJids(list.flatMap((participant) => participantJids(participant)))
    });
  }
};

const infogrupo = {
  name: 'infogrupo',
  aliases: ['grupinfo', 'infoGrupo'],
  category: 'group',
  description: 'Muestra información completa y ajustes del grupo.',
  usage: '#infogrupo',
  groupOnly: true,
  cooldown: 2500,
  async execute(ctx) {
    const metadata = ctx.metadata || (await getGroupMetadata(ctx.sock, ctx.groupJid, { force: true }));
    const settings = getGroup(ctx.groupJid) || ensureGroup(ctx.groupJid, metadata.subject);
    const participants = Array.isArray(metadata.participants) ? metadata.participants : [];
    const adminsCount = participants.filter(
      (participant) => participant.admin === 'admin' || participant.admin === 'superadmin' || participant.admin === true
    ).length;
    const mutes = listMutes(ctx.groupJid);
    const lines = [
      `📋 *${metadata.subject || 'GRUPO'}*`,
      '',
      `▸ JID: ${ctx.groupJid}`,
      `▸ Miembros: ${participants.length}`,
      `▸ Administradores: ${adminsCount}`,
      `▸ Creado: ${metadata.creation ? formatDate(metadata.creation * 1000) : '—'}`,
      `▸ Escritura: ${metadata.announce ? 'solo administradores' : 'todos'}`,
      `▸ Restricción: ${metadata.restrict ? 'solo administradores editan' : 'todos editan'}`,
      '',
      '⚙️ *AJUSTES*',
      `▸ Antilink: ${settings.antilink ? '✅' : '❌'}`,
      `▸ Antispam: ${settings.antispam ? '✅' : '❌'}`,
      `▸ Antifake: ${settings.antifake ? '✅' : '❌'}`,
      `▸ Bienvenida: ${settings.welcome ? '✅' : '❌'}`,
      `▸ Despedida: ${settings.goodbye ? '✅' : '❌'}`,
      `▸ Silenciados: ${mutes.length}`
    ];
    await ctx.reply(lines.join('\n'));
  }
};

module.exports = [
  kick,
  add,
  promote,
  demote,
  grupo,
  tagall,
  invocar,
  hidetag,
  link,
  resetlink,
  revoke,
  antilink,
  welcome,
  goodbye,
  antispam,
  antifake,
  del,
  warn,
  unwarn,
  warnings,
  mute,
  unmute,
  poll,
  setname,
  setdesc,
  setppgc,
  admins,
  infogrupo
];
