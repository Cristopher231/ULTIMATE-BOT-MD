'use strict';

const { findOwnerByJids } = require('../database/owners');
const { isBlocked } = require('../database/moderation');
const { uniqueJids, matchesAnyJid, isGroupJid } = require('../utils/jid');

function botJids(sock) {
  const ids = [];
  if (sock && sock.user) {
    ids.push(sock.user.id, sock.user.lid);
  }
  if (sock && sock.authState && sock.authState.creds && sock.authState.creds.me) {
    ids.push(sock.authState.creds.me.id, sock.authState.creds.me.lid);
  }
  return uniqueJids(ids);
}

function senderJidsFor(message, sock) {
  const key = message.key || {};
  const ids = [];
  if (isGroupJid(key.remoteJid)) {
    ids.push(key.participant, key.participantAlt, key.participantLid, key.participantPn, key.senderLid, key.senderPn);
  } else {
    // En chats privados Baileys puede usar @lid como remoteJid y dejar el
    // número real en senderPn/senderLid. Ambos deben reconocerse para que el
    // propietario siga siendo propietario aunque WhatsApp migre a LID.
    ids.push(key.remoteJid, key.remoteJidAlt, key.senderLid, key.senderPn);
  }
  if (key.fromMe) ids.push(...botJids(sock));
  return uniqueJids(ids.filter((jid) => jid && !isGroupJid(jid)));
}

function participantJids(participant) {
  if (!participant) return [];
  if (typeof participant === 'string') return uniqueJids([participant]);
  return uniqueJids([
    participant.id,
    participant.lid,
    participant.phoneNumber,
    participant.jid,
    participant.pn
  ]);
}

function findParticipant(metadata, jids) {
  if (!metadata || !Array.isArray(metadata.participants)) return null;
  return metadata.participants.find((participant) => matchesAnyJid(participantJids(participant), jids)) || null;
}

function participantIsAdmin(participant) {
  return Boolean(participant && (participant.admin === 'admin' || participant.admin === 'superadmin' || participant.admin === true));
}

function isBotAdmin(metadata, sock) {
  const participant = findParticipant(metadata, botJids(sock));
  return participantIsAdmin(participant);
}

function isBotInGroup(metadata, sock) {
  return Boolean(findParticipant(metadata, botJids(sock)));
}

function resolvePermissions({ sock, metadata, senderJids }) {
  const owner = findOwnerByJids(senderJids);
  const participant = findParticipant(metadata, senderJids);
  const blocked = isBlocked(senderJids);
  return {
    owner,
    isOwner: Boolean(owner),
    isPrimaryOwner: Boolean(owner && owner.is_primary),
    participant,
    isGroupAdmin: participantIsAdmin(participant),
    isBotAdmin: metadata ? isBotAdmin(metadata, sock) : false,
    isBotInGroup: metadata ? isBotInGroup(metadata, sock) : true,
    blocked,
    isBlocked: Boolean(blocked),
    level: blocked ? 'bloqueado' : owner ? (owner.is_primary ? 'propietario_principal' : 'propietario_secundario') : participantIsAdmin(participant) ? 'administrador_grupo' : 'usuario'
  };
}

module.exports = {
  botJids,
  senderJidsFor,
  participantJids,
  findParticipant,
  participantIsAdmin,
  isBotAdmin,
  isBotInGroup,
  resolvePermissions
};
