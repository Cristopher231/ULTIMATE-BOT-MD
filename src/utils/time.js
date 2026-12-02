'use strict';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

function randomInt(min, max) {
  const low = Math.ceil(Number(min));
  const high = Math.floor(Number(max));
  if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) return low;
  return Math.floor(Math.random() * (high - low + 1)) + low;
}

function pick(list) {
  if (!Array.isArray(list) || !list.length) return undefined;
  return list[randomInt(0, list.length - 1)];
}

module.exports = { sleep, randomInt, pick };
