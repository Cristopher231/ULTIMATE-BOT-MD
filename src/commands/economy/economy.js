'use strict';

const economy = require('../../database/economy');
const { registerUser, getUserByJids } = require('../../database/users');
const {
  targetJids,
  targetDisplay,
  mentionList,
  requireRegistered,
  accountText,
  formatCoins,
  parsePositiveInt,
  activePrefix,
  isSelfTarget
} = require('../../lib/commandHelpers');
const { formatCooldown, formatNumber } = require('../../utils/format');
const { parseAmount } = require('../../utils/validate');
const { jidNumber } = require('../../utils/jid');

function usageError(message) {
  return Object.assign(new Error(message), { code: 'USAGE' });
}

function cooldown(remaining) {
  return `⏳ Debes esperar *${formatCooldown(Date.now() + Math.max(0, remaining))}* para volver a usar esto.`;
}

function progress(account) {
  const currentLevelXp = economy.xpForLevel(account.level);
  const nextLevelXp = economy.xpForLevel(account.level + 1);
  const span = Math.max(1, nextLevelXp - currentLevelXp);
  const done = Math.max(0, Math.min(span, account.xp - currentLevelXp));
  const percent = Math.round((done / span) * 100);
  return `${account.level} · ${percent}% (${formatNumber(account.xp)} XP)`;
}

async function targetAmount(ctx, { min = 1, requireTarget = true } = {}) {
  const jids = requireTarget ? targetJids(ctx) : [];
  if (requireTarget && !jids.length) throw usageError('Menciona o responde al usuario de destino.');
  const tokens = (ctx.argsText || '').split(/\s+/).filter((token) => !token.startsWith('@') && !/^\d{8,15}$/.test(token));
  const amountToken = tokens.find((token) => /^\d+(?:[.,]\d+)?[km]?$/i.test(token));
  const amount = amountToken ? parseAmount(amountToken, { min, max: 1000000000 }) : null;
  return { jids, amount, amountToken };
}

const reg = {
  name: 'reg',
  aliases: ['registrar', 'registro', 'register'],
  category: 'economy',
  description: 'Crea tu cuenta de economía y recibe un bono inicial.',
  usage: '#reg',
  cooldown: 5000,
  async execute(ctx) {
    const existing = getUserByJids(ctx.senderJids);
    if (existing && existing.registered) {
      await ctx.reply(`ℹ️ Ya estás registrado. Usa *${activePrefix(ctx)}perfil* para ver tu cuenta.`);
      return;
    }
    registerUser(ctx.senderJids, ctx.pushName);
    economy.ensureAccount(ctx.senderJids);
    economy.addCoins(ctx.senderJids, 500, 'register-bonus');
    economy.addXp(ctx.senderJids, 20);
    const account = economy.getAccount(ctx.senderJids);
    await ctx.reply(
      [
        '✅ *CUENTA CREADA*',
        '',
        `▸ Usuario: ${ctx.pushName}`,
        `▸ Bono inicial: ${formatCoins(500)}`,
        '',
        accountText(account),
        '',
        `▸ Empieza con *${activePrefix(ctx)}daily* y *${activePrefix(ctx)}work*.`
      ].join('\n')
    );
  }
};

const perfil = {
  name: 'perfil',
  aliases: ['profile', 'cuenta'],
  category: 'economy',
  description: 'Muestra tu perfil económico o el de otro usuario.',
  usage: '#perfil [@usuario]',
  cooldown: 2000,
  async execute(ctx) {
    const jids = targetJids(ctx);
    const target = jids.length ? jids : ctx.senderJids;
    const account = economy.getAccount(target);
    const user = getUserByJids(target);
    const inventory = economy.listInventory(target);
    const display = targetDisplay(ctx, target);
    await ctx.reply(
      [
        `👤 *PERFIL · ${user && user.push_name ? user.push_name : ctx.pushName}*`,
        '',
        `▸ Usuario: ${display}`,
        `▸ Registrado: ${user && user.registered ? '✅' : '❌'}`,
        `▸ Nivel: ${progress(account)}`,
        `▸ Cartera: ${formatCoins(account.coins)}`,
        `▸ Banco: 🏦 ${formatNumber(account.bank)}`,
        `▸ Patrimonio: ${formatCoins(account.coins + account.bank)}`,
        '',
        inventory.length
          ? `🎒 Inventario: ${inventory
              .slice(0, 12)
              .map((row) => `${row.item ? row.item.name : row.item_id} x${row.quantity}`)
              .join(' · ')}`
          : '🎒 Inventario vacío'
      ].join('\n'),
      { mentions: jids }
    );
  }
};

