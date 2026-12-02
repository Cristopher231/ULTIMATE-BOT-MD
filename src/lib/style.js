'use strict';

const CATEGORY_META = {
  menu: { emoji: '🧭', title: 'MENÚ' },
  download: { emoji: '📥', title: 'DESCARGAS' },
  sticker: { emoji: '🎨', title: 'STICKERS Y EDICIÓN' },
  group: { emoji: '🛡️', title: 'GRUPOS' },
  economy: { emoji: '🏦', title: 'ECONOMÍA Y RPG' },
  games: { emoji: '🎮', title: 'JUEGOS' },
  ai: { emoji: '🤖', title: 'INTELIGENCIA ARTIFICIAL' },
  owner: { emoji: '👑', title: 'PROPIETARIO' },
  pranks: { emoji: '🎭', title: 'BROMAS' }
};

function line(char = '─', size = 32) {
  return char.repeat(size);
}

function box(title, lines, footer) {
  const body = (lines || []).map((item) => (item === '' ? '' : `│ ${item}`));
  const output = [`╭${line('─', 34)}╮`, `│ ${title}`, `├${line('─', 34)}┤`, ...body];
  if (footer) output.push(`├${line('─', 34)}┤`, `│ ${footer}`);
  output.push(`╰${line('─', 34)}╯`);
  return output.join('\n');
}

function commandLine(prefix, name, description) {
  return `▸ *${prefix}${name}* — ${description || 'Sin descripción'}`;
}

function statusLine(label, value) {
  return `▸ *${label}:* ${value}`;
}

function badge(value) {
  return `「 ${value} 」`;
}

function progressBar(current, max, size = 10) {
  const ratio = Math.max(0, Math.min(1, Number(current) / Math.max(1, Number(max))));
  const filled = Math.round(ratio * size);
  return `${'█'.repeat(filled)}${'░'.repeat(size - filled)} ${Math.round(ratio * 100)}%`;
}

function categoryTitle(category) {
  const meta = CATEGORY_META[category] || { emoji: '📦', title: String(category || 'OTROS').toUpperCase() };
  return `${meta.emoji} ${meta.title}`;
}

function divider() {
  return '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
}

module.exports = {
  CATEGORY_META,
  box,
  commandLine,
  statusLine,
  badge,
  progressBar,
  categoryTitle,
  divider,
  line
};
