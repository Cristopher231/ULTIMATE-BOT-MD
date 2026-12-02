'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config');
const { migrate } = require('./migrations');

let db = null;
let currentPath = null;
let transactionDepth = 0;

function ensureParent(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function initDatabase(customPath = null) {
  const target = customPath ? path.resolve(customPath) : config.databasePath;
  if (db && currentPath === target) return db;
  if (db) closeDatabase();

  ensureParent(target);
  db = new DatabaseSync(target);
  currentPath = target;

  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA synchronous = NORMAL');
  migrate(db);
  return db;
}

function getDb() {
  if (!db) return initDatabase();
  return db;
}

function getDatabasePath() {
  return currentPath || config.databasePath;
}

function isOpen() {
  return Boolean(db);
}

function closeDatabase() {
  if (!db) return;
  try {
    db.close();
  } finally {
    db = null;
    currentPath = null;
    transactionDepth = 0;
  }
}

function transaction(fn) {
  const database = getDb();
  if (transactionDepth > 0) return fn(database);

  database.exec('BEGIN IMMEDIATE');
  transactionDepth += 1;
  try {
    const result = fn(database);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      // Ignorar errores de rollback.
    }
    throw error;
  } finally {
    transactionDepth -= 1;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function tableExists(name) {
  const row = getDb()
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(String(name));
  return Boolean(row);
}

module.exports = {
  initDatabase,
  getDb,
  getDatabasePath,
  isOpen,
  closeDatabase,
  transaction,
  nowIso,
  tableExists
};
