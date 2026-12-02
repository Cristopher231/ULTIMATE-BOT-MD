'use strict';

const fs = require('fs');
const vm = require('vm');
const util = require('util');
const config = require('../../config');
const settings = require('../../database/settings');
const statsDb = require('../../database/stats');
const ownersDb = require('../../database/owners');
const economy = require('../../database/economy');
const { blockUser, unblockUser } = require('../../database/moderation');
const { getDatabaseSize } = require('../../database/stats');
const { getCommand, listCommands } = require('../../lib/commandRegistry');
const { getGroupMetadata } = require('../../lib/groupCache');
const lifecycle = require('../../lib/lifecycle');
const backup = require('../../services/backup');
const updater = require('../../services/updater');
const ffmpeg = require('../../services/ffmpeg');
const { logFile } = require('../../lib/logger');
const {
  targetJids,
  mentionList,
  sendChunks,
  formatCoins,
  activePrefix
} = require('../../lib/commandHelpers');
const { normalizeJid, jidNumber, matchesAnyJid, isGroupJid, uniqueJids } = require('../../utils/jid');
const { extractGroupJid, inviteCode, isInviteLink, isValidPrefix } = require('../../utils/validate');
const { formatBytes, formatNumber, formatDate, formatUptime } = require('../../utils/format');
const { sleep } = require('../../utils/time');
const { botJids } = require('../../handlers/permissions');

function usageError(message) {
  return Object.assign(new Error(message), { code: 'USAGE' });
}

