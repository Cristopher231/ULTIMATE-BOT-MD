'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

// Cada archivo de prueba se ejecuta en su propio proceso (node --test).
// El entorno se aísla ANTES de cargar cualquier módulo del bot para no tocar
// la base de datos, la sesión ni los logs reales.
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ultimate-test-'));
process.env.ULTIMATE_SKIP_SETUP = '1';
process.env.DATA_DIR = tempRoot;
process.env.ULTIMATE_DB_PATH = path.join(tempRoot, 'database', 'test.db');
process.env.LOG_LEVEL = 'warn';

const config = require('../src/config');
const database = require('../src/database');

config.assertValidConfig();

function setup() {
  database.initDatabase();
  require('../src/database/settings').ensureDefaults();
}

function cleanup() {
  try {
    database.closeDatabase();
  } catch {
    // La base pudo no haberse abierto.
  }
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // Windows puede mantener archivos abiertos; es un directorio temporal.
  }
}

module.exports = { tempRoot, setup, cleanup, database, config };
