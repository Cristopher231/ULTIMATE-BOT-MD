'use strict';

const pranks = require('../../database/pranks');
const { addSpecialTag, removeSpecialTag, getSpecialTag, listSpecialTags } = require('../../database/moderation');
const economy = require('../../database/economy');
const ownersDb = require('../../database/owners');
const { targetJids, mentionList, activePrefix, formatCoins } = require('../../lib/commandHelpers');
const { botJids } = require('../../handlers/permissions');
const { matchesAnyJid, jidNumber } = require('../../utils/jid');
const { parseAmount } = require('../../utils/validate');
const { formatDate } = require('../../utils/format');
const { pick } = require('../../utils/time');

function usageError(message) {
  return Object.assign(new Error(message), { code: 'USAGE' });
}

function prankTargets(ctx, label = 'usuario') {
  const jids = targetJids(ctx);
  if (!jids.length) throw usageError(`Menciona, responde o escribe el número del ${label}.`);
  if (matchesAnyJid(botJids(ctx.sock), jids)) throw usageError('No puedo aplicar una broma al propio bot.');
  if (ownersDb.isOwnerJids(jids)) throw usageError('No puedo aplicar una broma a un propietario del bot.');
  if (matchesAnyJid(ctx.senderJids, jids)) throw usageError('No puedes aplicar esta broma contra ti mismo.');
  return jids;
}

function durationMinutes(ctx, fallback = 10, max = 60) {
  const tokens = (ctx.argsText || '')
    .split(/\s+/)
    .map((token) => token.replace(/\D/g, ''))
    .filter((token) => /^\d{1,3}$/.test(token))
    .map(Number)
    .filter((value) => value >= 1 && value <= max);
  return tokens[0] || fallback;
}

function messageAfterTarget(ctx) {
  const tokens = (ctx.argsText || '').split(/\s+/).filter(Boolean);
  const filtered = tokens.filter((token) => !token.startsWith('@') && !/^\d{8,15}$/.test(token));
  return filtered.join(' ').trim();
}

async function sendPrank(ctx, text, jids) {
  if (ctx.groupJid) {
    await ctx.sock.sendMessage(ctx.groupJid, {
      text,
      ...(jids.length ? { mentions: jids } : {})
    });
    if (!ctx.originIsGroup) await ctx.reply('🎭 Broma enviada al grupo.');
  } else {
    await ctx.reply(text, jids.length ? { mentions: jids } : {});
  }
}

async function createRecord(ctx, type, jids, durationMinutesValue, data = {}) {
  pranks.deactivatePrank({ type, targetJids: jids, groupJid: ctx.groupJid });
  return pranks.createPrank({
    type,
    targetJids: jids,
    groupJid: ctx.groupJid,
    durationMs: durationMinutesValue * 60 * 1000,
    data,
    createdBy: ctx.senderJid
  });
}

const def = {
  name: 'def',
  aliases: ['marcar', 'vetar'],
  category: 'pranks',
  description: 'Registra a un usuario en la lista especial: solo recibirá un mensaje al usar comandos.',
  usage: '#def @usuario',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const existing = getSpecialTag(jids);
    if (existing) {
      await ctx.reply(`ℹ️ ${mentionList(jids)} ya está en la lista especial.`, { mentions: jids });
      return;
    }
    addSpecialTag({ userJids: jids, reason: 'Lista especial del propietario', addedBy: ctx.senderJid });
    await ctx.reply(
      `🏴 *LISTA ESPECIAL*\n\n▸ Usuario: ${mentionList(jids)}\n▸ Cada comando recibirá únicamente: “No puedes usar el bot y tú sabes porqué.”`,
      { mentions: jids }
    );
  }
};

const undef = {
  name: 'undef',
  aliases: ['desmarcar', 'quitarprank'],
  category: 'pranks',
  description: 'Quita a un usuario de la lista especial.',
  usage: '#undef @usuario',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const removed = removeSpecialTag(jids);
    await ctx.reply(removed ? `✅ ${mentionList(jids)} salió de la lista especial.` : 'ℹ️ Ese usuario no estaba en la lista especial.', {
      mentions: jids
    });
  }
};