function stripPrefix(value) {
  return String(value || '')
    .trim()
    .replace(/^[.#!/]+/, '')
    .toLowerCase();
}

function targetText(ctx) {
  const jids = targetJids(ctx);
  if (!jids.length) throw usageError('Menciona, responde o escribe el número del usuario de destino.');
  return jids;
}

function isProtectedTarget(ctx, jids) {
  if (matchesAnyJid(botJids(ctx.sock), jids)) throw usageError('No puedo aplicar esta acción al propio bot.');
  if (ownersDb.isOwnerJids(jids)) throw usageError('No puedo aplicar esta acción a un propietario del bot.');
  if (matchesAnyJid(ctx.senderJids, jids)) throw usageError('No puedes aplicar esta acción contra ti mismo.');
}

const cmdmenu = {
  name: 'cmdmenu',
  aliases: ['menuowner', 'ownermenu'],
  category: 'owner',
  description: 'Muestra el menú exclusivo de propietario.',
  usage: '#cmdmenu',
  ownerOnly: true,
  cooldown: 2500,
  async execute(ctx) {
    const prefix = activePrefix(ctx);
    const commands = (ctx.commands || [])
      .filter((command) => command.category === 'owner' || command.category === 'pranks')
      .filter((command) => ctx.isPrimaryOwner || !command.primaryOnly)
      .sort((left, right) => left.category.localeCompare(right.category) || left.name.localeCompare(right.name));
    const sections = new Map();
    for (const command of commands) {
      if (!sections.has(command.category)) sections.set(command.category, []);
      sections.get(command.category).push(command);
    }
    const lines = [];
    for (const [category, list] of sections) {
      lines.push(category === 'pranks' ? '🎭 *BROMAS*' : '👑 *PROPIETARIO*', '');
      for (const command of list) {
        lines.push(`▸ *${prefix}${command.name}* — ${command.description}`);
        lines.push(`   ${command.usage}`);
      }
      lines.push('');
    }
    lines.push(`▸ Usa *${prefix}help <comando>* para más detalles.`);
    await sendChunks(ctx, lines.join('\n'));
  }
};

const cmdon = {
  name: 'cmdon',
  aliases: ['habilitarcomando', 'enable'],
  category: 'owner',
  description: 'Activa un comando desactivado (o todos con "all").',
  usage: '#cmdon <comando|all>',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const name = stripPrefix(ctx.args[0]);
    if (!name) {
      const disabled = settings.getDisabledCommands();
      await ctx.reply(
        disabled.length
          ? `🟢 *COMANDOS DESACTIVADOS*\n\n${disabled.map((item) => `▸ ${item}`).join('\n')}\n\n▸ Activa uno con *${activePrefix(ctx)}cmdon <comando>*.`
          : 'ℹ️ No hay comandos desactivados.'
      );
      return;
    }

    if (name === 'all' || name === 'todos') {
      settings.setDisabledCommands([]);
      await ctx.reply('✅ Todos los comandos no esenciales quedaron activados.');
      return;
    }

    const command = getCommand(name);
    if (!command) throw usageError(`El comando *${name}* no existe.`);
    const disabled = settings.getDisabledCommands().filter((item) => item !== command.name);
    settings.setDisabledCommands(disabled);
    await ctx.reply(`✅ *${command.name}* está activado.`);
  }
};

const cmdoff = {
  name: 'cmdoff',
  aliases: ['cmdof', 'deshabilitarcomando', 'disable'],
  category: 'owner',
  description: 'Desactiva un comando globalmente (o todos con "all").',
  usage: '#cmdoff <comando|all>',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const name = stripPrefix(ctx.args[0]);
    if (!name) {
      const disabled = settings.getDisabledCommands();
      await ctx.reply(
        disabled.length
          ? `🔴 *COMANDOS DESACTIVADOS*\n\n${disabled.map((item) => `▸ ${item}`).join('\n')}\n\n▸ Actívalos con *${activePrefix(ctx)}cmdon <comando>*.`
          : 'ℹ️ No hay comandos desactivados. Usa *cmdoff <comando>* para desactivar uno.'
      );
      return;
    }

    if (name === 'all' || name === 'todos') {
      const eligible = listCommands()
        .filter((command) => !command.essential && command.category !== 'owner' && !command.primaryOnly)
        .map((command) => command.name);
      await ctx.requestConfirmation(`Desactivar ${eligible.length} comandos no esenciales`, async () => {
        settings.setDisabledCommands(eligible);
        await ctx.reply(`🔴 Se desactivaron ${eligible.length} comandos no esenciales. Usa *${activePrefix(ctx)}cmdon all* para reactivarlos.`);
      });
      return;
    }

    const command = getCommand(name);
    if (!command) throw usageError(`El comando *${name}* no existe.`);
    if (command.category === 'owner' || command.essential || command.primaryOnly) {
      throw usageError('Los comandos de propietario y emergencia no se pueden desactivar.');
    }
    const disabled = new Set(settings.getDisabledCommands());
    disabled.add(command.name);
    settings.setDisabledCommands([...disabled]);
    await ctx.reply(`🔴 *${command.name}* está desactivado. Los propietarios conservan el control del bot.`);
  }
};

const restart = {
  name: 'restart',
  aliases: ['reiniciar'],
  category: 'owner',
  description: 'Reinicia el proceso; start.sh lo vuelve a iniciar.',
  usage: '#restart',
  primaryOnly: true,
  cooldown: 5000,
  async execute(ctx) {
    await ctx.reply('🔄 Reiniciando ULTIMATE-MD...');
    setTimeout(() => lifecycle.shutdown('restart'), 700);
  }
};

const update = {
  name: 'update',
  aliases: ['actualizar'],
  category: 'owner',
  description: 'Actualiza desde Git, verifica y revierte si falla.',
  usage: '#update',
  primaryOnly: true,
  cooldown: 10000,
  async execute(ctx) {
    await ctx.requestConfirmation('Actualizar el bot desde el repositorio Git', async () => {
      await ctx.reply('⬇️ Buscando actualizaciones y verificando el proyecto...');
      try {
        const result = await updater.updateFromGit();
        const output = result.output.join('\n');
        if (result.upToDate) {
          await sendChunks(ctx, `✅ *SIN CAMBIOS*\n\n${output}`);
        } else {
          await sendChunks(ctx, `✅ *ACTUALIZACIÓN COMPLETADA*\n\n${output}\n\n▸ Usa ${activePrefix(ctx)}restart para aplicar los cambios.`);
        }
      } catch (error) {
        await sendChunks(ctx, `❌ *ACTUALIZACIÓN FALLIDA*\n\n${String(error.message || error).slice(0, 5000)}`);
      }
    });
  }
};

