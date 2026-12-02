'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');

const lockPath = path.join(config.sessionDir, 'bot.lock');

function isProcessAlive(pid) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error) {
    return error && error.code === 'EPERM';
  }
}

function readLock() {
  try {
    return JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  } catch {
    return null;
  }
}

function acquireProcessLock() {
  fs.mkdirSync(config.sessionDir, { recursive: true });
  const existing = readLock();
  if (existing && existing.pid && existing.pid !== process.pid && isProcessAlive(existing.pid)) {
    throw new Error(
      `Ya hay otra instancia de ULTIMATE-MD ejecutándose (PID ${existing.pid}). Deténla antes de iniciar otra.`
    );
  }

  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  );

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      const current = readLock();
      if (current && current.pid === process.pid) fs.rmSync(lockPath, { force: true });
    } catch {
      // Ignorar.
    }
  };

  process.once('exit', release);
  return { release, path: lockPath };
}

function releaseProcessLock() {
  try {
    const current = readLock();
    if (current && current.pid === process.pid) fs.rmSync(lockPath, { force: true });
  } catch {
    // Ignorar.
  }
}

module.exports = { lockPath, isProcessAlive, readLock, acquireProcessLock, releaseProcessLock };
