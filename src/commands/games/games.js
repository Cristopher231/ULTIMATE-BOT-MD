'use strict';

const games = require('../../services/games');
const economy = require('../../database/economy');
const { requireRegistered, accountText } = require('../../lib/commandHelpers');
const { normalizeAnswer } = require('../../utils/text');
const { parseAmount } = require('../../utils/validate');
const { formatCooldown, formatNumber } = require('../../utils/format');
const { randomInt } = require('../../utils/time');

function usageError(message) {
  return Object.assign(new Error(message), { code: 'USAGE' });
}

function sessionKey(ctx, name) {
  return `game:${name}:${economy.canonicalJid(ctx.senderJids)}`;
}

function cooldownText(remaining) {
  return `⏳ Espera *${formatCooldown(Date.now() + Math.max(0, remaining))}* antes de volver a jugar.`;
}

async function reward(ctx, amount, xp, text) {
  if (amount > 0) economy.addCoins(ctx.senderJids, amount, 'game-reward');
  const result = economy.addXp(ctx.senderJids, xp);
  await ctx.reply(
    [text, '', amount > 0 ? `▸ Ganaste: 🪙 ${formatNumber(amount)}` : '▸ Sin premio esta vez.', `▸ +${xp} XP${result.levelUp ? ` · ⭐ nivel ${result.account.level}` : ''}`].join('\n')
  );
}

async function requireBet(ctx, min = 10, max = 100000) {
  const account = economy.getAccount(ctx.senderJids);
  const raw = (ctx.args[0] || '').toLowerCase();
  const all = raw === 'all' || raw === 'todo';
  const amount = all ? account.coins : parseAmount(raw, { min, max });
  if (!amount || amount < min) throw usageError(`Indica una apuesta mínima de ${min} monedas. Ejemplo: ${ctx.usedPrefix}casino 100`);
  return amount;
}

const ttt = {
  name: 'ttt',
  aliases: ['tresenraya', 'gato'],
  category: 'games',
  description: 'Juega tres en raya contra el bot.',
  usage: '#ttt [1-9]',
  cooldown: 1500,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const key = sessionKey(ctx, 'ttt');
    let session = games.getSession(key);
    if (!session) {
      session = games.saveSession(key, games.createTtt(ctx.senderJid), 20 * 60 * 1000);
      await ctx.reply(
        `🎮 *TRES EN RAYA*\n\n${games.renderTtt(session.data.board)}\n\n▸ Escribe *${ctx.usedPrefix}ttt 5* para marcar la casilla 5. Tú eres ❌ y el bot ⭕.`
      );
      return;
    }

    const move = Number(ctx.args[0]);
    if (!Number.isInteger(move) || move < 1 || move > 9) {
      await ctx.reply(
        `🎮 *TRES EN RAYA*\n\n${games.renderTtt(session.data.board)}\n\n▸ Elige una casilla libre del 1 al 9 con *${ctx.usedPrefix}ttt 5*.`
      );
      return;
    }
    const index = move - 1;
    if (session.data.board[index]) {
      await ctx.reply('❌ Esa casilla ya está ocupada. Elige otra.');
      return;
    }
    session.data.board[index] = 'X';
    let winner = games.checkTttWinner(session.data.board);
    if (!winner) {
      const botMove = games.tttBotMove(session.data.board);
      if (botMove !== null) session.data.board[botMove] = 'O';
      winner = games.checkTttWinner(session.data.board);
    }

    if (!winner) {
      games.saveSession(key, session.data, 20 * 60 * 1000);
      await ctx.reply(`🎮 *TRES EN RAYA*\n\n${games.renderTtt(session.data.board)}\n\n▸ Tu turno: *${ctx.usedPrefix}ttt 1-9*.`);
      return;
    }

    games.deleteSession(key);
    const board = games.renderTtt(session.data.board);
    if (winner === 'X') {
      await reward(ctx, 300, 15, `🏆 *¡GANASTE!*\n\n${board}`);
    } else if (winner === 'tie') {
      await reward(ctx, 75, 5, `🤝 *EMPATE*\n\n${board}`);
    } else {
      await reward(ctx, 0, 3, `😵 *PERDISTE*\n\n${board}\n\n▸ El bot completó su línea.`);
    }
  }
};