const banuser = {
  name: 'banuser',
  aliases: ['banear', 'prohibir'],
  category: 'owner',
  description: 'Bloquea internamente a un usuario del bot.',
  usage: '#banuser @usuario [motivo]',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = targetText(ctx);
    isProtectedTarget(ctx, jids);
    const reason = (ctx.argsText || '').replace(/@\S+/g, '').trim() || 'Decisión del propietario';
    await ctx.requestConfirmation(`Banear a ${mentionList(jids)} del bot`, async () => {
      const entry = blockUser(jids, { kind: 'ban', reason: reason.slice(0, 300), blockedBy: ctx.senderJid });
      await ctx.reply(`🚫 *USUARIO BANEADO*\n\n▸ Usuario: ${mentionList(jids)}\n▸ Motivo: ${entry.reason}\n▸ Usa *${activePrefix(ctx)}unbanuser* para revertirlo.`, {
        mentions: jids
      });
    });
  }
};

const unbanuser = {
  name: 'unbanuser',
  aliases: ['desbanear', 'perdonaruser'],
  category: 'owner',
  description: 'Quita el bloqueo interno de un usuario.',
  usage: '#unbanuser @usuario',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = targetText(ctx);
    const result = unblockUser(jids);
    await ctx.reply(result.removed ? `✅ Se quitó el bloqueo de ${mentionList(jids)}.` : 'ℹ️ Ese usuario no estaba bloqueado.', {
      mentions: jids
    });
  }
};

const join = {
  name: 'join',
  aliases: ['unirme', 'entrargrupo'],
  category: 'owner',
  description: 'Hace que el bot se una a un grupo por enlace de invitación.',
  usage: '#join https://chat.whatsapp.com/...',
  ownerOnly: true,
  cooldown: 5000,
  async execute(ctx) {
    const raw = (ctx.argsText || '').trim();
    const code = isInviteLink(raw) ? inviteCode(raw) : raw;
    if (!code || !/^[A-Za-z0-9_-]{10,}$/.test(code)) {
      throw usageError(`Envía un enlace válido: ${activePrefix(ctx)}join https://chat.whatsapp.com/...`);
    }
    const groupId = await ctx.sock.groupAcceptInvite(code);
    if (!groupId) throw new Error('WhatsApp no confirmó la entrada al grupo.');
    await ctx.reply(`✅ El bot se unió al grupo *${groupId}*.`);
  }
};

const leave = {
  name: 'leave',
  aliases: ['salirgrupo', 'salir'],
  category: 'owner',
  description: 'Hace que el bot salga de un grupo.',
  usage: '#leave 120000000000@g.us',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const target = extractGroupJid(ctx.args) || (isGroupJid(ctx.chatJid) ? ctx.chatJid : '');
    if (!target) throw usageError(`Indica el grupo: ${activePrefix(ctx)}leave 120000000000@g.us`);
    let subject = target;
    try {
      const metadata = await getGroupMetadata(ctx.sock, target, { force: true });
      subject = metadata.subject || target;
    } catch {
      // Se puede salir igualmente si el grupo ya no es accesible.
    }
    await ctx.requestConfirmation(`Salir del grupo ${subject} (${target})`, async () => {
      await ctx.sock.groupLeave(target);
      await ctx.reply(`👋 El bot salió de *${subject}*.`);
    });
  }
};

