#!/usr/bin/env node
'use strict';

const fs = require('fs');
const { initDatabase, closeDatabase, getDatabasePath } = require('../src/database');
const { createBackup, listBackups } = require('../src/services/backup');
const { formatBytes } = require('../src/utils/format');

initDatabase();

try {
  const databasePath = getDatabasePath();
  if (!fs.existsSync(databasePath)) {
    throw new Error(`No existe la base de datos ${databasePath}. Inicia el bot al menos una vez.`);
  }
  const result = createBackup();
  console.log(`✓ Respaldo creado: ${result.filename}`);
  console.log(`  Ruta: ${result.path}`);
  console.log(`  Tamaño: ${formatBytes(result.size)}`);
  const backups = listBackups();
  console.log(`  Respaldos conservados: ${backups.length}`);
} catch (error) {
  console.error(`✗ No se pudo crear el respaldo: ${error.message}`);
  process.exitCode = 1;
} finally {
  closeDatabase();
}
