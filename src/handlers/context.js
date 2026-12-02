'use strict';

const config = require('../config');
const { log } = require('../lib/logger');
const confirmation = require('../lib/confirmation');
const { jidNumber } = require('../utils/jid');
const { getQuotedText, getMediaType, getQuoted } = require('../utils/text');
const { downloadCurrentOrQuoted, sendMedia } = require('../lib/media');

function withMentions(content, mentions) {
  const hasMentions = Array.isArray(mentions) && mentions.length > 0;
  if (typeof content === 'string') return hasMentions ? { text: content, mentions } : { text: content };
  if (content && typeof content === 'object') return hasMentions ? { ...content, mentions } : content;
  return { text: String(content ?? '') };
}

async function createContext({
  sock,
  message,
  command,
  chatJid,
  groupJid = null,
  metadata = null,
  permissions,
  senderJids,
  senderJid,
  pushName,
  args,
  argsText,
  usedPrefix,
  isExternalGroup = false,
  commands,
  logger = log
}) {
  const originJid = chatJid;
  const originIsGroup = Boolean(groupJid && originJid === groupJid);

  const ctx = {
    sock,
    message,
    command,
    commandName: command ? command.name : '',
    config,
    commands,
    logger,
    receivedAt: Date.now(),
    chatJid: originJid,
    originJid,
    groupJid,
    metadata,
    isGroup: Boolean(groupJid),
    isExternalGroup: Boolean(isExternalGroup),
    originIsGroup,
    senderJid,
    senderJids,
    pushName: pushName || 'Usuario',
    args,
    argsText,
    usedPrefix,
    prefix: require('../database/settings').getActivePrefix(),
    ...permissions,
    mention: (jid) => `@${jidNumber(jid)}`,
    getQuotedText: () => getQuotedText(message.message),
    getQuoted: () => getQuoted(message.message),
    getMediaType: () => getMediaType(message.message),
    downloadMedia: () => downloadCurrentOrQuoted(ctx),
    async reply(content, options = {}) {
      const { mentions = [], ...sendOptions } = options;
      const payload = withMentions(content, mentions);
      return sock.sendMessage(originJid, payload, { quoted: message, ...sendOptions });
    },
    async send(content, options = {}) {
      const { mentions = [], ...sendOptions } = options;
      return sock.sendMessage(originJid, withMentions(content, mentions), sendOptions);
    },
    async sendToGroup(content, options = {}) {
      if (!groupJid) throw new Error('No hay un grupo de destino.');
      const { mentions = [], ...sendOptions } = options;
      return sock.sendMessage(groupJid, withMentions(content, mentions), sendOptions);
    },
    async sendMedia(media, caption = '', options = {}) {
      return sendMedia(ctx, { ...media, caption, mentions: options.mentions || [] });
    },
    requestConfirmation: (action, callback) => confirmation.request(ctx, action, callback)
  };

  return ctx;
}

module.exports = { createContext, withMentions };