const broadcast = {
  name: 'broadcast',
  aliases: ['difundir', 'anuncio'],
  category: 'owner',
  description: 'Envía un anuncio a todos los grupos conocidos.',
  usage: '#broadcast <mensaje>',
  ownerOnly: true,
  cooldown: 20000,
  async execute(ctx) {
    const message = (ctx.argsText || '').trim();
    if (!message) throw usageError(`Escribe el mensaje: ${activePrefix(ctx)}broadcast Mantenimiento programado.`);
    let groups = [];
    try {
      if (typeof ctx.sock.groupFetchAllParticipating === 'function') {
        const map = await ctx.sock.groupFetchAllParticipating();
        groups = Object.keys(map || {});
      }
    } catch (error) {
      ctx.logger.warn(`broadcast: no se pudo listar grupos: ${error.message}`);
    }
    if (!groups.length) {
      const { getAllGroups } = require('../../database/groups');
      groups = getAllGroups().map((group) => group.jid);
    }
    groups = uniqueJids(groups.filter((jid) => isGroupJid(jid))).slice(0, 200);
    if (!groups.length) throw usageError('No hay grupos registrados para enviar el anuncio.');

    await ctx.requestConfirmation(`Enviar el anuncio a ${groups.length} grupo(s)`, async () => {
      let sent = 0;
      let failed = 0;
      await ctx.reply(`📣 Enviando el anuncio a ${groups.length} grupo(s)...`);
      for (const groupJid of groups) {
        try {
          await ctx.sock.sendMessage(groupJid, { text: `📢 *ANUNCIO*\n\n${message}` });
          sent += 1;
        } catch (error) {
          failed += 1;
          ctx.logger.warn(`broadcast falló en ${groupJid}: ${error.message}`);
        }
        await sleep(350);
      }
      await ctx.reply(`📣 *ANUNCIO ENVIADO*\n\n▸ Confirmados: ${sent}\n▸ Fallidos: ${failed}`);
    });
  }
};

const evalCommand = {
  name: 'eval',
  aliases: ['evaluate'],
  category: 'owner',
  description: 'Ejecuta JavaScript de diagnóstico (desactivado por defecto).',
  usage: '#eval <código>',
  primaryOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    if (!config.enableEval) {
      throw Object.assign(
        new Error('Eval está desactivado. Define ENABLE_EVAL=true en .env y reinicia para habilitarlo.'),
        { code: 'EVAL_DISABLED' }
      );
    }
    const code = (ctx.argsText || '').trim();
    if (!code) throw usageError('Escribe el código JavaScript que quieres evaluar.');
    await ctx.requestConfirmation('Ejecutar código con #eval', async () => {
      const sandbox = {
        ctx: {
          chatJid: ctx.chatJid,
          groupJid: ctx.groupJid,
          senderJid: ctx.senderJid,
          args: ctx.args,
          reply: (text) => ctx.reply(String(text))
        },
        sock: ctx.sock,
        settings,
        economy,
        console: {
          log: (...args) => ctx.logger.info(args.map((value) => util.inspect(value)).join(' ')),
          error: (...args) => ctx.logger.error(args.map((value) => util.inspect(value)).join(' '))
        }
      };
      try {
        const result = await vm.runInNewContext(`(async () => { ${code}\n})()`, sandbox, { timeout: 5000 });
        const output = typeof result === 'string' ? result : util.inspect(result, { depth: 4 });
        await ctx.reply(`🧪 *EVAL*\n\n${String(output || 'Sin resultado').slice(0, 3500)}`);
      } catch (error) {
        await ctx.reply(`❌ *EVAL FALLÓ*\n\n${String(error.message || error).slice(0, 1200)}`);
      }
    });
  }
};

const setprefix = {
  name: 'setprefix',
  aliases: ['prefijo'],
  category: 'owner',
  description: 'Cambia el prefijo principal del bot.',
  usage: '#setprefix <prefijo>',
  primaryOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const prefix = (ctx.args[0] || '').trim();
    if (!isValidPrefix(prefix)) throw usageError('El prefijo debe tener entre 1 y 3 caracteres, sin espacios ni dígitos.');
    settings.setActivePrefix(prefix);
    await ctx.reply(`✅ Prefijo principal cambiado a *${prefix}*.\n▸ También se aceptan . # ! / y el prefijo anterior mientras el proceso siga activo.`);
  }
};