const claim = {
  name: 'claim',
  aliases: ['reclamar', 'bono'],
  category: 'economy',
  description: 'Reclama una recompensa cada hora.',
  usage: '#claim',
  cooldown: 2000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const result = economy.rewardWithCooldown(ctx.senderJids, {
      field: 'last_claim',
      durationMs: 60 * 60 * 1000,
      min: 120,
      max: 320,
      type: 'claim'
    });
    if (!result.ok) {
      await ctx.reply(cooldown(result.remaining));
      return;
    }
    const xp = economy.addXp(ctx.senderJids, 6);
    await ctx.reply(
      `🎁 *RECOMPENSA RECLAMADA*\n\n▸ Ganaste ${formatCoins(result.amount)}\n▸ +6 XP${xp.levelUp ? `\n▸ ⭐ Subiste al nivel ${xp.account.level}` : ''}\n\n${accountText(xp.account)}`
    );
  }
};

const daily = {
  name: 'daily',
  aliases: ['diario', 'diaria'],
  category: 'economy',
  description: 'Reclama tu recompensa diaria.',
  usage: '#daily',
  cooldown: 2000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const result = economy.rewardWithCooldown(ctx.senderJids, {
      field: 'last_daily',
      durationMs: 24 * 60 * 60 * 1000,
      min: 600,
      max: 1100,
      type: 'daily'
    });
    if (!result.ok) {
      await ctx.reply(cooldown(result.remaining));
      return;
    }
    const xp = economy.addXp(ctx.senderJids, 25);
    await ctx.reply(
      `📅 *RECOMPENSA DIARIA*\n\n▸ Ganaste ${formatCoins(result.amount)}\n▸ +25 XP${xp.levelUp ? `\n▸ ⭐ Subiste al nivel ${xp.account.level}` : ''}\n\n${accountText(xp.account)}`
    );
  }
};

const work = {
  name: 'work',
  aliases: ['trabajar', 'trabajo'],
  category: 'economy',
  description: 'Trabaja para ganar monedas cada hora.',
  usage: '#work',
  cooldown: 2000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const result = economy.rewardWithCooldown(ctx.senderJids, {
      field: 'last_work',
      durationMs: 60 * 60 * 1000,
      min: 180,
      max: 480,
      type: 'work'
    });
    if (!result.ok) {
      await ctx.reply(cooldown(result.remaining));
      return;
    }
    const jobs = ['repartidor de paquetes', 'programador nocturno', 'vendedor de empanadas', 'moderador de chat', 'mecánico'];
    const job = jobs[Math.floor(Math.random() * jobs.length)];
    const xp = economy.addXp(ctx.senderJids, 10);
    await ctx.reply(
      `💼 *TRABAJO COMPLETADO*\n\n▸ Trabajaste como ${job}.\n▸ Ganaste ${formatCoins(result.amount)}\n▸ +10 XP${xp.levelUp ? `\n▸ ⭐ Subiste al nivel ${xp.account.level}` : ''}\n\n${accountText(xp.account)}`
    );
  }
};

const minar = {
  name: 'minar',
  aliases: ['mineria', 'mine'],
  category: 'economy',
  description: 'Mina minerales virtuales cada 45 minutos.',
  usage: '#minar',
  cooldown: 2000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const result = economy.rewardWithCooldown(ctx.senderJids, {
      field: 'last_mine',
      durationMs: 45 * 60 * 1000,
      min: 120,
      max: 700,
      type: 'mine'
    });
    if (!result.ok) {
      await ctx.reply(cooldown(result.remaining));
      return;
    }
    const finds = ['una veta de carbón', 'un cristal de cuarzo', 'una pepita de oro', 'una piedra extraña', 'un lingote de cobre'];
    const find = finds[Math.floor(Math.random() * finds.length)];
    const xp = economy.addXp(ctx.senderJids, 8);
    await ctx.reply(
      `⛏️ *MINERÍA*\n\n▸ Encontraste ${find}.\n▸ Vendiste el material por ${formatCoins(result.amount)}\n▸ +8 XP${xp.levelUp ? `\n▸ ⭐ Subiste al nivel ${xp.account.level}` : ''}\n\n${accountText(xp.account)}`
    );
  }
};

