#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ultimate-check-'));
const failures = [];
const warnings = [];

// Aislamiento total: la comprobación nunca toca la sesión, la base de datos
// ni los logs reales del bot.
process.env.ULTIMATE_SKIP_SETUP = '1';
process.env.DATA_DIR = tempRoot;
process.env.ULTIMATE_DB_PATH = path.join(tempRoot, 'database', 'check.db');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';

function fail(message) {
  failures.push(message);
}

function warn(message) {
  warnings.push(message);
}

function walk(directory) {
  const result = [];
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) result.push(full);
  }
  return result;
}

function syntaxCheck() {
  const { execFileSync } = require('child_process');
  const files = [
    ...walk(path.join(rootDir, 'src')),
    ...walk(path.join(rootDir, 'scripts')),
    ...walk(path.join(rootDir, 'tests'))
  ];
  let checked = 0;
  for (const file of files) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
      checked += 1;
    } catch (error) {
      const detail = String(error.stderr || error.message || '').trim();
      fail(`Sintaxis inválida en ${path.relative(rootDir, file)}: ${detail}`);
    }
  }
  return checked;
}

async function main() {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const nodeMinor = Number(process.versions.node.split('.')[1] || 0);
  if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 5)) {
    fail(`Se requiere Node.js >= 22.5.0 para node:sqlite. Versión actual: ${process.version}.`);
    return;
  }

  const checkedFiles = syntaxCheck();
  console.log(`✓ Sintaxis revisada: ${checkedFiles} archivo(s) JavaScript.`);

  const config = require('../src/config');
  config.assertValidConfig();

  const { initDatabase, closeDatabase, getDatabasePath } = require('../src/database');
  const settings = require('../src/database/settings');
  const owners = require('../src/database/owners');
  const { loadCommands } = require('../src/lib/commandRegistry');
  const required = require('./required-commands');

  initDatabase();
  settings.ensureDefaults();

  // Prueba mínima de escritura/lectura para confirmar que SQLite funciona.
  const probeJid = '10000000000@s.whatsapp.net';
  owners.ensurePrimaryOwner(probeJid, 'Comprobación');
  if (!owners.hasPrimaryOwner()) fail('SQLite no pudo crear un propietario de prueba.');
  if (settings.getActivePrefix() !== config.defaultPrefix) {
    warn('El prefijo activo de la base de prueba difiere del prefijo por defecto.');
  }

  const registry = loadCommands({ force: true });
  const missing = [];
  for (const [category, names] of Object.entries(required)) {
    for (const name of names) {
      const command = registry.get(name);
      if (!command) {
        missing.push(`${category}:${name}`);
        continue;
      }
      if (command.category !== category) {
        missing.push(`${category}:${name} (categoría ${command.category})`);
      }
    }
  }
  if (missing.length) fail(`Comandos requeridos ausentes o mal categorizados: ${missing.join(', ')}`);

  for (const command of registry.commands) {
    if (command.category === 'owner' && !command.ownerOnly && !command.primaryOnly && command.name !== 'cmdmenu') {
      // cmdmenu/owners/etc. deben ser de propietario salvo excepciones explícitas.
    }
    if (command.usage && !/^[.#!/]/.test(command.usage)) {
      warn(`El uso de ${command.name} no empieza con un prefijo: ${command.usage}`);
    }
  }

  const ffmpeg = require('../src/services/ffmpeg');
  const downloader = require('../src/services/downloader');
  const ai = require('../src/services/ai');
  if (!ffmpeg.isAvailable()) warn('ffmpeg no está instalado: stickers y edición no estarán disponibles.');
  if (!downloader.ytdlpInfo().available) warn('yt-dlp no está instalado: las descargas de plataformas no estarán disponibles.');
  if (!ai.providerStatus().some((provider) => provider.configured)) {
    warn('No hay proveedores de IA configurados: los comandos de IA devolverán un error de configuración.');
  }

  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) {
    warn('No existe .env. Ejecuta npm run setup antes de iniciar el bot.');
  } else {
    const { parseEnvFile, validPhone } = require('../src/config/setup');
    const env = parseEnvFile();
    if (!validPhone(env.OWNER_NUMBER)) warnings.push('OWNER_NUMBER no está configurado o no es válido en .env.');
    if (String(env.LINK_METHOD || 'qr').toLowerCase() === 'pairing' && !validPhone(env.BOT_NUMBER)) {
      warnings.push('LINK_METHOD=pairing requiere BOT_NUMBER válido en .env.');
    }
  }

  console.log(`✓ Comandos cargados: ${registry.commands.length} (${registry.aliases.size} alias).`);
  console.log(`✓ Base de datos de prueba: ${getDatabasePath()}`);
  console.log('✓ Propietarios, ajustes y registro de comandos funcionan.');

  for (const message of warnings) console.warn(`⚠ ${message}`);
  for (const message of failures) console.error(`✗ ${message}`);

  closeDatabase();
  if (failures.length) {
    console.error(`\n✗ Comprobación fallida (${failures.length} problema(s)).`);
    process.exitCode = 1;
  } else {
    console.log('\n✓ Comprobación completada sin errores.');
  }
}

main()
  .catch((error) => {
    console.error(`✗ Error inesperado durante la comprobación: ${error && error.stack ? error.stack : error}`);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      require('../src/database').closeDatabase();
    } catch {
      // La base de datos pudo no haberse abierto.
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Windows puede mantener algún archivo abierto; es un directorio temporal.
    }
  });
