'use strict';

const cache = new Map();
const TTL_MS = 30000;

async function getGroupMetadata(sock, jid, { force = false } = {}) {
  if (!jid) return null;
  const now = Date.now();
  const hit = cache.get(jid);
  if (!force && hit && hit.expiresAt > now) return hit.value;
  try {
    const metadata = await sock.groupMetadata(jid);
    cache.set(jid, { value: metadata, expiresAt: now + TTL_MS });
    return metadata;
  } catch (error) {
    if (hit && hit.expiresAt > now) return hit.value;
    throw error;
  }
}

function invalidate(jid) {
  if (jid) cache.delete(jid);
  else cache.clear();
}

function setGroupMetadata(jid, metadata) {
  if (!jid || !metadata) return;
  cache.set(jid, { value: metadata, expiresAt: Date.now() + TTL_MS });
}

setInterval(() => {
  const now = Date.now();
  for (const [key, value] of cache) {
    if (value.expiresAt <= now) cache.delete(key);
  }
}, 60000).unref();

module.exports = { getGroupMetadata, invalidate, setGroupMetadata, ttl: TTL_MS };