const levelup = {
  name: 'levelup',
  aliases: ['subirnivel', 'reclamarnivel'],
  category: 'economy',
  description: 'Reclama la recompensa de tu nivel actual.',
  usage: '#levelup',
  cooldown: 3000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const result = economy.claimLevel(ctx.senderJids);
    if (!result.ok) {
      await ctx.reply(
        `⭐ Ya reclamaste la recompensa de tu nivel *${result.level}*. Sigue ganando XP para subir.\n▸ XP actual: ${formatNumber(result.account.xp)}`
      );
      return;
    }
    await ctx.reply(
      `⭐ *NIVEL ${result.level} RECLAMADO*\n\n▸ Recompensa: ${formatCoins(result.reward)}\n\n${accountText(result.account)}`
    );
  }
};

function ranking(name, aliases, description) {
  return {
    name,
    aliases,
    category: 'economy',
    description,
    usage: `#${name}`,
    cooldown: 4000,
    async execute(ctx) {
      const rows = economy.getTop(10);
      if (!rows.length) {
        await ctx.reply('📭 Todavía no hay cuentas en el ranking.');
        return;
      }
      const medals = ['🥇', '🥈', '🥉'];
      const lines = rows.map((row, index) => {
        const nameValue = row.push_name ? row.push_name : `@${jidNumber(row.jid)}`;
        return `${medals[index] || `${index + 1}.`} ${nameValue} · ${formatCoins(row.coins + row.bank)} · Nivel ${row.level}`;
      });
      await ctx.reply(`🏆 *RANKING · ${rows.length} MEJORES*\n\n${lines.join('\n')}`, {
        mentions: rows.map((row) => row.jid)
      });
    }
  };
}

const top = ranking('top', ['ranking'], 'Muestra el ranking de los usuarios más ricos.');
const lb = ranking('lb', ['leaderboard'], 'Alias del ranking de economía.');

const balance = {
  name: 'balance',
  aliases: ['bal', 'saldo', 'coins'],
  category: 'economy',
  description: 'Muestra tu saldo y el de tu banco.',
  usage: '#balance',
  cooldown: 2000,
  async execute(ctx) {
    const account = economy.getAccount(ctx.senderJids);
    await ctx.reply(`💰 *BALANCE*\n\n${accountText(account)}`);
  }
};

const transfer = {
  name: 'transfer',
  aliases: ['transferir', 'pagar'],
  category: 'economy',
  description: 'Transfiere monedas a otro usuario (comisión del 2 %).',
  usage: '#transfer @usuario 500',
  cooldown: 4000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const { jids, amount } = await targetAmount(ctx);
    if (!jids.length) throw usageError('Menciona o responde al usuario que recibirá las monedas.');
    if (isSelfTarget(ctx, jids)) throw usageError('No puedes transferirte monedas a ti mismo.');
    const target = getUserByJids(jids);
    if (!target || !target.registered) throw usageError('El destinatario no está registrado.');
    if (!amount) throw usageError(`Indica una cantidad válida. Ejemplo: ${activePrefix(ctx)}transfer @usuario 500`);
    const result = economy.transferCoins(ctx.senderJids, jids, amount);
    if (!result.ok) {
      if (result.reason === 'insufficient') throw usageError('No tienes suficientes monedas en la cartera.');
      if (result.reason === 'same') throw usageError('No puedes transferirte monedas a ti mismo.');
      throw usageError('No se pudo completar la transferencia.');
    }
    await ctx.reply(
      [
        '💸 *TRANSFERENCIA COMPLETADA*',
        '',
        `▸ Destinatario: ${mentionList(jids)}`,
        `▸ Enviado: ${formatCoins(result.amount)}`,
        `▸ Comisión: ${formatCoins(result.fee)}`,
        `▸ Recibido: ${formatCoins(result.net)}`,
        '',
        accountText(result.from)
      ].join('\n'),
      { mentions: jids }
    );
  }
};

