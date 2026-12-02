'use strict';

const config = require('../../config');
const style = require('../../lib/style');
const settings = require('../../database/settings');
const stats = require('../../database/stats');
const owners = require('../../database/owners');
const groups = require('../../database/groups');
const { formatUptime, formatBytes, formatNumber, formatDate } = require('../../utils/format');
const { jidNumber } = require('../../utils/jid');
const { sendChunks } = require('../../lib/commandHelpers');
const ffmpeg = require('../../services/ffmpeg');
const downloader = require('../../services/downloader');
const ai = require('../../services/ai');

const CATEGORY_ORDER = ['menu', 'download', 'sticker', 'group', 'economy', 'games', 'ai', 'owner', 'pranks'];

function visibleCommands(ctx) {
  return (ctx.commands || []).filter(
    (command) =>
      !command.hidden &&
      (ctx.isOwner || (!command.ownerOnly && command.category !== 'owner' && command.category !== 'pranks'))
  );
}

function grouped(ctx) {
  const map = new Map();
  for (const command of visibleCommands(ctx)) {
    if (!map.has(command.category)) map.set(command.category, []);
    map.get(command.category).push(command);
  }
  return [...map.entries()].sort(
    ([left], [right]) => (CATEGORY_ORDER.indexOf(left) + 1 || 99) - (CATEGORY_ORDER.indexOf(right) + 1 || 99)
  );
}

function header(ctx) {
  const prefix = settings.getActivePrefix();
  return style.box(`🤖 ${settings.getBotName()}`, [
    style.statusLine('Prefijo', prefix),
    style.statusLine('Comandos', String(visibleCommands(ctx).length)),
    style.statusLine('Categorías', String(grouped(ctx).length)),
    style.statusLine('Uptime', formatUptime(process.uptime())),
    style.statusLine('Modo', ctx.isOwner ? 'Propietario' : ctx.isGroup ? 'Grupo' : 'Privado')
  ]);
}

function compactMenu(ctx) {
  const prefix = settings.getActivePrefix();
  const sections = grouped(ctx).map(([category, commands]) => {
    const names = commands.map((command) => `${prefix}${command.name}`).join(' · ');
    return `${style.categoryTitle(category)}\n${names}`;
  });
  return [
    header(ctx),
    ...sections,
    style.box('ℹ️ AYUDA', [
      `▸ ${prefix}help <comando> para ver detalles`,
      `▸ ${prefix}allmenu para la lista completa`,
      `▸ ${prefix}menu2 para el menú extendido`,
      `▸ ${prefix}ping para comprobar el bot`
    ])
  ].join('\n\n');
}

function extendedMenu(ctx) {
  const prefix = settings.getActivePrefix();
  const sections = grouped(ctx).map(([category, commands]) => {
    const lines = commands.slice(0, 33).flatMap((command) => [
      style.commandLine(prefix, command.name, command.description),
      command.usage && command.usage !== `${prefix}${command.name}` ? `  ↳ ${command.usage}` : ''
    ]).filter(Boolean);
    return style.box(style.categoryTitle(category), lines);
  });
  return [header(ctx), ...sections].join('\n\n');
}

function fullMenu(ctx) {
  const prefix = settings.getActivePrefix();
  const sections = grouped(ctx).map(([category, commands]) => {
    const lines = commands.flatMap((command) => [
      style.commandLine(prefix, command.name, command.description),
      `  ↳ ${command.usage || `${prefix}${command.name}`}${command.ownerOnly ? ' · solo propietario' : command.adminOnly ? ' · solo admin' : ''}`
    ]);
    return style.box(style.categoryTitle(category), lines);
  });
  return [header(ctx), ...sections].join('\n\n');
}

const menu = {
  name: 'menu',
  aliases: ['menú'],
  category: 'menu',
  description: 'Muestra el menú principal por categorías.',
  usage: '#menu',
  cooldown: 1500,
  async execute(ctx) {
    await sendChunks(ctx, compactMenu(ctx));
  }
};

const allmenu = {
  name: 'allmenu',
  aliases: ['menucompleto'],
  category: 'menu',
  description: 'Muestra todos los comandos con descripción y uso.',
  usage: '#allmenu',
  cooldown: 3000,
  async execute(ctx) {
    await sendChunks(ctx, fullMenu(ctx));
  }
};

