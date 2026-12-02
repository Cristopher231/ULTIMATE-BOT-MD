'use strict';

const {
  default: makeWASocket,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  DisconnectReason,
  Browsers
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const config = require('../config');
const { log } = require('../lib/logger');
const { handleIncomingMessage } = require('../handlers/message');
const { handleGroupParticipants, handleGroupsUpdate } = require('../handlers/events');
const lifecycle = require('../lib/lifecycle');

const silentLogger = pino({ level: 'silent' });

let sock = null;
let reconnectTimer = null;
let pairingTimer = null;
let reconnectAttempts = 0;
let manualClose = false;
let generation = 0;
let readyLogged = false;

function clearTimers() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (pairingTimer) clearTimeout(pairingTimer);
  pairingTimer = null;
}

function statusCodeOf(lastDisconnect) {
  const error = lastDisconnect && lastDisconnect.error;
  return Number(error && error.output && error.output.statusCode) || 0;
}

function printQr(value) {
  if (!value) return;
  qrcode.generate(value, { small: true }, (code) => {
    log.raw('');
    log.raw('📱 Escanea este código QR desde WhatsApp > Dispositivos vinculados:');
    log.raw(code);
    log.raw('');
  });
}

function scheduleReconnect(reason, statusCode = 0) {
  if (manualClose || lifecycle.isShuttingDown()) return;
  const delay = statusCode === DisconnectReason.restartRequired ? 1200 : Math.min(30000, 2000 * 2 ** Math.min(reconnectAttempts, 4));
  reconnectAttempts += 1;
  log.warn(`Conexión cerrada (${reason || 'sin motivo'}). Reintentando en ${Math.round(delay / 1000)} s...`);
  clearTimers();
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect().catch((error) => {
      log.error(`No se pudo reconectar: ${error.message}`);
      scheduleReconnect('reconnect-failed');
    });
  }, delay);
}

async function connect() {
  if (manualClose || lifecycle.isShuttingDown()) return sock;
  clearTimers();
  const currentGeneration = ++generation;

  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir);
  const instance = makeWASocket({
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, silentLogger)
    },
    logger: silentLogger,
    browser: Browsers.ubuntu('Chrome'),
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: true,
    emitOwnEvents: false,
    getMessage: async () => undefined
  });

  sock = instance;
  readyLogged = false;

  instance.ev.on('creds.update', saveCreds);

  instance.ev.on('connection.update', (update) => {
    if (currentGeneration !== generation) return;
    const { connection, lastDisconnect, qr } = update;

    if (qr && config.linkMethod === 'qr') {
      printQr(qr);
    }

    if (connection === 'open') {
      reconnectAttempts = 0;
      if (!readyLogged) {
        readyLogged = true;
        const me = instance.user && instance.user.id ? instance.user.id.split(':')[0].split('@')[0] : 'desconocido';
        log.ok(`Conectado a WhatsApp como +${me}.`);
        log.info(`Propietario principal configurado: +${config.ownerNumber || 'recuperado de SQLite'}.`);
      }
    }

    if (connection === 'close') {
      if (currentGeneration !== generation) return;
      const statusCode = statusCodeOf(lastDisconnect);
      const reason =
        (lastDisconnect && lastDisconnect.error && lastDisconnect.error.message) || 'conexión cerrada';
      if (manualClose || lifecycle.isShuttingDown()) return;

      if (statusCode === DisconnectReason.loggedOut) {
        log.error('WhatsApp cerró la sesión (logged out). Elimina la carpeta session/ y vuelve a vincular.');
        lifecycle.shutdown('logged-out');
        return;
      }
      if (statusCode === DisconnectReason.connectionReplaced) {
        log.error('Otra instancia reemplazó esta conexión. Detén la otra instancia y vuelve a iniciar.');
        lifecycle.shutdown('connection-replaced');
        return;
      }
      if (statusCode === DisconnectReason.forbidden) {
        log.error('WhatsApp rechazó la conexión (forbidden). Revisa la cuenta o vuelve a vincular.');
        lifecycle.shutdown('forbidden');
        return;
      }
      if (statusCode === DisconnectReason.multideviceMismatch) {
        log.error('La versión de WhatsApp no es compatible. Actualiza Baileys o vuelve a vincular.');
        lifecycle.shutdown('multidevice-mismatch');
        return;
      }
      scheduleReconnect(reason, statusCode);
    }
  });

  instance.ev.on('messages.upsert', async (event) => {
    if (currentGeneration !== generation) return;
    if (!event || event.type !== 'notify') return;
    for (const message of event.messages || []) {
      try {
        await handleIncomingMessage(instance, message);
      } catch (error) {
        log.error(`Error procesando un mensaje: ${error && error.stack ? error.stack : error}`);
      }
    }
  });

  instance.ev.on('group-participants.update', async (event) => {
    if (currentGeneration !== generation) return;
    try {
      await handleGroupParticipants(instance, event);
    } catch (error) {
      log.error(`Error procesando participantes: ${error.message}`);
    }
  });

  instance.ev.on('groups.update', async (events) => {
    if (currentGeneration !== generation) return;
    try {
      await handleGroupsUpdate(instance, events);
    } catch (error) {
      log.error(`Error actualizando grupos: ${error.message}`);
    }
  });

  if (config.linkMethod === 'pairing' && !state.creds.registered) {
    if (!config.botNumber) {
      throw new Error('LINK_METHOD=pairing requiere BOT_NUMBER en .env. Ejecuta npm run setup.');
    }
    pairingTimer = setTimeout(async () => {
      pairingTimer = null;
      if (currentGeneration !== generation || manualClose || lifecycle.isShuttingDown()) return;
      try {
        const code = await instance.requestPairingCode(config.botNumber);
        const formatted = String(code || '').length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : String(code);
        log.raw('');
        log.raw('🔐 CÓDIGO DE EMPAREJAMIENTO');
        log.raw(`   ${formatted}`);
        log.raw('   WhatsApp > Dispositivos vinculados > Vincular con número de teléfono.');
        log.raw('   Introduce el código antes de que caduque.');
        log.raw('');
      } catch (error) {
        log.error(`No se pudo solicitar el código de emparejamiento: ${error.message}`);
      }
    }, 3000);
  }

  return instance;
}

async function closeSocket() {
  manualClose = true;
  clearTimers();
  if (sock) {
    try {
      sock.end(undefined);
    } catch {
      try {
        if (sock.ws) sock.ws.close();
      } catch {
        // Ignorar.
      }
    }
    sock = null;
  }
}

module.exports = {
  connect,
  closeSocket,
  getSocket: () => sock
};
