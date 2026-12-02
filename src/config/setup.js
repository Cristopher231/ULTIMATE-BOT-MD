'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');

const rootDir = path.resolve(__dirname, '..', '..');
const envPath = path.join(rootDir, '.env');

function parseEnvFile(file = envPath) {
  if (!fs.existsSync(file)) return {};
  return require('dotenv').parse(fs.readFileSync(file, 'utf8'));
}

function normalizePhone(value) {
  return String(value || '').replace(/\D/g, '');
}

function validPhone(value) {
  return /^\d{8,15}$/.test(normalizePhone(value));
}

function updateEnvFile(values) {
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const pending = new Map(Object.entries(values).map(([key, value]) => [key, String(value ?? '')]));
  const result = [];

  for (const line of lines) {
    const match = /^([A-Z0-9_]+)=/.exec(line);
    if (match && pending.has(match[1])) {
      result.push(`${match[1]}=${pending.get(match[1])}`);
      pending.delete(match[1]);
    } else {
      result.push(line);
    }
  }

  if (result.length && result[result.length - 1] === '') result.pop();
  for (const [key, value] of pending) result.push(`${key}=${value}`);
  fs.writeFileSync(envPath, `${result.join('\n').trim()}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(envPath, 0o600);
  } catch {
    // Windows y algunos sistemas de archivos no admiten chmod.
  }
}

function readPrimaryFromDatabase() {
  const databasePath = process.env.ULTIMATE_DB_PATH
    ? path.resolve(rootDir, process.env.ULTIMATE_DB_PATH)
    : path.join(process.env.DATA_DIR ? path.resolve(rootDir, process.env.DATA_DIR) : rootDir, 'database', 'ultimate.db');
  if (!fs.existsSync(databasePath)) return null;

  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(databasePath);
    try {
      const row = db.prepare('SELECT jid FROM owners WHERE is_primary = 1 LIMIT 1').get();
      return row ? row.jid : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

async function runSetupWizard({ force = false } = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      'No hay una terminal interactiva. Configura OWNER_NUMBER y LINK_METHOD en .env, o ejecuta npm run setup desde Termux.'
    );
  }

  const current = { ...parseEnvFile(), ...process.env };
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    console.log('');
    console.log('╔══════════════════════════════════════════════╗');
    console.log('║        ULTIMATE-MD · CONFIGURACIÓN INICIAL   ║');
    console.log('╚══════════════════════════════════════════════╝');
    console.log('');

    let owner = normalizePhone(current.OWNER_NUMBER);
    if (force || !validPhone(owner)) {
      let attempts = 0;
      while (!validPhone(owner) && attempts < 5) {
        owner = normalizePhone(await rl.question('Número del propietario principal (código de país + número): '));
        if (!validPhone(owner)) console.log('⚠ Ingresa entre 8 y 15 dígitos, sin +, espacios ni guiones.');
        attempts += 1;
      }
      if (!validPhone(owner)) throw new Error('No se ingresó un número de propietario válido.');
    }

    let secondary = String(current.OWNER_NUMBERS || '').trim();
    if (force || secondary === '') {
      secondary = (await rl.question('Propietarios secundarios separados por coma (opcional): ')).trim();
      const invalid = secondary
        .split(/[\s,;]+/)
        .filter(Boolean)
        .filter((value) => !validPhone(value));
      if (invalid.length) {
        console.log(`⚠ Se ignorarán números inválidos: ${invalid.join(', ')}`);
        secondary = secondary
          .split(/[\s,;]+/)
          .filter(Boolean)
          .filter((value) => validPhone(value))
          .join(',');
      }
    }

    let method = String(current.LINK_METHOD || '').toLowerCase();
    if (force || !['qr', 'pairing'].includes(method)) {
      const answer = (await rl.question('Método de vinculación: [1] QR  [2] Código de emparejamiento (1/2): ')).trim();
      method = answer === '2' ? 'pairing' : 'qr';
    }

    let botNumber = normalizePhone(current.BOT_NUMBER);
    if (method === 'pairing' && (force || !validPhone(botNumber))) {
      let attempts = 0;
      while (!validPhone(botNumber) && attempts < 5) {
        botNumber = normalizePhone(
          await rl.question('Número de WhatsApp que se conectará (código de país + número): ')
        );
        if (!validPhone(botNumber)) console.log('⚠ Ingresa entre 8 y 15 dígitos del número que vincularás.');
        attempts += 1;
      }
      if (!validPhone(botNumber)) throw new Error('El método de emparejamiento necesita un número de bot válido.');
    }

    updateEnvFile({
      OWNER_NUMBER: owner,
      OWNER_NUMBERS: secondary,
      BOT_NUMBER: botNumber,
      LINK_METHOD: method
    });

    process.env.OWNER_NUMBER = owner;
    process.env.OWNER_NUMBERS = secondary;
    process.env.BOT_NUMBER = botNumber;
    process.env.LINK_METHOD = method;

    console.log('');
    console.log(`✓ Propietario principal: +${owner}`);
    if (secondary) console.log(`✓ Propietarios secundarios: ${secondary}`);
    console.log(`✓ Método: ${method === 'pairing' ? 'código de emparejamiento' : 'QR'}`);
    if (method === 'pairing') console.log(`✓ Número que se conectará: +${botNumber}`);
    console.log('✓ Configuración guardada en .env (no se sube a Git).');
    console.log('');
    return { owner, secondary, method, botNumber };
  } finally {
    rl.close();
  }
}

async function ensureFirstRunSetup() {
  if (process.env.ULTIMATE_SKIP_SETUP === '1') return { skipped: true };

  const env = { ...parseEnvFile(), ...process.env };
  let owner = normalizePhone(env.OWNER_NUMBER);
  const method = ['qr', 'pairing'].includes(String(env.LINK_METHOD || '').toLowerCase())
    ? String(env.LINK_METHOD).toLowerCase()
    : 'qr';
  const botNumber = normalizePhone(env.BOT_NUMBER);

  if (method === 'pairing' && !validPhone(botNumber)) {
    console.log('⚠ El método de emparejamiento necesita BOT_NUMBER (el número que se conectará).');
    return runSetupWizard();
  }

  if (!validPhone(owner)) {
    const stored = readPrimaryFromDatabase();
    if (stored && validPhone(stored)) {
      const digits = normalizePhone(stored);
      updateEnvFile({
        OWNER_NUMBER: digits,
        OWNER_NUMBERS: env.OWNER_NUMBERS || '',
        BOT_NUMBER: botNumber,
        LINK_METHOD: method
      });
      process.env.OWNER_NUMBER = digits;
      process.env.OWNER_NUMBERS = env.OWNER_NUMBERS || '';
      process.env.BOT_NUMBER = botNumber;
      process.env.LINK_METHOD = method;
      return { recovered: true, owner: digits, method };
    }

    return runSetupWizard();
  }

  if (!['qr', 'pairing'].includes(String(env.LINK_METHOD || '').toLowerCase())) {
    updateEnvFile({ LINK_METHOD: 'qr' });
    process.env.LINK_METHOD = 'qr';
  }

  return { existing: true, owner };
}

module.exports = {
  envPath,
  normalizePhone,
  validPhone,
  updateEnvFile,
  parseEnvFile,
  runSetupWizard,
  ensureFirstRunSetup
};
