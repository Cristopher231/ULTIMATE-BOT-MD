'use strict';

const axios = require('axios');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const config = require('../config');
const { unwrapMessage, getQuoted, extractText } = require('../utils/text');
const { inputExtensionForMime } = require('../services/ffmpeg');
const { isHttpUrl } = require('../utils/validate');

function quotedMessageForDownload(ctx) {
  const quoted = getQuoted(ctx.message.message);
  if (!quoted) return null;
  return {
    key: {
      remoteJid: ctx.chatJid,
      id: quoted.stanzaId,
      participant: quoted.participant || undefined,
      fromMe: false
    },
    message: quoted.message,
    messageTimestamp: Math.floor(Date.now() / 1000)
  };
}

async function downloadMessage(message, sock, logger = null) {
  return downloadMediaMessage(message, 'buffer', {}, {
    logger,
    reuploadRequest:
      typeof sock.updateMediaMessage === 'function' ? sock.updateMediaMessage.bind(sock) : undefined
  });
}

async function downloadCurrentOrQuoted(ctx) {
  const current = unwrapMessage(ctx.message.message);
  const mediaTypes = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'];
  const currentType = mediaTypes.find((key) => current && current[key]);
  if (currentType) {
    return {
      buffer: await downloadMessage(ctx.message, ctx.sock, ctx.logger),
      type: currentType.replace('Message', ''),
      mimetype: current[currentType].mimetype || '',
      message: ctx.message
    };
  }

  const quoted = quotedMessageForDownload(ctx);
  if (quoted) {
    const content = unwrapMessage(quoted.message);
    const quotedType = mediaTypes.find((key) => content && content[key]);
    if (quotedType) {
      return {
        buffer: await downloadMessage(quoted, ctx.sock, ctx.logger),
        type: quotedType.replace('Message', ''),
        mimetype: content[quotedType].mimetype || '',
        message: quoted
      };
    }
  }
  return null;
}

async function downloadUrl(url, { maxBytes = config.maxDownloadBytes, timeout = 60000 } = {}) {
  if (!isHttpUrl(url)) throw new Error('El enlace no es válido.');
  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers: { 'User-Agent': 'ULTIMATE-MD/1.0 (+https://github.com/)' },
    validateStatus: (status) => status >= 200 && status < 300
  });
  const buffer = Buffer.from(response.data);
  if (buffer.length > maxBytes) throw new Error(`El archivo supera el límite de ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  return {
    buffer,
    mimetype: response.headers['content-type'] || 'application/octet-stream',
    fileName: (() => {
      try {
        return decodeURIComponent(new URL(url).pathname.split('/').pop() || 'archivo');
      } catch {
        return 'archivo';
      }
    })()
  };
}

function mediaExtension(media, fallback = 'bin') {
  if (!media) return fallback;
  if (media.type === 'sticker') return 'webp';
  if (media.type === 'image') return inputExtensionForMime(media.mimetype, 'jpg');
  if (media.type === 'video') return inputExtensionForMime(media.mimetype, 'mp4');
  if (media.type === 'audio') return inputExtensionForMime(media.mimetype, 'mp3');
  if (media.type === 'document') {
    const match = /\.([a-z0-9]{2,5})$/i.exec(media.fileName || '');
    return match ? match[1].toLowerCase() : fallback;
  }
  return fallback;
}

function contentWithMentions(content, mentions) {
  if (!content || !Array.isArray(mentions) || !mentions.length) return content;
  if (typeof content === 'string') return { text: content, mentions };
  return { ...content, mentions };
}

async function sendMedia(ctx, { buffer, type, mimetype, fileName = 'archivo', caption = '', mentions = [] }) {
  const jid = ctx.chatJid;
  const base = { mimetype: mimetype || undefined, caption: caption || undefined, fileName: fileName || undefined, mentions: mentions.length ? mentions : undefined };
  let content;
  if (type === 'image') content = { image: buffer, ...base };
  else if (type === 'video') content = { video: buffer, ...base };
  else if (type === 'audio') content = { audio: buffer, mimetype: mimetype || 'audio/mpeg', ptt: false };
  else if (type === 'sticker') content = { sticker: buffer };
  else content = { document: buffer, ...base };
  return ctx.sock.sendMessage(jid, content, { quoted: ctx.message });
}

function getRequestText(ctx) {
  return (ctx.argsText || '').trim() || extractText(getQuoted(ctx.message.message)?.message || '') || '';
}

module.exports = {
  quotedMessageForDownload,
  downloadMessage,
  downloadCurrentOrQuoted,
  downloadUrl,
  mediaExtension,
  contentWithMentions,
  sendMedia,
  getRequestText
};