const deflist = {
  name: 'deflist',
  aliases: ['listadef', 'especiales'],
  category: 'pranks',
  description: 'Muestra los usuarios de la lista especial.',
  usage: '#deflist',
  ownerOnly: true,
  cooldown: 2500,
  async execute(ctx) {
    const list = listSpecialTags();
    if (!list.length) {
      await ctx.reply('✅ La lista especial está vacía.');
      return;
    }
    const lines = list.slice(0, 50).map((entry, index) => {
      return `${index + 1}. @${jidNumber(entry.jid)} · ${entry.reason || 'Sin motivo'} · ${formatDate(entry.created_at)}`;
    });
    await ctx.reply(`🏴 *LISTA ESPECIAL (${list.length})*\n\n${lines.join('\n')}`, {
      mentions: list.flatMap((entry) => entry.jids)
    });
  }
};

const eco = {
  name: 'eco',
  aliases: ['repetir', 'lorito'],
  category: 'pranks',
  description: 'Repite los mensajes de un usuario durante un tiempo limitado.',
  usage: '#eco @usuario [minutos]',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const minutes = durationMinutes(ctx, 10, 60);
    await createRecord(ctx, 'eco', jids, minutes, { maxMessages: 25, sent: 0, windowStart: 0, windowCount: 0 });
    await ctx.reply(
      `🦜 *ECO ACTIVADO*\n\n▸ Usuario: ${mentionList(jids)}\n▸ Duración: ${minutes} minuto(s)\n▸ Límite: 25 repeticiones y 6 por minuto.`,
      { mentions: jids }
    );
  }
};

const ecooff = {
  name: 'ecooff',
  aliases: ['ecoofff', 'parareco'],
  category: 'pranks',
  description: 'Detiene el eco de un usuario.',
  usage: '#ecooff @usuario',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const count = pranks.deactivatePrank({ type: 'eco', targetJids: jids, groupJid: ctx.groupJid });
    await ctx.reply(count ? `🛑 Eco detenido para ${mentionList(jids)}.` : 'ℹ️ Ese usuario no tiene un eco activo.', {
      mentions: jids
    });
  }
};

const fantasma = {
  name: 'fantasma',
  aliases: ['invisible'],
  category: 'pranks',
  description: 'Hace que el bot ignore los comandos de un usuario simulando una espera.',
  usage: '#fantasma @usuario [minutos]',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const minutes = durationMinutes(ctx, 10, 60);
    await createRecord(ctx, 'fantasma', jids, minutes);
    await ctx.reply(
      `👻 *FANTASMA ACTIVADO*\n\n▸ Usuario: ${mentionList(jids)}\n▸ Duración: ${minutes} minuto(s)\n▸ Sus comandos serán ignorados tras una breve espera.`,
      { mentions: jids }
    );
  }
};

const fantasmaoff = {
  name: 'fantasmaoff',
  aliases: ['fantasmaofff', 'pararfantasma'],
  category: 'pranks',
  description: 'Desactiva el efecto fantasma.',
  usage: '#fantasmaoff @usuario',
  ownerOnly: true,
  cooldown: 2000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const count = pranks.deactivatePrank({ type: 'fantasma', targetJids: jids, groupJid: ctx.groupJid });
    await ctx.reply(count ? `👻 El efecto fantasma se detuvo para ${mentionList(jids)}.` : 'ℹ️ Ese usuario no tenía el efecto fantasma.', {
      mentions: jids
    });
  }
};

const falsaadmin = {
  name: 'falsaadmin',
  aliases: ['fakeadmin', 'falsoadmin'],
  category: 'pranks',
  description: 'Envía una broma de nombramiento como administrador sin conceder permisos.',
  usage: '#falsaadmin @usuario',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const minutes = durationMinutes(ctx, 5, 30);
    await createRecord(ctx, 'falsaadmin', jids, minutes);
    await sendPrank(
      ctx,
      `🎖️ *COMUNICADO OFICIAL (BROMA)*\n\n@${jidNumber(jids[0])} fue nombrado *Administrador Principal del Bot* por unanimidad.\n\n⚠️ Aclaración: es una broma. No se concedieron permisos reales ni acceso de administrador.`,
      jids
    );
  }
};

