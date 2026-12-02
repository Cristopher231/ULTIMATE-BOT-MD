'use strict';

const { uniqueJids } = require('./jid');

const CONTAINER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'deviceSentMessage',
  'editedMessage',
  'associatedChildMessage'
];

function unwrapMessage(message) {
  let current = message;
  let guard = 0;
  while (current && typeof current === 'object' && guard < 10) {
    guard += 1;
    let next = null;
    for (const key of CONTAINER_KEYS) {
      if (current[key] && current[key].message) {
        next = current[key].message;
        break;
      }
    }
    if (!next) break;
    current = next;
  }
  return current || null;
}

function contentEntries(content) {
  if (!content || typeof content !== 'object') return [];
  return Object.entries(content).filter(([, value]) => value && typeof value === 'object');
}

function getContextInfo(content) {
  for (const [, value] of contentEntries(content)) {
    if (value.contextInfo) return value.contextInfo;
  }
  return null;
}

function extractText(rawMessage) {
  const content = unwrapMessage(rawMessage);
  if (!content) return '';

  if (typeof content.conversation === 'string') return content.conversation;
  if (content.extendedTextMessage && typeof content.extendedTextMessage.text === 'string') {
    return content.extendedTextMessage.text;
  }
  if (content.imageMessage && content.imageMessage.caption) return content.imageMessage.caption;
  if (content.videoMessage && content.videoMessage.caption) return content.videoMessage.caption;
  if (content.documentMessage && content.documentMessage.caption) return content.documentMessage.caption;
  if (content.buttonsResponseMessage && content.buttonsResponseMessage.selectedButtonId) {
    return content.buttonsResponseMessage.selectedButtonId;
  }
  if (content.listResponseMessage && content.listResponseMessage.singleSelectReply) {
    return content.listResponseMessage.singleSelectReply.selectedRowId || '';
  }
  if (content.templateButtonReplyMessage && content.templateButtonReplyMessage.selectedId) {
    return content.templateButtonReplyMessage.selectedId;
  }
  if (content.pollCreationMessage && content.pollCreationMessage.name) {
    return content.pollCreationMessage.name;
  }
  return '';
}

function getMentions(rawMessage) {
  const content = unwrapMessage(rawMessage);
  const context = getContextInfo(content);
  return uniqueJids([
    ...((context && context.mentionedJid) || []),
    ...((content && content.extendedTextMessage && content.extendedTextMessage.contextInfo && content.extendedTextMessage.contextInfo.mentionedJid) || [])
  ]);
}

function getQuoted(rawMessage) {
  const content = unwrapMessage(rawMessage);
  const context = getContextInfo(content);
  if (!context || !context.quotedMessage) return null;
  return {
    context,
    message: context.quotedMessage,
    stanzaId: context.stanzaId || '',
    participant: context.participant || '',
    remoteJid: context.remoteJid || ''
  };
}

function getQuotedText(rawMessage) {
  const quoted = getQuoted(rawMessage);
  return quoted ? extractText(quoted.message) : '';
}

function getMessageType(rawMessage) {
  const content = unwrapMessage(rawMessage);
  if (!content) return 'unknown';
  return Object.keys(content)[0] || 'unknown';
}

function hasMedia(rawMessage) {
  const content = unwrapMessage(rawMessage);
  if (!content) return false;
  return Boolean(
    content.imageMessage ||
      content.videoMessage ||
      content.audioMessage ||
      content.documentMessage ||
      content.stickerMessage
  );
}

function getMediaType(rawMessage) {
  const content = unwrapMessage(rawMessage);
  if (!content) return null;
  if (content.imageMessage) return 'image';
  if (content.videoMessage) return 'video';
  if (content.audioMessage) return 'audio';
  if (content.stickerMessage) return 'sticker';
  if (content.documentMessage) return 'document';
  return null;
}

function parseCommand(text, prefixes) {
  const value = String(text || '');
  const list = [...new Set((prefixes || []).filter(Boolean))].sort((a, b) => b.length - a.length);
  const usedPrefix = list.find((prefix) => value.startsWith(prefix)) || '';
  if (!usedPrefix) return null;

  const body = value.slice(usedPrefix.length).trimStart();
  if (!body) return { usedPrefix, body: '', name: '', argsText: '', args: [] };

  const match = /^([^\s]+)\s*([\s\S]*)$/.exec(body);
  const name = (match ? match[1] : body).toLowerCase();
  const argsText = (match ? match[2] : '').trim();
  return {
    usedPrefix,
    body,
    name,
    argsText,
    args: argsText ? argsText.split(/\s+/).filter(Boolean) : []
  };
}

function replaceCommandName(text, prefixes, newName) {
  const parsed = parseCommand(text, prefixes);
  if (!parsed) return text;
  return `${parsed.usedPrefix}${newName}${parsed.argsText ? ` ${parsed.argsText}` : ''}`;
}

function truncate(value, maxLength = 300, suffix = '…') {
  const text = String(value ?? '');
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - suffix.length))}${suffix}`;
}

function cleanText(value, maxLength = 500) {
  return truncate(
    String(value ?? '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    maxLength
  );
}

function normalizeAnswer(value) {
  const text = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .trim();

  // Las respuestas puramente numéricas se comparan como número para que
  // "-7", "−7" y "-7,0" sean equivalentes, pero "-7" nunca sea igual a "7".
  if (/^[-+]?\d+(?:[.,]\d+)?$/.test(text)) {
    const number = Number(text.replace(',', '.'));
    if (Number.isFinite(number)) return String(number);
  }

  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function chunkText(text, size = 3500) {
  const value = String(text || '');
  const chunks = [];
  for (let index = 0; index < value.length; index += size) chunks.push(value.slice(index, index + size));
  return chunks.length ? chunks : [''];
}

function sanitizeFileName(name, fallback = 'archivo') {
  const clean = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || fallback;
}

module.exports = {
  unwrapMessage,
  getContextInfo,
  extractText,
  getMentions,
  getQuoted,
  getQuotedText,
  getMessageType,
  hasMedia,
  getMediaType,
  parseCommand,
  replaceCommandName,
  truncate,
  cleanText,
  normalizeAnswer,
  escapeRegExp,
  chunkText,
  sanitizeFileName
};