function answerGame(name, aliases, description, questionFactory, { minReward, maxReward, xp, intro }) {
  return {
    name,
    aliases,
    category: 'games',
    description,
    usage: `#${name} [respuesta]`,
    cooldown: 1500,
    async execute(ctx) {
      if (!(await requireRegistered(ctx))) return;
      const key = sessionKey(ctx, name);
      const session = games.getSession(key);
      const answerRaw = (ctx.argsText || '').trim();

      if (!session) {
        if (answerRaw) {
          await ctx.reply(`ℹ️ No tienes una pregunta activa. Usa *${ctx.usedPrefix}${name}* para comenzar.`);
          return;
        }
        const challenge = questionFactory();
        games.saveSession(
          key,
          { ...challenge, reward: randomInt(minReward, maxReward), startedAt: Date.now() },
          10 * 60 * 1000
        );
        await ctx.reply(
          `🎯 *${intro}*\n\n${challenge.question}\n\n▸ Responde con *${ctx.usedPrefix}${name} <respuesta>*.\n▸ Tienes 10 minutos.`
        );
        return;
      }

      if (!answerRaw) {
        await ctx.reply(`🎯 Pregunta activa:\n\n${session.data.question}\n\n▸ Responde con *${ctx.usedPrefix}${name} <respuesta>*.`);
        return;
      }

      const expected = normalizeAnswer(session.data.answer);
      const given = normalizeAnswer(answerRaw);
      games.deleteSession(key);

      if (given === expected) {
        const xpResult = economy.addXp(ctx.senderJids, xp);
        economy.addCoins(ctx.senderJids, session.data.reward, `game-${name}-win`);
        await ctx.reply(
          [
            '🏆 *¡RESPUESTA CORRECTA!*',
            '',
            `▸ Respuesta: ${session.data.answer}`,
            `▸ Premio: 🪙 ${formatNumber(session.data.reward)}`,
            `▸ +${xp} XP${xpResult.levelUp ? ` · ⭐ nivel ${xpResult.account.level}` : ''}`,
            '',
            accountText(xpResult.account)
          ].join('\n')
        );
        return;
      }

      await ctx.reply(
        `❌ *RESPUESTA INCORRECTA*\n\n▸ Tu respuesta: ${answerRaw.slice(0, 120)}\n▸ Respuesta correcta: *${session.data.answer}*\n\n▸ Sin premio. Puedes intentarlo de nuevo con *${ctx.usedPrefix}${name}*.`
      );
    }
  };
}

const math = answerGame(
  'math',
  ['matematica', 'calcular'],
  'Resuelve una operación matemática.',
  games.createMathChallenge,
  { minReward: 80, maxReward: 220, xp: 8, intro: 'DESAFÍO MATEMÁTICO' }
);

const quiz = answerGame(
  'quiz',
  ['pregunta'],
  'Responde una pregunta de cultura general.',
  games.createQuiz,
  { minReward: 100, maxReward: 260, xp: 10, intro: 'QUIZ' }
);

const trivia = answerGame(
  'trivia',
  ['trivial'],
  'Responde una pregunta de trivia.',
  games.createTrivia,
  { minReward: 120, maxReward: 300, xp: 12, intro: 'TRIVIA' }
);

const adivina = {
  name: 'adivina',
  aliases: ['adivinar', 'numero'],
  category: 'games',
  description: 'Adivina un número entre 1 y 100 en pocos intentos.',
  usage: '#adivina [1-100]',
  cooldown: 1200,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const key = sessionKey(ctx, 'adivina');
    let session = games.getSession(key);

    if (!session) {
      const challenge = games.createNumberGuess();
      games.saveSession(key, { ...challenge, best: null }, 15 * 60 * 1000);
      await ctx.reply(
        `🔢 *ADIVINA EL NÚMERO*\n\nPensé un número entre 1 y 100.\n▸ Escribe *${ctx.usedPrefix}adivina 50* para probar.\n▸ Tienes 6 intentos.`
      );
      return;
    }

    const guess = Number(ctx.args[0]);
    if (!Number.isInteger(guess) || guess < 1 || guess > 100) {
      await ctx.reply('▸ Escribe un número entero entre 1 y 100.');
      return;
    }

    session.data.attempts = Number(session.data.attempts) + 1;
    if (guess === session.data.target) {
      games.deleteSession(key);
      const remaining = Math.max(1, 7 - session.data.attempts);
      const prize = 80 + remaining * 45;
      await reward(
        ctx,
        prize,
        10,
        `🎉 *¡ACERTASTE!*\n\n▸ El número era *${session.data.target}*.\n▸ Lo lograste en ${session.data.attempts} intento(s).`
      );
      return;
    }

    if (session.data.attempts >= 6) {
      games.deleteSession(key);
      await ctx.reply(
        `💥 *SIN INTENTOS*\n\n▸ El número era *${session.data.target}*.\n▸ Puedes empezar otra ronda con *${ctx.usedPrefix}adivina*.`
      );
      return;
    }

    const hint = guess < session.data.target ? '⬆️ El número es mayor.' : '⬇️ El número es menor.';
    games.saveSession(key, session.data, 15 * 60 * 1000);
    await ctx.reply(
      `🔢 *ADIVINA EL NÚMERO*\n\n${hint}\n▸ Intento ${session.data.attempts}/6.\n▸ Prueba con *${ctx.usedPrefix}adivina <número>*.`
    );
  }
};

