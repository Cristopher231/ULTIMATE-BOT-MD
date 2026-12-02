'use strict';

const { ensureFirstRunSetup } = require('./config/setup');

async function main() {
  const setup = await ensureFirstRunSetup();

  const config = require('./config');
  config.assertValidConfig();

  const { log } = require('./lib/logger');
  const { initDatabase, closeDatabase } = require('./database');
  const settings = require('./database/settings');
  const owners = require('./database/owners');
  const { loadCommands } = require('./lib/commandRegistry');
  const { acquireProcessLock } = require('./lib/lock');
  const lifecycle = require('./lib/lifecycle');
  const ffmpeg = require('./services/ffmpeg');
  const downloader = require('./services/downloader');
  const ai = require('./services/ai');

  log.banner();
  log.info(`Node.js ${process.version} · ${process.platform}/${process.arch}`);
  log.info(`Directorio: ${config.rootDir}`);

  let lock;
  try {
    lock = acquireProcessLock();
  } catch (error) {
    log.error(error.message);
    process.exit(1);
  }

  try {
    initDatabase();
    settings.ensureDefaults();
    owners.seedEnvironmentOwners(config.ownerNumber, config.ownerNumbers);

    if (!owners.hasPrimaryOwner()) {
      if (config.ownerNumber) {
        owners.ensurePrimaryOwner(`${config.ownerNumber}@s.whatsapp.net`, 'Propietario principal');
      } else {
        throw new Error('No hay propietario principal. Ejecuta npm run setup o configura OWNER_NUMBER en .env.');
      }
    }

    const primary = owners.getPrimaryOwner();
    log.ok(`Base de datos SQLite lista: ${require('./database').getDatabasePath()}`);
    log.info(`Propietario principal: +${primary.jid.split('@')[0]}`);

    const registry = loadCommands({ force: true });
    log.ok(`Comandos cargados: ${registry.commands.length}`);

    if (!ffmpeg.isAvailable()) {
      log.warn('ffmpeg no está instalado. Stickers y edición de media no funcionarán hasta instalarlo.');
    } else {
      log.ok('ffmpeg disponible.');
    }
    const ytdlp = downloader.ytdlpInfo();
    if (!ytdlp.available) {
      log.warn('yt-dlp no está instalado. Las descargas de YouTube y plataformas no funcionarán.');
    } else {
      log.ok(`yt-dlp disponible (${ytdlp.version}).`);
    }
    const providers = ai.providerStatus().filter((provider) => provider.configured).map((provider) => provider.id);
    if (!providers.length) {
      log.warn('No hay proveedores de IA configurados. Los comandos de IA responderán con un error de configuración.');
    } else {
      log.ok(`Proveedores de IA configurados: ${providers.join(', ')}`);
    }

    const socketModule = require('./connection/socket');

    lifecycle.setShutdownHandler(async (reason) => {
      log.warn(`Apagando ULTIMATE-MD (${reason})...`);
      await socketModule.closeSocket();
      try {
        closeDatabase();
      } catch (error) {
        log.error(`No se pudo cerrar SQLite: ${error.message}`);
      }
      try {
        lock.release();
      } catch {
        // Ignorar.
      }
      log.ok('Apagado limpio completado.');
      if (setup && setup.owner) log.info(`Propietario: +${setup.owner}`);
    });

    process.on('SIGINT', () => {
      lifecycle.shutdown('SIGINT');
    });
    process.on('SIGTERM', () => {
      lifecycle.shutdown('SIGTERM');
    });
    process.on('SIGHUP', () => {
      lifecycle.shutdown('SIGHUP');
    });
    process.on('uncaughtException', (error) => {
      log.error(`Excepción no capturada: ${error && error.stack ? error.stack : error}`);
      lifecycle.shutdown('uncaughtException');
    });
    process.on('unhandledRejection', (error) => {
      log.error(`Promesa rechazada sin manejar: ${error && error.stack ? error.stack : error}`);
    });

    log.info('Iniciando conexión con WhatsApp...');
    if (config.linkMethod === 'pairing') {
      log.info(`Método: código de emparejamiento para +${config.botNumber}.`);
    } else {
      log.info('Método: código QR.');
    }

    await socketModule.connect();
  } catch (error) {
    log.error(`No se pudo iniciar ULTIMATE-MD: ${error && error.stack ? error.stack : error}`);
    try {
      closeDatabase();
    } catch {
      // Ignorar.
    }
    if (lock) lock.release();
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 100);
  }
}

main().catch((error) => {
  console.error('Error fatal durante el arranque:', error);
  process.exit(1);
});
