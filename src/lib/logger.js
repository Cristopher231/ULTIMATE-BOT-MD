'use strict';

const fs = require('fs');
const path = require('path');
const pino = require('pino');
const config = require('../config');

const logFile = path.join(config.logsDir, 'ultimate.log');
const maxBytes = 5 * 1024 * 1024;
const maxFiles = 5;
let currentSize = 0;

fs.mkdirSync(config.logsDir, { recursive: true });

function rotate() {
  try {
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      const from = `${logFile}.${index}`;
      const to = `${logFile}.${index + 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    if (fs.existsSync(logFile)) fs.renameSync(logFile, `${logFile}.1`);
  } catch {
    // Si la rotación falla, se sigue escribiendo en el archivo actual.
  }
  currentSize = 0;
}

try {
  currentSize = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
} catch {
  currentSize = 0;
}

const rotatingStream = {
  write(chunk) {
    try {
      fs.mkdirSync(config.logsDir, { recursive: true });
      fs.appendFileSync(logFile, chunk);
      currentSize += Buffer.byteLength(chunk);
      if (currentSize >= maxBytes) rotate();
    } catch {
      // Nunca se debe caer el bot por un error de log.
    }
    return true;
  }
};

const logger = pino(
  {
    level: config.logLevel,
    base: { bot: 'ULTIMATE-MD' },
    timestamp: pino.stdTimeFunctions.isoTime
  },
  rotatingStream
);

const colors = {
  reset: '\x1b[0m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
  dim: '\x1b[2m'
};

function stamp() {
  return new Date().toTimeString().slice(0, 8);
}

const log = {
  raw: (text = '') => console.log(text),
  info: (message, extra) => {
    console.log(`${colors.cyan}[${stamp()}]${colors.reset} ${message}`);
    logger.info(extra || {}, message);
  },
  ok: (message, extra) => {
    console.log(`${colors.green}[${stamp()}] ✓${colors.reset} ${message}`);
    logger.info(extra || {}, message);
  },
  warn: (message, extra) => {
    console.log(`${colors.yellow}[${stamp()}] ⚠${colors.reset} ${message}`);
    logger.warn(extra || {}, message);
  },
  error: (message, extra) => {
    console.error(`${colors.red}[${stamp()}] ✗${colors.reset} ${message}`);
    logger.error(extra || {}, message);
  },
  debug: (message, extra) => {
    if (config.logLevel === 'debug') console.log(`${colors.dim}[${stamp()}] ${message}${colors.reset}`);
    logger.debug(extra || {}, message);
  },
  banner() {
    console.log('');
    console.log(`${colors.cyan}╔══════════════════════════════════════════════╗${colors.reset}`);
    console.log(`${colors.cyan}║          ULTIMATE-MD · WHATSAPP MD           ║${colors.reset}`);
    console.log(`${colors.cyan}╚══════════════════════════════════════════════╝${colors.reset}`);
    console.log(`  Baileys · SQLite · Node ${process.version}`);
    console.log(`  Prefijo principal: ${config.defaultPrefix}`);
    console.log('');
  }
};

module.exports = { logger, log, logFile };
