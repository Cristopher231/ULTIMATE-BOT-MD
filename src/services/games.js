'use strict';

const { getDb } = require('../database');
const { randomInt, pick } = require('../utils/time');

const TIC_TAC_TOE_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
];

const SLOT_SYMBOLS = ['🍒', '🍋', '🔔', '💎', '⭐', '🍀'];

const QUIZ_BANK = [
  { question: '¿Cuál es el planeta más grande del sistema solar?', answer: 'jupiter' },
  { question: '¿Cuál es el océano más grande del mundo?', answer: 'pacifico' },
  { question: '¿Cuántos continentes hay?', answer: '7' },
  { question: '¿Cuál es el río más largo del mundo?', answer: 'nilo' },
  { question: '¿Qué gas respiran las plantas para la fotosíntesis?', answer: 'dioxido de carbono' },
  { question: '¿Cuál es la capital de Japón?', answer: 'tokio' },
  { question: '¿Quién escribió Don Quijote?', answer: 'miguel de cervantes' },
  { question: '¿Cuál es el metal líquido a temperatura ambiente?', answer: 'mercurio' }
];

const TRIVIA_BANK = [
  { question: '¿En qué año llegó el ser humano a la Luna?', answer: '1969' },
  { question: '¿Cuántos jugadores tiene un equipo de fútbol en el campo?', answer: '11' },
  { question: '¿Cuál es el símbolo químico del oro?', answer: 'au' },
  { question: '¿Qué país tiene forma de bota?', answer: 'italia' },
  { question: '¿Cuántas patas tiene una araña?', answer: '8' },
  { question: '¿Cuál es la moneda de Japón?', answer: 'yen' },
  { question: '¿Quién pintó la Mona Lisa?', answer: 'leonardo da vinci' },
  { question: '¿Cuál es el animal terrestre más rápido?', answer: 'guepardo' }
];

function saveSession(key, data, ttlMs = 15 * 60 * 1000) {
  const expiresAt = Date.now() + ttlMs;
  getDb()
    .prepare(
      `INSERT INTO game_sessions (key, data, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`
    )
    .run(String(key), JSON.stringify(data), expiresAt);
  return { key, data, expiresAt };
}

function getSession(key) {
  const row = getDb().prepare('SELECT * FROM game_sessions WHERE key = ? AND expires_at > ?').get(String(key), Date.now());
  if (!row) return null;
  try {
    return { key: row.key, data: JSON.parse(row.data), expiresAt: Number(row.expires_at) };
  } catch {
    deleteSession(key);
    return null;
  }
}

function deleteSession(key) {
  getDb().prepare('DELETE FROM game_sessions WHERE key = ?').run(String(key));
}

function cleanupSessions() {
  getDb().prepare('DELETE FROM game_sessions WHERE expires_at <= ?').run(Date.now());
}

function createTtt(playerJid) {
  return {
    playerJid,
    board: Array(9).fill(''),
    startedAt: Date.now()
  };
}

function checkTttWinner(board) {
  for (const line of TIC_TAC_TOE_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return board.every(Boolean) ? 'tie' : null;
}

function tttBotMove(board) {
  const empty = board.map((value, index) => (value ? null : index)).filter((value) => value !== null);
  if (!empty.length) return null;
  for (const symbol of ['O', 'X']) {
    for (const line of TIC_TAC_TOE_LINES) {
      const values = line.map((index) => board[index]);
      const marks = values.filter((value) => value === symbol).length;
      const blank = values.filter((value) => !value).length;
      if (marks === 2 && blank === 1) {
        const index = line[values.findIndex((value) => !value)];
        if (!board[index]) return index;
      }
    }
  }
  if (!board[4]) return 4;
  const corners = [0, 2, 6, 8].filter((index) => !board[index]);
  if (corners.length) return pick(corners);
  return pick(empty);
}

function renderTtt(board) {
  const display = board.map((value, index) => value || String(index + 1));
  return [
    ` ${display[0]} │ ${display[1]} │ ${display[2]}`,
    '───┼───┼───',
    ` ${display[3]} │ ${display[4]} │ ${display[5]}`,
    '───┼───┼───',
    ` ${display[6]} │ ${display[7]} │ ${display[8]}`
  ].join('\n');
}

function spinSlots() {
  return [pick(SLOT_SYMBOLS), pick(SLOT_SYMBOLS), pick(SLOT_SYMBOLS)];
}

function slotsMultiplier(symbols) {
  if (symbols[0] === symbols[1] && symbols[1] === symbols[2]) return 5;
  if (symbols[0] === symbols[1] || symbols[1] === symbols[2] || symbols[0] === symbols[2]) return 1.5;
  return 0;
}

function createMathChallenge() {
  const operators = ['+', '-', '*'];
  const operator = pick(operators);
  const left = randomInt(2, 30);
  const right = randomInt(2, 15);
  let answer;
  if (operator === '+') answer = left + right;
  else if (operator === '-') answer = left - right;
  else answer = left * right;
  return { question: `¿Cuánto es ${left} ${operator} ${right}?`, answer: String(answer) };
}

function createQuiz() {
  return { ...pick(QUIZ_BANK), type: 'quiz' };
}

function createTrivia() {
  return { ...pick(TRIVIA_BANK), type: 'trivia' };
}

function createNumberGuess() {
  const target = randomInt(1, 100);
  return { target, attempts: 0 };
}

function rpsResult(player, bot) {
  if (player === bot) return 'tie';
  const wins = { piedra: 'tijera', papel: 'piedra', tijera: 'papel' };
  return wins[player] === bot ? 'win' : 'lose';
}

function normalizeRps(value) {
  const map = {
    piedra: 'piedra',
    roca: 'piedra',
    papel: 'papel',
    tijera: 'tijera',
    tijeras: 'tijera',
    p: 'piedra',
    pa: 'papel',
    t: 'tijera'
  };
  return map[String(value || '').toLowerCase()] || '';
}

module.exports = {
  TIC_TAC_TOE_LINES,
  SLOT_SYMBOLS,
  QUIZ_BANK,
  TRIVIA_BANK,
  saveSession,
  getSession,
  deleteSession,
  cleanupSessions,
  createTtt,
  checkTttWinner,
  tttBotMove,
  renderTtt,
  spinSlots,
  slotsMultiplier,
  createMathChallenge,
  createQuiz,
  createTrivia,
  createNumberGuess,
  rpsResult,
  normalizeRps
};