const menu2 = {
  name: 'menu2',
  aliases: ['menuextendido'],
  category: 'menu',
  description: 'Muestra un menú extendido con ejemplos.',
  usage: '#menu2',
  cooldown: 3000,
  async execute(ctx) {
    await sendChunks(ctx, extendedMenu(ctx));
  }
};

const help = {
  name: 'help',
  aliases: ['comandos', 'ayuda'],
  category: 'menu',
  description: 'Muestra ayuda general o de un comando concreto.',
  usage: '#help [comando]',
  async execute(ctx) {
    const name = (ctx.args[0] || '').toLowerCase().replace(/^[.#!/]/, '');
    if (!name) {
      await ctx.reply(compactMenu(ctx));
      return;
    }
    const command = visibleCommands(ctx).find(
      (item) => item.name === name || item.aliases.includes(name)
    );
    if (!command) {
      await ctx.reply(`❓ No encontré el comando *${ctx.usedPrefix}${name}*. Usa *${ctx.usedPrefix}allmenu*.`);
      return;
    }
    await ctx.reply(
      style.box(`❓ AYUDA · ${command.name}`, [
        style.statusLine('Categoría', style.categoryTitle(command.category)),
        style.statusLine('Descripción', command.description),
        style.statusLine('Uso', command.usage || `${ctx.usedPrefix}${command.name}`),
        command.aliases.length ? style.statusLine('Alias', command.aliases.map((alias) => `${ctx.usedPrefix}${alias}`).join(', ')) : '',
        style.statusLine('Permisos', command.primaryOnly ? 'Propietario principal' : command.ownerOnly ? 'Propietario' : command.adminOnly ? 'Administrador del grupo' : 'Todos'),
        command.botAdmin ? style.statusLine('Requiere', 'Bot administrador') : ''
      ].filter(Boolean))
    );
  }
};

const ping = {
  name: 'ping',
  aliases: ['pong', 'latencia'],
  category: 'menu',
  description: 'Comprueba si el bot responde y muestra la latencia.',
  usage: '#ping',
  cooldown: 1000,
  async execute(ctx) {
    const latency = Math.max(1, Date.now() - ctx.receivedAt);
    await ctx.reply(
      style.box('🏓 PONG', [
        style.statusLine('Latencia', `${latency} ms`),
        style.statusLine('Uptime', formatUptime(process.uptime())),
        style.statusLine('Conexión', ctx.sock.user ? 'Conectado' : 'Iniciando'),
        style.statusLine('Prefijo', settings.getActivePrefix())
      ])
    );
  }
};

const estado = {
  name: 'estado',
  aliases: ['status', 'info'],
  category: 'menu',
  description: 'Muestra estado, RAM, base de datos y servicios.',
  usage: '#estado',
  cooldown: 1500,
  async execute(ctx) {
    const memory = process.memoryUsage();
    const data = stats.getStats();
    const dbSize = stats.getDatabaseSize();
    const ytDlp = downloader.ytdlpInfo();
    const providers = ai.providerStatus().filter((provider) => provider.configured).map((provider) => provider.id);
    await ctx.reply(
      style.box('📊 ESTADO DEL BOT', [
        style.statusLine('Bot', settings.getBotName()),
        style.statusLine('Uptime', formatUptime(process.uptime())),
        style.statusLine('Node.js', process.version),
        style.statusLine('Plataforma', `${process.platform} ${process.arch}`),
        style.statusLine('RAM RSS', formatBytes(memory.rss)),
        style.statusLine('Heap', formatBytes(memory.heapUsed)),
        style.statusLine('Base de datos', `${formatBytes(dbSize)} · ${data.users} usuarios`),
        style.statusLine('Grupos', String(data.groups)),
        style.statusLine('Propietarios', String(data.owners)),
        style.statusLine('Comandos ejecutados', formatNumber(data.commandsTotal)),
        style.statusLine('ffmpeg', ffmpeg.isAvailable() ? 'Disponible' : 'No instalado'),
        style.statusLine('yt-dlp', ytDlp.available ? `Disponible (${ytDlp.version})` : 'No instalado'),
        style.statusLine('IA', providers.length ? providers.join(', ') : 'Sin proveedores'),
        style.statusLine('Mantenimiento', settings.isMaintenance() ? 'Activado' : 'Desactivado')
      ])
    );
  }
};

const owner = {
  name: 'owner',
  aliases: ['dueño', 'dueno', 'propietario'],
  category: 'menu',
  description: 'Muestra los propietarios autorizados del bot.',
  usage: '#owner',
  async execute(ctx) {
    const list = owners.listOwners();
    if (!list.length) {
      await ctx.reply('⚠️ No hay propietarios configurados. Ejecuta npm run setup.');
      return;
    }
    const primary = list.find((entry) => entry.is_primary);
    const lines = [];
    if (primary) {
      lines.push(`👑 *Principal:* @${jidNumber(primary.jid)}`);
      if (primary.name) lines.push(`  ${primary.name}`);
    }
    const secondary = list.filter((entry) => !entry.is_primary);
    if (secondary.length) {
      lines.push('', `👥 *Secundarios:* ${secondary.length}`);
      if (ctx.isOwner) {
        for (const entry of secondary) lines.push(`▸ @${jidNumber(entry.jid)}${entry.name ? ` · ${entry.name}` : ''}`);
      } else {
        lines.push('▸ Los números se muestran solo a los propietarios.');
      }
    }
    const mentions = ctx.isOwner ? list.flatMap((entry) => entry.jids) : primary ? primary.jids : [];
    await ctx.reply(style.box(`👑 PROPIETARIO · ${settings.getBotName()}`, lines), { mentions });
  }
};

const grupos = {
  name: 'grupos',
  aliases: ['groups', 'listagrupos'],
  category: 'menu',
  description: 'Lista los grupos donde está el bot (solo propietario).',
  usage: '#grupos',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    let entries = [];
    try {
      if (typeof ctx.sock.groupFetchAllParticipating === 'function') {
        const map = await ctx.sock.groupFetchAllParticipating();
        entries = Object.values(map || {}).map((group) => ({
          jid: group.id,
          subject: group.subject || 'Sin nombre',
          size: Array.isArray(group.participants) ? group.participants.length : 0
        }));
        for (const group of entries) groups.ensureGroup(group.jid, group.subject);
      }
    } catch (error) {
      ctx.logger.warn(`No se pudieron consultar los grupos: ${error.message}`);
    }
    if (!entries.length) {
      entries = groups.getAllGroups().map((group) => ({
        jid: group.jid,
        subject: group.subject || 'Sin nombre',
        size: 0
      }));
    }
    if (!entries.length) {
      await ctx.reply('📭 No hay grupos registrados todavía.');
      return;
    }
    entries.sort((left, right) => left.subject.localeCompare(right.subject, 'es'));
    const shown = entries.slice(0, 40);
    const lines = shown.map((group, index) => `${index + 1}. *${group.subject}*\n   ${group.jid}${group.size ? ` · ${group.size} miembros` : ''}`);
    if (entries.length > shown.length) lines.push('', `… y ${entries.length - shown.length} grupo(s) más.`);
    await ctx.reply(style.box(`📋 GRUPOS · ${entries.length}`, lines));
  }
};

const donar = {
  name: 'donar',
  aliases: ['donate', 'apoyar'],
  category: 'menu',
  description: 'Muestra información de apoyo al proyecto.',
  usage: '#donar',
  async execute(ctx) {
    const lines = [settings.getSetting('donate_text', config.donations.text)];
    const link = settings.getSetting('donate_link', config.donations.link);
    if (link) lines.push('', `🔗 ${link}`);
    lines.push('', '▸ No se solicita dinero por usar el bot.', '▸ Nunca compartas claves ni sesiones.');
    await ctx.reply(style.box('💚 DONACIONES', lines));
  }
};

const runtime = {
  name: 'runtime',
  aliases: ['uptime'],
  category: 'menu',
  description: 'Muestra cuánto tiempo lleva activo el bot.',
  usage: '#runtime',
  async execute(ctx) {
    await ctx.reply(`⏱️ *Uptime:* ${formatUptime(process.uptime())}\n📅 *Inicio:* ${formatDate(Date.now() - process.uptime() * 1000)}`);
  }
};

const botinfo = {
  name: 'botinfo',
  aliases: ['bot', 'acerca'],
  category: 'menu',
  description: 'Muestra información técnica del bot.',
  usage: '#botinfo',
  async execute(ctx) {
    const data = stats.getStats();
    await ctx.reply(
      style.box(`ℹ️ ${settings.getBotName()}`, [
        style.statusLine('Versión', config.version),
        style.statusLine('Biblioteca', 'Baileys 6.7.24'),
        style.statusLine('Node.js', process.version),
        style.statusLine('Plataforma', `${process.platform} ${process.arch}`),
        style.statusLine('Uptime', formatUptime(process.uptime())),
        style.statusLine('Propietarios', String(data.owners)),
        style.statusLine('Usuarios registrados', String(data.registered)),
        style.statusLine('Grupos', String(data.groups)),
        style.statusLine('Prefijo', settings.getActivePrefix()),
        style.statusLine('Repositorio', config.repoUrl)
      ])
    );
  }
};

const script = {
  name: 'script',
  aliases: ['repo', 'github'],
  category: 'menu',
  description: 'Muestra el enlace del repositorio del bot.',
  usage: '#script',
  async execute(ctx) {
    await ctx.reply(
      style.box('📦 SCRIPT', [
        `▸ ${settings.getSetting('script_url', config.repoUrl)}`,
        '',
        '▸ Clona el repositorio y revisa el README.',
        '▸ No compartas .env ni session/.',
        '▸ Respeta la licencia MIT.'
      ])
    );
  }
};

const speed = {
  name: 'speed',
  aliases: ['velocidad'],
  category: 'menu',
  description: 'Mide la latencia interna del manejador.',
  usage: '#speed',
  cooldown: 2000,
  async execute(ctx) {
    const start = process.hrtime.bigint();
    const samples = [];
    for (let index = 0; index < 3; index += 1) {
      const before = process.hrtime.bigint();
      settings.getActivePrefix();
      samples.push(Number(process.hrtime.bigint() - before) / 1e6);
    }
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    await ctx.reply(
      style.box('⚡ VELOCIDAD', [
        style.statusLine('Respuesta total', `${Math.max(1, Date.now() - ctx.receivedAt)} ms`),
        style.statusLine('Consulta interna', `${elapsed.toFixed(2)} ms`),
        style.statusLine('Muestras', samples.map((value) => `${value.toFixed(2)} ms`).join(' · ')),
        '',
        '▸ La latencia real depende de WhatsApp y de la red.'
      ])
    );
  }
};

const reportar = {
  name: 'reportar',
  aliases: ['report', 'reporte'],
  category: 'menu',
  description: 'Envía un reporte privado al propietario principal.',
  usage: '#reportar <mensaje>',
  cooldown: 15000,
  async execute(ctx) {
    const report = (ctx.argsText || '').trim();
    if (!report) {
      await ctx.reply(`✍️ Escribe el reporte: *${ctx.usedPrefix}reportar* el bot no responde en mi grupo.`);
      return;
    }
    const primary = owners.getPrimaryOwner();
    if (!primary) {
      await ctx.reply('⚠️ No hay propietario principal configurado.');
      return;
    }
    const text = [
      '📮 *NUEVO REPORTE*',
      '',
      `▸ De: ${ctx.pushName} (${ctx.senderJid})`,
      `▸ Chat: ${ctx.chatJid}`,
      `▸ Fecha: ${formatDate(new Date())}`,
      '',
      report.slice(0, 1500)
    ].join('\n');
    try {
      await ctx.sock.sendMessage(primary.jid, { text });
      await ctx.reply('✅ Reporte enviado al propietario principal.');
    } catch (error) {
      ctx.logger.error(`No se pudo enviar el reporte: ${error.message}`);
      await ctx.reply('❌ No pude enviar el reporte. Inténtalo más tarde.');
    }
  }
};

module.exports = [menu, allmenu, menu2, help, ping, estado, owner, grupos, donar, runtime, botinfo, script, speed, reportar];
