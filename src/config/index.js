'use strict';

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const packageJson = require('../../package.json');

const rootDir = path.resolve(__dirname, '..', '..');
dotenv.config({ path: path.join(rootDir, '.env') });

function splitList(value) {
  return String(value || '')
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parsePrefixes(value) {
  const raw = splitList(value);
  const defaults = ['.', '#', '!', '/'];
  const list = (raw.length ? raw : defaults).filter((prefix) => prefix.length <= 3);
  return [...new Set(list.length ? list : defaults)];
}

function number(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'si', 'sí', 'on'].includes(String(value).toLowerCase());
}

const prefixes = parsePrefixes(process.env.PREFIXES);
const defaultPrefix = process.env.DEFAULT_PREFIX && process.env.DEFAULT_PREFIX.trim()
  ? process.env.DEFAULT_PREFIX.trim()
  : '#';
if (!prefixes.includes(defaultPrefix)) prefixes.push(defaultPrefix);

const dataDir = process.env.DATA_DIR
  ? path.resolve(rootDir, process.env.DATA_DIR)
  : rootDir;

const config = {
  botName: process.env.BOT_NAME || 'ULTIMATE-MD',
  version: packageJson.version,
  rootDir,
  dataDir,
  databaseDir: path.join(dataDir, 'database'),
  databasePath: process.env.ULTIMATE_DB_PATH
    ? path.resolve(rootDir, process.env.ULTIMATE_DB_PATH)
    : path.join(dataDir, 'database', 'ultimate.db'),
  sessionDir: path.join(dataDir, 'session'),
  tempDir: path.join(dataDir, 'temp'),
  logsDir: path.join(dataDir, 'logs'),
  backupsDir: path.join(dataDir, 'backups'),
  assetsDir: path.join(rootDir, 'assets'),

  prefixes,
  defaultPrefix,
  ownerNumber: String(process.env.OWNER_NUMBER || '').replace(/\D/g, ''),
  ownerNumbers: splitList(process.env.OWNER_NUMBERS).map((value) => value.replace(/\D/g, '')).filter(Boolean),
  botNumber: String(process.env.BOT_NUMBER || '').replace(/\D/g, ''),
  linkMethod: String(process.env.LINK_METHOD || 'qr').toLowerCase() === 'pairing' ? 'pairing' : 'qr',
  repoUrl: process.env.REPO_URL || 'https://github.com/TU-USUARIO/ULTIMATE-MD',
  updateRemote: process.env.UPDATE_REMOTE || 'origin',
  enableEval: bool(process.env.ENABLE_EVAL, false),

  commandCooldownMs: number(process.env.COMMAND_COOLDOWN_MS, 1200),
  maxDownloadBytes: number(process.env.MAX_DOWNLOAD_MB, 64) * 1024 * 1024,
  maxAiInput: number(process.env.MAX_AI_INPUT, 4000),
  logLevel: process.env.LOG_LEVEL || 'info',
  timezone: process.env.TZ || 'America/Mexico_City',

  sticker: {
    packname: process.env.STICKER_PACK || 'ULTIMATE-MD',
    author: process.env.STICKER_AUTHOR || 'ULTIMATE-MD',
    maxBytes: 1024 * 1024,
    seconds: 6
  },

  ai: {
    openaiKey: process.env.OPENAI_API_KEY || '',
    openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    imageModel: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
    geminiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    githubToken: process.env.GITHUB_TOKEN || '',
    copilotBaseUrl: (process.env.COPILOT_BASE_URL || 'https://models.inference.ai.azure.com').replace(/\/+$/, ''),
    copilotModel: process.env.COPILOT_MODEL || 'gpt-4o-mini',
    blackboxKey: process.env.BLACKBOX_API_KEY || '',
    blackboxBaseUrl: (process.env.BLACKBOX_BASE_URL || '').replace(/\/+$/, ''),
    blackboxModel: process.env.BLACKBOX_MODEL || '',
    openrouterKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini'
  },

  media: {
    removeBgKey: process.env.REMOVEBG_API_KEY || '',
    unsplashKey: process.env.UNSPLASH_ACCESS_KEY || '',
    spotifyId: process.env.SPOTIFY_CLIENT_ID || '',
    spotifySecret: process.env.SPOTIFY_CLIENT_SECRET || '',
    fontPath: process.env.FONT_PATH || ''
  },

  donations: {
    text: process.env.DONATE_TEXT || 'ULTIMATE-MD es un proyecto gratuito. No se solicitan pagos.',
    link: process.env.DONATE_LINK || ''
  }
};

function assertValidConfig() {
  if (!Number.isInteger(Number(process.versions.node.split('.')[0])) || Number(process.versions.node.split('.')[0]) < 22) {
    throw new Error(`Se requiere Node.js 22.5 o superior. Versión actual: ${process.version}.`);
  }
  if (typeof config.defaultPrefix !== 'string' || !config.defaultPrefix.trim()) {
    throw new Error('DEFAULT_PREFIX no puede estar vacío.');
  }
  if (config.ownerNumber && !/^\d{8,15}$/.test(config.ownerNumber)) {
    throw new Error('OWNER_NUMBER debe tener código de país y entre 8 y 15 dígitos.');
  }
  if (config.botNumber && !/^\d{8,15}$/.test(config.botNumber)) {
    throw new Error('BOT_NUMBER debe tener código de país y entre 8 y 15 dígitos.');
  }
  for (const dir of [config.dataDir, config.databaseDir, config.sessionDir, config.tempDir, config.logsDir, config.backupsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

module.exports = config;
module.exports.assertValidConfig = assertValidConfig;
module.exports.splitList = splitList;