const ACCUSATIONS = [
  'robó el último pedazo de pizza del servidor.',
  'le enseñó a los emojis a conspirar contra el grupo.',
  'cambió el nombre del grupo a “Modo Caos” a las 3 de la mañana.',
  'escondió todos los cargadores en otra dimensión.',
  'le dijo “visto” a un mensaje importante solo para generar drama.',
  'intentó vender el bot a cambio de tres stickers.',
  'fue visto hablando con el WiFi del vecino.',
  'puso el modo avión para evitar una discusión y olvidó desactivarlo.',
  'cambió la contraseña del router y luego dijo que no fue él.',
  'le mandó un audio de 8 minutos a alguien que solo pidió un “sí”.'
];

const culpable = {
  name: 'culpable',
  aliases: ['acusar', 'culpablex'],
  category: 'pranks',
  description: 'Genera acusaciones absurdas y ficticias sobre un usuario.',
  usage: '#culpable @usuario',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const minutes = durationMinutes(ctx, 5, 30);
    await createRecord(ctx, 'culpable', jids, minutes);
    const accusations = [pick(ACCUSATIONS), pick(ACCUSATIONS), pick(ACCUSATIONS)];
    await sendPrank(
      ctx,
      [
        '🚨 *JUICIO POPULAR (FICCIÓN)*',
        '',
        `Acusado: @${jidNumber(jids[0])}`,
        '',
        ...accusations.map((item) => `▸ ${item}`),
        '',
        '⚠️ Todo es una broma ficticia. No se ha demostrado nada.'
      ].join('\n'),
      jids
    );
  }
};

const multa = {
  name: 'multa',
  aliases: ['sancion', 'castigar'],
  category: 'pranks',
  description: 'Aplica una sanción simbólica de monedas virtuales.',
  usage: '#multa @usuario [cantidad] [razón]',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const tokens = (ctx.argsText || '')
      .split(/\s+/)
      .filter((token) => !token.startsWith('@') && !/^\d{8,15}$/.test(token));
    const amountToken = tokens.find((token) => /^\d+(?:[.,]\d+)?[km]?$/i.test(token));
    const requested = amountToken ? parseAmount(amountToken, { min: 1, max: 100000 }) : null;
    const account = economy.getAccount(jids);
    const amount = Math.min(requested || 150, account.coins);
    if (amount <= 0) {
      await ctx.reply(`💸 ${mentionList(jids)} no tiene monedas para pagar la multa simbólica.`, { mentions: jids });
      return;
    }
    const result = economy.debitCoins(jids, amount, 'prank-fine', { by: ctx.senderJid });
    if (!result.ok) throw new Error('No se pudo aplicar la multa.');
    const reason = messageAfterTarget(ctx).replace(amountToken || '', '').trim() || 'Decisión del propietario';
    await createRecord(ctx, 'multa', jids, 5, { amount, reason });
    await sendPrank(
      ctx,
      `💸 *MULTA SIMBÓLICA*\n\n▸ Usuario: @${jidNumber(jids[0])}\n▸ Sanción: ${formatCoins(amount)}\n▸ Motivo: ${reason.slice(0, 200)}\n\n▸ Nueva cartera: ${formatCoins(result.account.coins)}`,
      jids
    );
  }
};

const BAD_TRANSLATIONS = [
  ['hola', 'olá'],
  ['amigo', 'amigovio'],
  ['gracias', 'grasias'],
  ['mañana', 'mañanita'],
  ['comida', 'comidilla'],
  ['rápido', 'rapidísimo'],
  ['problema', 'problemón'],
  ['trabajo', 'trabajito'],
  ['dinero', 'dinerito'],
  ['amor', 'amorsito']
];

function badTranslate(text) {
  let result = String(text || '');
  for (const [from, to] of BAD_TRANSLATIONS) {
    result = result.replace(new RegExp(from, 'gi'), to);
  }
  const words = result.split(/\s+/);
  if (words.length > 3) {
    const first = words.shift();
    words.push(`${first}ísimo`);
  }
  return `「 ${words.join(' ')} 」`;
}

const traductor_malo = {
  name: 'traductor_malo',
  aliases: ['traductormalo', 'traduccionmal'],
  category: 'pranks',
  description: 'Genera una traducción inventada y humorística, claramente ficticia.',
  usage: '#traductor_malo @usuario [texto]',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const text = messageAfterTarget(ctx) || 'Hola amigo, gracias por la comida';
    const minutes = durationMinutes(ctx, 5, 30);
    await createRecord(ctx, 'traductor_malo', jids, minutes, { text });
    await sendPrank(
      ctx,
      [
        '🌐 *TRADUCCIÓN INVENTADA (BROMA)*',
        '',
        `▸ Texto original: ${text.slice(0, 300)}`,
        `▸ “Traducción”: ${badTranslate(text)}`,
        '',
        '⚠️ Esto no es una traducción real. No uses este texto para nada serio.'
      ].join('\n'),
      jids
    );
  }
};