const addowner = {
  name: 'addowner',
  aliases: ['añadirowner', 'agregarowner'],
  category: 'owner',
  description: 'Añade un propietario secundario.',
  usage: '#addowner @usuario',
  primaryOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = targetText(ctx);
    const bot = botJids(ctx.sock);
    if (matchesAnyJid(bot, jids)) throw usageError('El bot no puede ser su propio propietario.');
    const existing = ownersDb.findOwnerByJids(jids);
    if (existing) {
      await ctx.reply(
        existing.is_primary
          ? 'ℹ️ Ese número ya es el propietario principal.'
          : `ℹ️ Ese número ya es propietario secundario (${mentionList(existing.jids)}).`,
        { mentions: existing.jids }
      );
      return;
    }
    const owner = ownersDb.addOwner(jids, { name: ctx.pushName, addedBy: ctx.senderJid });
    await ctx.reply(`👑 *PROPIETARIO SECUNDARIO AÑADIDO*\n\n▸ Usuario: ${mentionList(owner.jids)}\n▸ Ya puede usar comandos privados y de grupo.`, {
      mentions: owner.jids
    });
  }
};

const delowner = {
  name: 'delowner',
  aliases: ['quitarowner', 'eliminarowner'],
  category: 'owner',
  description: 'Quita un propietario secundario.',
  usage: '#delowner @usuario',
  primaryOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = targetText(ctx);
    const owner = ownersDb.findOwnerByJids(jids);
    if (!owner) throw usageError('Ese usuario no es propietario.');
    if (owner.is_primary) throw usageError('No se puede eliminar al propietario principal.');
    await ctx.requestConfirmation(`Quitar como propietario a ${mentionList(owner.jids)}`, async () => {
      const result = ownersDb.removeOwner(owner.jids);
      await ctx.reply(result.removed ? '✅ Propietario secundario eliminado.' : '❌ No se pudo eliminar al propietario.');
    });
  }
};

const owners = {
  name: 'owners',
  aliases: ['propietarios', 'listowners'],
  category: 'owner',
  description: 'Lista todos los propietarios autorizados.',
  usage: '#owners',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const list = ownersDb.listOwners();
    if (!list.length) {
      await ctx.reply('⚠️ No hay propietarios configurados.');
      return;
    }
    const lines = list.map((owner) => {
      const role = owner.is_primary ? '👑 principal' : '👤 secundario';
      return `▸ ${role} · @${jidNumber(owner.jid)}${owner.name ? ` · ${owner.name}` : ''}`;
    });
    await ctx.reply(`👑 *PROPIETARIOS (${list.length})*\n\n${lines.join('\n')}\n\n▸ Añadido por: ${list.map((owner) => owner.added_by || 'config').filter(Boolean).join(', ')}`, {
      mentions: list.flatMap((owner) => owner.jids)
    });
  }
};

async function setBlockStatus(ctx, action) {
  const jids = targetText(ctx);
  isProtectedTarget(ctx, jids);
  const jid = normalizeJid(jids[0]);
  await ctx.requestConfirmation(`${action === 'block' ? 'Bloquear' : 'Desbloquear'} a ${mentionList(jids)} en WhatsApp`, async () => {
    await ctx.sock.updateBlockStatus(jid, action);
    if (action === 'block') {
      blockUser(jids, { kind: 'whatsapp', reason: 'Bloqueado por propietario', blockedBy: ctx.senderJid });
      await ctx.reply(`🚫 ${mentionList(jids)} fue bloqueado en WhatsApp y en el bot.`, { mentions: jids });
    } else {
      unblockUser(jids);
      await ctx.reply(`✅ ${mentionList(jids)} fue desbloqueado en WhatsApp y en el bot.`, { mentions: jids });
    }
  });
}

const block = {
  name: 'block',
  aliases: ['bloquear'],
  category: 'owner',
  description: 'Bloquea a un usuario en WhatsApp y en el bot.',
  usage: '#block @usuario',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    await setBlockStatus(ctx, 'block');
  }
};

