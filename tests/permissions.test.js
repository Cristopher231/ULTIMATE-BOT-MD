'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, cleanup } = require('./helpers');
const owners = require('../src/database/owners');
const moderation = require('../src/database/moderation');
const {
  senderJidsFor,
  participantJids,
  findParticipant,
  participantIsAdmin,
  resolvePermissions
} = require('../src/handlers/permissions');

test.before(setup);
test.after(cleanup);

const jid = (number) => `${number}@s.whatsapp.net`;
const groupJid = '120000000000@g.us';

const ownerJid = jid('5211111111111');
const botJid = jid('5299999999999');
const adminJid = jid('5233333333333');
const normalJid = jid('5244444444444');
const blockedJid = jid('5255555555555');

function metadataFor(participants) {
  return { id: groupJid, participants };
}

test('el remitente real sale de key, nunca de menciones ni del nombre', () => {
  const sock = { user: { id: botJid } };
  const groupMessage = {
    key: {
      remoteJid: groupJid,
      participant: ownerJid,
      participantAlt: '5211111111111:7@s.whatsapp.net',
      participantLid: 'lid-owner@lid',
      fromMe: false
    },
    message: {
      extendedTextMessage: {
        text: `Hola @${normalJid.split('@')[0]}`,
        contextInfo: { mentionedJid: [normalJid] }
      }
    },
    pushName: 'Nombre falsificado'
  };

  const jids = senderJidsFor(groupMessage, sock);
  assert.equal(jids[0], ownerJid, 'El primer JID debe ser el participante real');
  assert.ok(jids.includes('lid-owner@lid'));
  assert.ok(!jids.includes(normalJid), 'Una mención no debe convertirse en remitente');

  const dmMessage = { key: { remoteJid: normalJid, fromMe: false } };
  assert.deepEqual(senderJidsFor(dmMessage, sock), [normalJid]);
});

test('participantJids y findParticipant reconocen id, lid, phoneNumber y pn', () => {
  const participant = {
    id: 'lid-user@lid',
    lid: 'lid-user@lid',
    phoneNumber: ownerJid,
    pn: ownerJid,
    admin: 'admin'
  };
  const jids = participantJids(participant);
  assert.ok(jids.includes('lid-user@lid'));
  assert.ok(jids.includes(ownerJid));
  assert.equal(participantIsAdmin(participant), true);
  assert.equal(findParticipant(metadataFor([participant]), [ownerJid]), participant);
  assert.equal(findParticipant(metadataFor([participant]), [normalJid]), null);
});

test('el propietario se reconoce sin importar el número conectado o el grupo', () => {
  owners.ensurePrimaryOwner(ownerJid, 'Propietario');
  owners.addOwner([adminJid], { name: 'Secundario', addedBy: ownerJid });

  const metadata = metadataFor([
    { id: ownerJid, admin: null },
    { id: botJid, admin: 'admin' },
    { id: adminJid, admin: 'superadmin' },
    { id: normalJid, admin: null }
  ]);
  const sock = { user: { id: botJid } };

  const ownerPermissions = resolvePermissions({ sock, metadata, senderJids: [ownerJid] });
  assert.equal(ownerPermissions.isOwner, true);
  assert.equal(ownerPermissions.isPrimaryOwner, true);
  assert.equal(ownerPermissions.isGroupAdmin, false, 'El dueño no necesita ser admin del grupo');
  assert.equal(ownerPermissions.isBotAdmin, true);
  assert.equal(ownerPermissions.level, 'propietario_principal');

  const secondary = resolvePermissions({ sock, metadata, senderJids: [adminJid] });
  assert.equal(secondary.isOwner, true);
  assert.equal(secondary.isPrimaryOwner, false);
  assert.equal(secondary.isGroupAdmin, true);
  assert.equal(secondary.level, 'propietario_secundario');

  const admin = resolvePermissions({ sock, metadata, senderJids: [normalJid] });
  assert.equal(admin.isOwner, false);
  assert.equal(admin.isGroupAdmin, false);
  assert.equal(admin.level, 'usuario');
});

test('el administrador real del grupo se detecta y el bot conserva su propio rol', () => {
  const groupAdminJid = jid('5233333333334');
  const metadata = metadataFor([
    { id: groupAdminJid, admin: 'superadmin' },
    { id: botJid, admin: 'admin' },
    { id: normalJid, admin: null }
  ]);
  const sock = { user: { id: botJid } };

  const admin = resolvePermissions({ sock, metadata, senderJids: [groupAdminJid] });
  assert.equal(admin.isOwner, false);
  assert.equal(admin.isGroupAdmin, true);
  assert.equal(admin.isBotAdmin, true);
  assert.equal(admin.level, 'administrador_grupo');

  const normal = resolvePermissions({ sock, metadata, senderJids: [normalJid] });
  assert.equal(normal.isGroupAdmin, false);
  assert.equal(normal.isBotAdmin, true);
});

test('un usuario bloqueado queda fuera incluso si es administrador del grupo', () => {
  const metadata = metadataFor([{ id: blockedJid, admin: 'admin' }]);
  const sock = { user: { id: botJid } };

  moderation.blockUser([blockedJid], { kind: 'ban', reason: 'prueba' });
  const permissions = resolvePermissions({ sock, metadata, senderJids: [blockedJid] });
  assert.ok(permissions.blocked);
  assert.equal(permissions.isBlocked, true);
  assert.equal(permissions.isGroupAdmin, true);
  assert.equal(permissions.level, 'bloqueado');
  moderation.unblockUser([blockedJid]);
});
