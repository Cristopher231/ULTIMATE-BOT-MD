'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config');
const { getDb, closeDatabase, initDatabase, getDatabasePath } = require('../database');

const SQLITE_HEADER = 'SQLite format 3\u0000';

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

function listBackups() {
  if (!fs.existsSync(config.backupsDir)) return [];
  return fs
    .readdirSync(config.backupsDir)
    .filter((file) => file.endsWith('.db'))
    .map((file) => {
      const full = path.join(config.backupsDir, file);
      const stat = fs.statSync(full);
      return { file, path: full, size: stat.size, createdAt: stat.mtime };
    })
    .sort((left, right) => right.createdAt - left.createdAt);
}

function pruneBackups(keep = 10) {
  const backups = listBackups();
  for (const backup of backups.slice(Math.max(0, Number(keep) || 10))) {
    try {
      fs.rmSync(backup.path, { force: true });
    } catch {
      // Ignorar.
    }
  }
}

function createBackup() {
  fs.mkdirSync(config.backupsDir, { recursive: true });
  const filename = `ultimate-${stamp()}.db`;
  const destination = path.join(config.backupsDir, filename);
  const db = getDb();
  const escaped = destination.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  const stat = fs.statSync(destination);
  const header = fs.readFileSync(destination, { encoding: null }).subarray(0, 16).toString('utf8');
  if (!header.startsWith(SQLITE_HEADER.slice(0, 8))) {
    fs.rmSync(destination, { force: true });
    throw new Error('El respaldo generado no parece una base SQLite válida.');
  }
  pruneBackups();
  return { path: destination, filename, size: stat.size };
}

function validateSqlite(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) {
    throw new Error('El archivo no es una base SQLite válida.');
  }
  const header = buffer.subarray(0, 16).toString('utf8');
  if (!header.startsWith(SQLITE_HEADER.slice(0, 8))) {
    throw new Error('El archivo no tiene la cabecera de SQLite.');
  }

  const checkPath = path.join(config.backupsDir, `.validate-${Date.now()}.db`);
  fs.mkdirSync(config.backupsDir, { recursive: true });
  fs.writeFileSync(checkPath, buffer);
  let db;
  try {
    db = new DatabaseSync(checkPath);
    db.prepare('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1').get();
    db.prepare('SELECT COUNT(*) AS count FROM owners').get();
    db.prepare('SELECT COUNT(*) AS count FROM economy').get();
  } finally {
    try {
      if (db) db.close();
    } catch {
      // Ignorar.
    }
    try {
      fs.rmSync(checkPath, { force: true });
    } catch {
      // Ignorar.
    }
  }
  return true;
}

function restoreBackup(buffer) {
  validateSqlite(buffer);
  const databasePath = getDatabasePath();
  const previous = `${databasePath}.before-restore-${Date.now()}`;
  const temporary = `${databasePath}.restore-${Date.now()}`;
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  fs.writeFileSync(temporary, buffer);

  closeDatabase();
  try {
    if (fs.existsSync(databasePath)) fs.copyFileSync(databasePath, previous);
    fs.copyFileSync(temporary, databasePath);
    initDatabase(databasePath);
    getDb().prepare('SELECT COUNT(*) AS count FROM owners').get();
    fs.rmSync(temporary, { force: true });
    if (fs.existsSync(previous)) fs.rmSync(previous, { force: true });
    return { restored: true, databasePath };
  } catch (error) {
    try {
      closeDatabase();
      if (fs.existsSync(previous)) fs.copyFileSync(previous, databasePath);
      initDatabase(databasePath);
    } catch {
      // Si ni siquiera se puede recuperar, se informa el error original.
    }
    throw new Error(`No se pudo restaurar el respaldo; se intentó volver a la base anterior. ${error.message}`);
  } finally {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // Ignorar.
    }
  }
}

module.exports = { listBackups, pruneBackups, createBackup, validateSqlite, restoreBackup };