const unblock = {
  name: 'unblock',
  aliases: ['desbloquear'],
  category: 'owner',
  description: 'Desbloquea a un usuario en WhatsApp y en el bot.',
  usage: '#unblock @usuario',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    await setBlockStatus(ctx, 'unblock');
  }
};

const setnamebot = {
  name: 'setnamebot',
  aliases: ['setbotname', 'nombrobot'],
  category: 'owner',
  description: 'Cambia el nombre visible del bot en menús y respuestas.',
  usage: '#setnamebot <nombre>',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const name = (ctx.argsText || '').trim();
    if (!name) throw usageError('Escribe el nuevo nombre del bot.');
    settings.setSetting('bot_name', name.slice(0, 40));
    await ctx.reply(`✅ Nombre del bot cambiado a *${name.slice(0, 40)}*.`);
  }
};

const setbiobot = {
  name: 'setbiobot',
  aliases: ['setbotbio', 'biobot'],
  category: 'owner',
  description: 'Cambia el estado (bio) de WhatsApp del bot.',
  usage: '#setbiobot <texto>',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const bio = (ctx.argsText || '').trim();
    if (!bio) throw usageError('Escribe la nueva biografía del bot (máximo 139 caracteres).');
    await ctx.sock.updateProfileStatus(bio.slice(0, 139));
    settings.setSetting('bot_bio', bio.slice(0, 139));
    await ctx.reply('✅ Biografía del bot actualizada.');
  }
};

const setppbot = {
  name: 'setppbot',
  aliases: ['setbotpp', 'fotobot'],
  category: 'owner',
  description: 'Cambia la foto de perfil del bot.',
  usage: '#setppbot (responde a una imagen)',
  ownerOnly: true,
  cooldown: 5000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw usageError('Responde a una imagen para usarla como foto del bot.');
    if (!['image', 'sticker'].includes(media.type)) throw usageError('La foto debe ser una imagen.');
    const buffer = media.type === 'sticker' ? await ffmpeg.stickerToImage(media.buffer) : media.buffer;
    const botJid = normalizeJid(ctx.sock.user && ctx.sock.user.id);
    if (!botJid) throw new Error('No se pudo identificar el JID del bot.');
    await ctx.sock.updateProfilePicture(botJid, buffer);
    await ctx.reply('🖼️ Foto de perfil del bot actualizada.');
  }
};

const backupCommand = {
  name: 'backup',
  aliases: ['respaldar', 'copia'],
  category: 'owner',
  description: 'Crea un respaldo de la base de datos y lo envía.',
  usage: '#backup',
  ownerOnly: true,
  cooldown: 10000,
  async execute(ctx) {
    const result = backup.createBackup();
    const buffer = fs.readFileSync(result.path);
    await ctx.sendMedia(
      {
        buffer,
        type: 'document',
        mimetype: 'application/x-sqlite3',
        fileName: result.filename
      },
      `💾 *RESPALDO CREADO*\n\n▸ Archivo: ${result.filename}\n▸ Tamaño: ${formatBytes(result.size)}\n▸ Guarda este archivo en un lugar seguro.`
    );
  }
};

const restore = {
  name: 'restore',
  aliases: ['restaurar'],
  category: 'owner',
  description: 'Restaura la base de datos desde un respaldo respondido.',
  usage: '#restore (responde al archivo .db)',
  primaryOnly: true,
  cooldown: 10000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw usageError('Responde al archivo de respaldo SQLite.');
    if (media.buffer.length > 128 * 1024 * 1024) throw usageError('El respaldo supera el límite de 128 MB.');
    backup.validateSqlite(media.buffer);
    await ctx.requestConfirmation('Restaurar la base de datos desde el respaldo', async () => {
      const result = backup.restoreBackup(media.buffer);
      if (!ownersDb.hasPrimaryOwner() && /^\d{8,15}$/.test(config.ownerNumber)) {
        ownersDb.ensurePrimaryOwner(`${config.ownerNumber}@s.whatsapp.net`, 'Propietario principal');
      }
      await ctx.reply(`✅ *BASE DE DATOS RESTAURADA*\n\n▸ Archivo: ${result.databasePath}\n▸ Los datos anteriores fueron reemplazados.`);
    });
  }
};

