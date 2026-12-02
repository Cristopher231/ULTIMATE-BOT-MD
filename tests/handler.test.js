'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, cleanup } = require('./helpers');
const {
  handleIncomingMessage,
  SPECIAL_MESSAGE,
  takeCooldown,
  usageFor
} = require('../src/handlers/message');
const { addSpecialTag, removeSpecialTag, blockUser, unblockUser } = require('../src/database/moderation');

test.before(setup);
test.after(cleanup);

const jid = (number) => `${number}@s.whatsapp.net`;
const botJid = jid('5299999999999');
const targetJid = jid('5266666666666');
const normalJid = jid('5277777777777');
const blockedJid = jid('5288888888888');

function fakeSock() {
  const sent = [];
  return {
    sent,
    user: { id: botJid },
    async sendMessage(remoteJid, payload, options) {
      sent.push({ remoteJid, payload, options });
      return { key: { id: `sent-${sent.length}` } };
    }
  };
}

function messageFor(text, remoteJid, id) {
  return {
    key: { id, remoteJid, fromMe: false },
    message: { conversation: text },
    pushName: 'Usuario de prueba'
  };
}

test('#def envía exactamente el mensaje especial y no ejecuta el comando', async () => {
  addSpecialTag({ userJids: [targetJid], reason: 'prueba', addedBy: 'owner' });
  try {
    const sock = fakeSock();
    await handleIncomingMessage(sock, messageFor('#ping', targetJid, 'def-probe-1'));

    assert.equal(SPECIAL_MESSAGE, 'No puedes usar el bot y tú sabes porqué.');
    assert.equal(sock.sent.length, 1);
    assert.deepEqual(sock.sent[0].payload, { text: SPECIAL_MESSAGE });
    assert.equal(sock.sent[0].remoteJid, targetJid);
  } finally {
    removeSpecialTag([targetJid]);
  }
});

test('los mensajes propios del bot se ignoran para evitar bucles', async () => {
  const sock = fakeSock();
  await handleIncomingMessage(sock, {
    key: { id: 'from-me-1', remoteJid: normalJid, fromMe: true },
    message: { conversation: '#ping' }
  });
  assert.equal(sock.sent.length, 0);
});

test('un usuario bloqueado recibe el aviso de bloqueo', async () => {
  blockUser([blockedJid], { kind: 'ban', reason: 'prueba' });
  try {
    const sock = fakeSock();
    await handleIncomingMessage(sock, messageFor('#ping', blockedJid, 'blocked-1'));
    assert.equal(sock.sent.length, 1);
    assert.equal(sock.sent[0].payload.text, '🚫 Estás bloqueado del bot.');
  } finally {
    unblockUser([blockedJid]);
  }
});

test('un usuario normal no puede ejecutar comandos de propietario', async () => {
  const sock = fakeSock();
  await handleIncomingMessage(sock, messageFor('#cmdmenu', normalJid, 'deny-owner-1'));
  assert.equal(sock.sent.length, 1);
  assert.match(sock.sent[0].payload.text, /Solo un propietario autorizado/);
});

test('takeCooldown bloquea el segundo uso y usageFor solo cambia el prefijo inicial', () => {
  const key = 'test:cooldown:1';
  assert.equal(takeCooldown(key, 60_000).ok, true);
  const second = takeCooldown(key, 60_000);
  assert.equal(second.ok, false);
  assert.ok(second.remaining > 0);

  const text = usageFor(
    { usedPrefix: '.' },
    { name: 'wm', usage: '#wm <texto> (a.b)', description: 'Marca de agua' }
  );
  assert.match(text, /\.wm <texto> \(a\.b\)/);
  assert.ok(!text.includes('#wm'));
});

test('los mensajes de estado y canales se ignoran', async () => {
  const sock = fakeSock();
  await handleIncomingMessage(sock, messageFor('#ping', 'status@broadcast', 'status-1'));
  await handleIncomingMessage(sock, messageFor('#ping', '123456@newsletter', 'news-1'));
  assert.equal(sock.sent.length, 0);
});
