'use strict';

const { normalizeJid, isGroupJid } = require('./jid');

function isHttpUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function hostnameOf(value) {
  try {
    return new URL(String(value || '')).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isYoutubeUrl(value) {
  const host = hostnameOf(value);
  return ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'music.youtube.com'].includes(host);
}

function isTikTokUrl(value) {
  const host = hostnameOf(value);
  return host === 'tiktok.com' || host.endsWith('.tiktok.com');
}

function isInstagramUrl(value) {
  const host = hostnameOf(value);
  return host === 'instagram.com' || host.endsWith('.instagram.com');
}

function isFacebookUrl(value) {
  const host = hostnameOf(value);
  return host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch' || host === 'fb.com';
}

function isPinterestUrl(value) {
  const host = hostnameOf(value);
  return host === 'pinterest.com' || host.endsWith('.pinterest.com') || host === 'pin.it';
}

function isSpotifyUrl(value) {
  const host = hostnameOf(value);
  return host === 'open.spotify.com' || host === 'spotify.com' || host.endsWith('.spotify.com');
}

function parseAmount(value, { min = 1, max = 1000000000 } = {}) {
  const raw = String(value || '').replace(/[,_\s]/g, '').toLowerCase();
  if (!raw) return null;
  let multiplier = 1;
  if (raw.endsWith('k')) multiplier = 1000;
  if (raw.endsWith('m')) multiplier = 1000000;
  const number = Number(raw.replace(/[km]$/, ''));
  if (!Number.isFinite(number)) return null;
  const amount = Math.floor(number * multiplier);
  if (amount < min || amount > max) return null;
  return amount;
}

function parseDuration(value, { min = 1, max = 120 } = {}) {
  const number = Number(String(value || '').replace(/[^\d]/g, ''));
  if (!Number.isFinite(number)) return null;
  const minutes = Math.floor(number);
  if (minutes < min || minutes > max) return null;
  return minutes;
}

function parseGroupJid(value) {
  const raw = String(value || '').trim();
  if (isGroupJid(raw)) return normalizeJid(raw);
  return '';
}

function extractGroupJid(tokens) {
  for (const token of tokens || []) {
    const group = parseGroupJid(token);
    if (group) return group;
  }
  return '';
}

function isInviteLink(value) {
  return /chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i.test(String(value || ''));
}

function inviteCode(value) {
  const match = /chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i.exec(String(value || ''));
  return match ? match[1] : '';
}

function isValidPrefix(value) {
  const prefix = String(value || '');
  return prefix.length > 0 && prefix.length <= 3 && !/[\s\d]/u.test(prefix);
}

function safeInteger(value, fallback = 0) {
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : fallback;
}

module.exports = {
  isHttpUrl,
  hostnameOf,
  isYoutubeUrl,
  isTikTokUrl,
  isInstagramUrl,
  isFacebookUrl,
  isPinterestUrl,
  isSpotifyUrl,
  parseAmount,
  parseDuration,
  parseGroupJid,
  extractGroupJid,
  isInviteLink,
  inviteCode,
  isValidPrefix,
  safeInteger
};