const logs = {
  name: 'logs',
  aliases: ['log', 'registros'],
  category: 'owner',
  description: 'Muestra las últimas líneas del registro del bot.',
  usage: '#logs',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    if (!fs.existsSync(logFile)) {
      await ctx.reply('ℹ️ Todavía no hay archivo de logs.');
      return;
    }
    const content = fs.readFileSync(logFile, 'utf8');
    const tail = content.slice(-4000);
    await sendChunks(ctx, `📜 *ÚLTIMOS LOGS*\n\n\`\`\`\n${tail.replace(/```/g, '´´´')}\n\`\`\``);
  }
};

const stats = {
  name: 'stats',
  aliases: ['estadisticas', 'metricas'],
  category: 'owner',
  description: 'Muestra estadísticas completas del bot y la base de datos.',
  usage: '#stats',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const data = statsDb.getStats();
    await ctx.reply(
      [
        '📊 *ESTADÍSTICAS*',
        '',
        `▸ Uptime: ${formatUptime(process.uptime())}`,
        `▸ Comandos totales: ${formatNumber(data.commandsTotal)}`,
        `▸ Comandos hoy: ${formatNumber(data.commandsToday)}`,
        `▸ Usuarios: ${formatNumber(data.users)} (${formatNumber(data.registered)} registrados)`,
        `▸ Grupos: ${formatNumber(data.groups)}`,
        `▸ Propietarios: ${formatNumber(data.owners)}`,
        `▸ Bloqueados: ${formatNumber(data.blocked)}`,
        `▸ Advertencias: ${formatNumber(data.warnings)}`,
        `▸ Etiquetas especiales: ${formatNumber(data.specialTags)}`,
        `▸ Bromas activas: ${formatNumber(data.activePranks)}`,
        `▸ Transacciones: ${formatNumber(data.transactions)}`,
        `▸ Historial: ${formatNumber(data.history)} comandos`,
        `▸ Base de datos: ${formatBytes(getDatabaseSize())}`,
        `▸ Fecha: ${formatDate(new Date())}`
      ].join('\n')
    );
  }
};

const maintenance = {
  name: 'maintenance',
  aliases: ['mantenimiento'],
  category: 'owner',
  description: 'Activa el modo mantenimiento para usuarios no propietarios.',
  usage: '#maintenance',
  primaryOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    settings.setMaintenance(true);
    await ctx.reply('🛠️ Mantenimiento activado. Solo los propietarios pueden usar comandos.');
  }
};

const maintenanceoff = {
  name: 'maintenanceoff',
  aliases: ['findemantenimiento'],
  category: 'owner',
  description: 'Desactiva el modo mantenimiento.',
  usage: '#maintenanceoff',
  primaryOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    settings.setMaintenance(false);
    await ctx.reply('✅ Mantenimiento desactivado. Todos pueden volver a usar el bot.');
  }
};

const shutdown = {
  name: 'shutdown',
  aliases: ['apagar', 'detener'],
  category: 'owner',
  description: 'Apaga el bot de forma limpia.',
  usage: '#shutdown',
  primaryOnly: true,
  cooldown: 5000,
  async execute(ctx) {
    await ctx.requestConfirmation('Apagar el bot', async () => {
      await ctx.reply('🛑 Apagando ULTIMATE-MD...');
      setTimeout(() => lifecycle.shutdown('owner-shutdown'), 700);
    });
  }
};

module.exports = [
  cmdmenu,
  cmdon,
  cmdoff,
  restart,
  update,
  banuser,
  unbanuser,
  join,
  leave,
  broadcast,
  evalCommand,
  setprefix,
  addowner,
  delowner,
  owners,
  block,
  unblock,
  setnamebot,
  setbiobot,
  setppbot,
  backupCommand,
  restore,
  logs,
  stats,
  maintenance,
  maintenanceoff,
  shutdown
];