const deposit = {
  name: 'deposit',
  aliases: ['depositar', 'banco'],
  category: 'economy',
  description: 'Guarda monedas en el banco.',
  usage: '#deposit <cantidad|all>',
  cooldown: 2500,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const account = economy.getAccount(ctx.senderJids);
    const raw = (ctx.args[0] || '').toLowerCase();
    const amount = raw === 'all' || raw === 'todo' ? account.coins : parseAmount(raw);
    if (!amount) throw usageError(`Indica cuánto depositar o usa *${activePrefix(ctx)}deposit all*.`);
    const result = economy.depositCoins(ctx.senderJids, amount);
    if (!result.ok) throw usageError('No tienes suficientes monedas en la cartera.');
    await ctx.reply(`🏦 *DEPÓSITO*\n\n▸ Depositado: ${formatCoins(amount)}\n\n${accountText(result.account)}`);
  }
};

const withdraw = {
  name: 'withdraw',
  aliases: ['retirar', 'retiro'],
  category: 'economy',
  description: 'Retira monedas del banco.',
  usage: '#withdraw <cantidad|all>',
  cooldown: 2500,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const account = economy.getAccount(ctx.senderJids);
    const raw = (ctx.args[0] || '').toLowerCase();
    const amount = raw === 'all' || raw === 'todo' ? account.bank : parseAmount(raw);
    if (!amount) throw usageError(`Indica cuánto retirar o usa *${activePrefix(ctx)}withdraw all*.`);
    const result = economy.withdrawCoins(ctx.senderJids, amount);
    if (!result.ok) throw usageError('No tienes suficiente dinero en el banco.');
    await ctx.reply(`🏦 *RETIRO*\n\n▸ Retirado: ${formatCoins(amount)}\n\n${accountText(result.account)}`);
  }
};

const shop = {
  name: 'shop',
  aliases: ['tienda', 'store'],
  category: 'economy',
  description: 'Muestra los objetos disponibles en la tienda.',
  usage: '#shop',
  cooldown: 3000,
  async execute(ctx) {
    const lines = economy.SHOP_ITEMS.map(
      (item) => `▸ *${item.name}* (\`${item.id}\`)\n   ${formatCoins(item.price)} · ${item.description}`
    );
    await ctx.reply(
      [
        '🛒 *TIENDA DE ULTIMATE-MD*',
        '',
        ...lines,
        '',
        `▸ Compra: *${activePrefix(ctx)}buy <id> [cantidad]*`,
        `▸ Vende: *${activePrefix(ctx)}sell <id> [cantidad]*`
      ].join('\n')
    );
  }
};

const buy = {
  name: 'buy',
  aliases: ['comprar'],
  category: 'economy',
  description: 'Compra un objeto de la tienda.',
  usage: '#buy <id> [cantidad]',
  cooldown: 3000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const itemId = (ctx.args[0] || '').toLowerCase();
    if (!itemId) throw usageError(`Usa ${activePrefix(ctx)}shop para ver los objetos.`);
    const quantity = parsePositiveInt(ctx.args[1], 1);
    const result = economy.buyItem(ctx.senderJids, itemId, quantity);
    if (!result.ok) {
      if (result.reason === 'item') throw usageError('Ese objeto no existe. Revisa la tienda.');
      if (result.reason === 'insufficient') throw usageError('No tienes monedas suficientes.');
      throw usageError('No se pudo comprar el objeto.');
    }
    await ctx.reply(
      `🛒 *COMPRA REALIZADA*\n\n▸ Objeto: ${result.item.name} x${result.quantity}\n▸ Costo: ${formatCoins(result.cost)}\n\n${accountText(result.account)}`
    );
  }
};

const sell = {
  name: 'sell',
  aliases: ['vender'],
  category: 'economy',
  description: 'Vende un objeto de tu inventario.',
  usage: '#sell <id> [cantidad]',
  cooldown: 3000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const itemId = (ctx.args[0] || '').toLowerCase();
    if (!itemId) throw usageError(`Usa ${activePrefix(ctx)}perfil para ver tu inventario.`);
    const quantity = parsePositiveInt(ctx.args[1], 1);
    const result = economy.sellItem(ctx.senderJids, itemId, quantity);
    if (!result.ok) {
      if (result.reason === 'item') throw usageError('Ese objeto no existe.');
      if (result.reason === 'notOwned') throw usageError('No tienes esa cantidad de ese objeto.');
      throw usageError('No se pudo vender el objeto.');
    }
    await ctx.reply(
      `💵 *VENTA REALIZADA*\n\n▸ Objeto: ${result.item.name} x${result.quantity}\n▸ Ganaste: ${formatCoins(result.price)}\n\n${accountText(result.account)}`
    );
  }
};

