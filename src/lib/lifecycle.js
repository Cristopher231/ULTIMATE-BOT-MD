'use strict';

let handler = null;
let shuttingDown = false;

function setShutdownHandler(fn) {
  handler = typeof fn === 'function' ? fn : null;
}

function isShuttingDown() {
  return shuttingDown;
}

function shouldRestart(reason) {
  return reason === 'restart' || reason === 'uncaughtException' || reason === 'SIGHUP';
}

async function shutdown(reason = 'manual') {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    if (handler) await handler(reason);
  } catch (error) {
    console.error('Error durante el apagado:', error);
  } finally {
    // 75 = EX_TEMPFAIL. start.sh reinicia el proceso solo con este código;
    // un apagado manual (#shutdown), SIGINT o una sesión cerrada termina en 0.
    setTimeout(() => process.exit(shouldRestart(reason) ? 75 : 0), 250).unref();
  }
}

module.exports = { setShutdownHandler, isShuttingDown, shutdown };