const ALERTS = [
  'Se detectó un exceso de estilo en el grupo. Nivel de carisma: 99 %.',
  'El universo reportó que alguien está a punto de enviar un audio innecesario.',
  'Las plantas del grupo han declarado que necesitan más memes.',
  'Un experto imaginario confirmó que la pizza sin piña está en peligro.',
  'La gravedad del chat aumentó 3 puntos por un mensaje demasiado profundo.',
  'Se activó el protocolo de emergencia porque alguien dijo “hola” sin contexto.'
];

const alerta_dramatica = {
  name: 'alerta_dramatica',
  aliases: ['alertainversa', 'alertadrama'],
  category: 'pranks',
  description: 'Genera una alerta cómica y completamente ficticia.',
  usage: '#alerta_dramatica @usuario',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const minutes = durationMinutes(ctx, 5, 30);
    await createRecord(ctx, 'alerta_dramatica', jids, minutes);
    await sendPrank(
      ctx,
      [
        '🚨🚨 *ALERTA DRAMÁTICA* 🚨🚨',
        '',
        `@${jidNumber(jids[0])} ${pick(ALERTS)}`,
        '',
        '⚠️ Alerta ficticia generada como broma. No hay ninguna emergencia real.'
      ].join('\n'),
      jids
    );
  }
};

const resetpranks = {
  name: 'resetpranks',
  aliases: ['limpiarpranks', 'resetbromas'],
  category: 'pranks',
  description: 'Elimina todos los efectos y bromas persistentes de un usuario.',
  usage: '#resetpranks @usuario',
  ownerOnly: true,
  cooldown: 3000,
  async execute(ctx) {
    const jids = prankTargets(ctx);
    const count = pranks.deactivateAllForTarget(jids, ctx.groupJid || null);
    const special = removeSpecialTag(jids);
    await ctx.reply(
      `🧹 *BROMAS ELIMINADAS*\n\n▸ Usuario: ${mentionList(jids)}\n▸ Efectos detenidos: ${count}\n▸ Lista especial: ${special ? 'retirada' : 'sin cambios'}`,
      { mentions: jids }
    );
  }
};

const PRANK_LABELS = {
  eco: '🦜 Eco',
  fantasma: '👻 Fantasma',
  falsaadmin: '🎖️ Falsa admin',
  culpable: '🚨 Culpable ficticio',
  multa: '💸 Multa simbólica',
  traductor_malo: '🌐 Traductor malo',
  alerta_dramatica: '📣 Alerta dramática'
};

const pranklist = {
  name: 'pranklist',
  aliases: ['bromas', 'listapranks'],
  category: 'pranks',
  description: 'Consulta las bromas activas y su caducidad.',
  usage: '#pranklist',
  ownerOnly: true,
  cooldown: 2500,
  async execute(ctx) {
    const list = pranks.listActive(ctx.groupJid || null);
    if (!list.length) {
      await ctx.reply(`✅ No hay bromas activas. Usa *${activePrefix(ctx)}cmdmenu* para ver las disponibles.`);
      return;
    }
    const lines = list.slice(0, 40).map((entry) => {
      const label = PRANK_LABELS[entry.type] || entry.type;
      const targets = entry.target_jids.map((jid) => `@${jidNumber(jid)}`).join(', ');
      return `▸ ${label} · ${targets}\n   Caduca: ${formatDate(entry.expires_at)}`;
    });
    if (list.length > lines.length) lines.push(`… y ${list.length - lines.length} más.`);
    await ctx.reply(`🎭 *BROMAS ACTIVAS (${list.length})*\n\n${lines.join('\n')}`, {
      mentions: list.flatMap((entry) => entry.target_jids)
    });
  }
};

module.exports = [
  def,
  undef,
  deflist,
  eco,
  ecooff,
  fantasma,
  fantasmaoff,
  falsaadmin,
  culpable,
  multa,
  traductor_malo,
  alerta_dramatica,
  resetpranks,
  pranklist
];