const ppt = {
  name: 'piedrapapelotijera',
  aliases: ['ppt', 'rps'],
  category: 'games',
  description: 'Juega piedra, papel o tijera contra el bot.',
  usage: '#ppt piedra|papel|tijera',
  cooldown: 3000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const player = games.normalizeRps(ctx.args[0]);
    if (!player) {
      await ctx.reply(
        `✊ *PIEDRA, PAPEL O TIJERA*\n\n▸ Usa *${ctx.usedPrefix}ppt piedra*, *${ctx.usedPrefix}ppt papel* o *${ctx.usedPrefix}ppt tijera*.`
      );
      return;
    }
    const options = ['piedra', 'papel', 'tijera'];
    const bot = options[Math.floor(Math.random() * options.length)];
    const result = games.rpsResult(player, bot);
    const emoji = { piedra: '✊', papel: '✋', tijera: '✌️' };
    if (result === 'win') {
      await reward(ctx, 150, 5, `🏆 *GANASTE*\n\n▸ Tú: ${emoji[player]} ${player}\n▸ Bot: ${emoji[bot]} ${bot}`);
    } else if (result === 'tie') {
      await reward(ctx, 30, 2, `🤝 *EMPATE*\n\n▸ Ambos eligieron ${emoji[player]} ${player}.`);
    } else {
      await reward(ctx, 0, 2, `😵 *PERDISTE*\n\n▸ Tú: ${emoji[player]} ${player}\n▸ Bot: ${emoji[bot]} ${bot}`);
    }
  }
};

function casinoCommand(name, aliases, description, { durationMs, multiplier, winChance, winText, loseText }) {
  return {
    name,
    aliases,
    category: 'games',
    description,
    usage: `#${name} <apuesta>`,
    cooldown: 2000,
    async execute(ctx) {
      if (!(await requireRegistered(ctx))) return;
      const account = economy.getAccount(ctx.senderJids);
      const amount = await requireBet(ctx);
      if (account.coins < amount) throw usageError('No tienes suficientes monedas en la cartera.');
      const cooldown = economy.takeCooldown(ctx.senderJids, 'last_casino', durationMs);
      if (!cooldown.ok) {
        await ctx.reply(cooldownText(cooldown.remaining));
        return;
      }
      const win = Math.random() < winChance;
      const result = economy.placeBet(ctx.senderJids, amount, win ? multiplier : 0, name, { win });
      if (!result.ok) {
        if (result.reason === 'insufficient') throw usageError('No tienes suficientes monedas en la cartera.');
        throw usageError('No se pudo realizar la apuesta.');
      }
      await ctx.reply(
        [
          win ? `🏆 *${name.toUpperCase()} · GANASTE*` : `💸 *${name.toUpperCase()} · PERDISTE*`,
          '',
          win ? winText : loseText,
          `▸ Apuesta: 🪙 ${formatNumber(amount)}`,
          win ? `▸ Pago: 🪙 ${formatNumber(result.payout)}` : `▸ Pérdida: 🪙 ${formatNumber(amount)}`,
          '',
          accountText(result.account)
        ].join('\n')
      );
    }
  };
}

const casino = casinoCommand('casino', ['apostar'], 'Apuesta al 50/50 con multiplicador 1.9.', {
  durationMs: 60 * 1000,
  multiplier: 1.9,
  winChance: 0.5,
  winText: 'La ruleta virtual cayó a tu favor.',
  loseText: 'La ruleta virtual se llevó tu apuesta.'
});

const dice = casinoCommand('dice', ['dado', 'dados'], 'Apuesta a que el dado saldrá 4, 5 o 6.', {
  durationMs: 30 * 1000,
  multiplier: 1.9,
  winChance: 0.5,
  winText: 'El dado cayó en tu favor.',
  loseText: 'El dado no cayó en tu favor.'
});

const slots = {
  name: 'slots',
  aliases: ['tragaperras', 'maquina'],
  category: 'games',
  description: 'Juega a la máquina tragaperras virtual.',
  usage: '#slots <apuesta>',
  cooldown: 2000,
  async execute(ctx) {
    if (!(await requireRegistered(ctx))) return;
    const account = economy.getAccount(ctx.senderJids);
    const amount = await requireBet(ctx, 10, 50000);
    if (account.coins < amount) throw usageError('No tienes suficientes monedas en la cartera.');
    const cooldown = economy.takeCooldown(ctx.senderJids, 'last_casino', 45 * 1000);
    if (!cooldown.ok) {
      await ctx.reply(cooldownText(cooldown.remaining));
      return;
    }
    const symbols = games.spinSlots();
    const multiplier = games.slotsMultiplier(symbols);
    const result = economy.placeBet(ctx.senderJids, amount, multiplier, 'slots', { symbols });
    if (!result.ok) {
      if (result.reason === 'insufficient') throw usageError('No tienes suficientes monedas en la cartera.');
      throw usageError('No se pudo realizar la apuesta.');
    }
    await ctx.reply(
      [
        '🎰 *TRAGAPERRAS*',
        '',
        `▸ ${symbols.join(' │ ')}`,
        multiplier > 0 ? `▸ Multiplicador: x${multiplier}` : '▸ Sin combinación ganadora.',
        multiplier > 0 ? `▸ Pago: 🪙 ${formatNumber(result.payout)}` : `▸ Pérdida: 🪙 ${formatNumber(amount)}`,
        '',
        accountText(result.account)
      ].join('\n')
    );
  }
};

module.exports = [ttt, math, quiz, trivia, adivina, ppt, casino, dice, slots];