const rob = {
  name: 'rob',
  aliases: ['robar', 'atraco'],
  category: 'economy',
  description: 'Intenta robar monedas a otro usuario (riesgo y espera de 1 h).',
  usage: '#rob @usuario',
  cooldown: 4000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const jids = targetJids(ctx);
    if (!jids.length) throw usageError('Menciona o responde al usuario al que quieres robar.');
    if (isSelfTarget(ctx, jids)) throw usageError('No puedes robarte a ti mismo.');
    const target = getUserByJids(jids);
    if (!target || !target.registered) throw usageError('Ese usuario no está registrado.');
    const result = economy.robCoins(ctx.senderJids, jids, 0.12, 60 * 60 * 1000);
    if (!result.ok) {
      if (result.reason === 'cooldown') throw usageError(cooldown(result.remaining));
      if (result.reason === 'targetPoor') throw usageError('Ese usuario no tiene suficientes monedas para robarle.');
      if (result.reason === 'same') throw usageError('No puedes robarte a ti mismo.');
      throw usageError('El robo no pudo realizarse.');
    }
    await ctx.reply(
      result.success
        ? `🕵️ *ROBO EXITOSO*\n\n▸ Le robaste ${formatCoins(result.stolen)} a ${mentionList(jids)}.\n\n${accountText(result.account)}`
        : `🚔 *ROBO FALLIDO*\n\n▸ Te descubrieron y perdiste ${formatCoins(result.penalty)}.\n\n${accountText(result.account)}`,
      { mentions: jids }
    );
  }
};

function adventureCommand(name, aliases, description, settings) {
  return {
    name,
    aliases,
    category: 'economy',
    description,
    usage: `#${name}`,
    cooldown: 3000,
    async execute(ctx) {
      if (!(await requireRegistered(ctx))) return;
      const result = economy.adventure(ctx.senderJids, settings);
      if (!result.ok) {
        if (result.reason === 'cooldown') {
          await ctx.reply(cooldown(result.remaining));
          return;
        }
        throw new Error('La aventura no pudo realizarse.');
      }
      const xp = economy.addXp(ctx.senderJids, settings.xp || 5);
      const sign = result.delta >= 0 ? '+' : '';
      await ctx.reply(
        [
          result.success ? `✅ *${settings.title}*` : `❌ *${settings.failTitle}*`,
          '',
          result.success ? settings.successText : settings.failText,
          `▸ Resultado: ${sign}${formatNumber(result.delta)} monedas`,
          `▸ +${settings.xp || 5} XP${xp.levelUp ? ` · ⭐ nivel ${xp.account.level}` : ''}`,
          '',
          accountText(xp.account)
        ].join('\n')
      );
    }
  };
}

const crime = adventureCommand(
  'crime',
  ['crimen', 'delito'],
  'Comete un delito virtual arriesgado (solo ficción).',
  {
    field: 'last_crime',
    durationMs: 2 * 60 * 60 * 1000,
    successChance: 0.55,
    winMin: 300,
    winMax: 950,
    lossMin: 100,
    lossMax: 400,
    type: 'crime',
    xp: 12,
    title: 'DELITO EXITOSO',
    failTitle: 'DELITO FALLIDO',
    successText: 'Lograste escapar con el botín.',
    failText: 'La policía virtual te atrapó y pagaste una fianza.'
  }
);

const slut = adventureCommand(
  'slut',
  ['trabajonocturno'],
  'Trabajo nocturno arriesgado de ficción, sin contenido explícito.',
  {
    field: 'last_slut',
    durationMs: 90 * 60 * 1000,
    successChance: 0.6,
    winMin: 250,
    winMax: 750,
    lossMin: 50,
    lossMax: 250,
    type: 'nightwork',
    xp: 8,
    title: 'TURNO EXITOSO',
    failTitle: 'TURNO DESASTROSO',
    successText: 'Conseguiste buenas propinas virtuales.',
    failText: 'La noche salió mal y tuviste que pagar los gastos.'
  }
);

module.exports = [
  reg,
  perfil,
  claim,
  daily,
  work,
  minar,
  levelup,
  top,
  lb,
  balance,
  transfer,
  deposit,
  withdraw,
  shop,
  buy,
  sell,
  rob,
  crime,
  slut
];
