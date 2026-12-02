'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');
const { log } = require('./logger');

const CATEGORY_ORDER = {
  menu: 1,
  download: 2,
  sticker: 3,
  group: 4,
  economy: 5,
  games: 6,
  ai: 7,
  owner: 8,
  pranks: 9
};

let cache = null;

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) result.push(full);
  }
  return result;
}

function normalizeCommand(raw, file) {
  const command = { ...raw };
  if (!command.name || typeof command.name !== 'string') {
    throw new Error(`El archivo ${file} exporta un comando sin nombre.`);
  }
  command.name = command.name.toLowerCase();
  if (!/^[a-z0-9_]+$/.test(command.name)) {
    throw new Error(`Nombre de comando inválido: ${command.name} (${file}).`);
  }
  command.aliases = [...new Set((command.aliases || []).map((alias) => String(alias).toLowerCase()))].filter(
    (alias) => alias && alias !== command.name
  );
  command.category = command.category || 'menu';
  command.description = command.description || 'Sin descripción.';
  command.usage = command.usage || `${config.defaultPrefix}${command.name}`;
  command.cooldown = Number.isFinite(Number(command.cooldown)) ? Math.max(0, Number(command.cooldown)) : null;
  command.groupOnly = Boolean(command.groupOnly);
  command.adminOnly = Boolean(command.adminOnly);
  command.botAdmin = Boolean(command.botAdmin);
  command.ownerOnly = Boolean(command.ownerOnly);
  command.primaryOnly = Boolean(command.primaryOnly);
  command.hidden = Boolean(command.hidden);
  command.essential = Boolean(command.essential) || command.category === 'owner' || command.name === 'confirm';
  command.file = path.relative(config.rootDir, file);
  if (typeof command.execute !== 'function') {
    throw new Error(`El comando ${command.name} no tiene execute().`);
  }
  return command;
}

function loadCommands({ force = false } = {}) {
  if (cache && !force) return cache;
  const root = path.join(config.rootDir, 'src', 'commands');
  const files = walk(root).sort();
  const commands = [];
  const byName = new Map();

  for (const file of files) {
    const loaded = require(file);
    const exports = Array.isArray(loaded) ? loaded : [loaded];
    for (const raw of exports) {
      if (!raw) continue;
      const command = normalizeCommand(raw, file);
      if (byName.has(command.name)) {
        throw new Error(`Comando duplicado: ${command.name} en ${file}`);
      }
      byName.set(command.name, command);
      commands.push(command);
    }
  }

  const aliases = new Map();
  for (const command of commands) {
    for (const alias of command.aliases) {
      if (byName.has(alias) && byName.get(alias).name !== command.name) {
        throw new Error(`El alias ${alias} de ${command.name} choca con otro comando.`);
      }
      if (aliases.has(alias) && aliases.get(alias).name !== command.name) {
        throw new Error(`El alias ${alias} está repetido.`);
      }
      aliases.set(alias, command);
    }
  }

  commands.sort((left, right) => {
    const category = (CATEGORY_ORDER[left.category] || 99) - (CATEGORY_ORDER[right.category] || 99);
    return category || left.name.localeCompare(right.name, 'es');
  });

  cache = {
    commands,
    byName,
    aliases,
    get(name) {
      const key = String(name || '').toLowerCase();
      return byName.get(key) || aliases.get(key) || null;
    }
  };

  log.info(`Comandos cargados: ${commands.length}`);
  return cache;
}

function getCommand(name) {
  return loadCommands().get(name);
}

function listCommands({ includeHidden = false } = {}) {
  return loadCommands().commands.filter((command) => includeHidden || !command.hidden);
}

function clearCommandCache() {
  for (const file of walk(path.join(config.rootDir, 'src', 'commands'))) {
    try {
      delete require.cache[require.resolve(file)];
    } catch {
      // Ignorar.
    }
  }
  cache = null;
}

module.exports = {
  CATEGORY_ORDER,
  loadCommands,
  getCommand,
  listCommands,
  clearCommandCache
};
