'use strict';

const config = require('../config');

function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}

function formatBytes(bytes, decimals = 2) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let number = value / 1024;
  let index = 0;
  while (number >= 1024 && index < units.length - 1) {
    number /= 1024;
    index += 1;
  }
  return `${number.toFixed(decimals)} ${units[index]}`;
}

function formatNumber(value) {
  return new Intl.NumberFormat('es-MX').format(Number(value) || 0);
}

function formatDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-MX', {
    timeZone: config.timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatDuration(ms) {
  const total = Math.max(0, Math.ceil(Number(ms) / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function formatCooldown(until) {
  const remaining = Math.max(0, Number(until) - Date.now());
  return formatDuration(remaining);
}

function progressBar(current, max, size = 10) {
  const ratio = Math.max(0, Math.min(1, Number(current) / Math.max(1, Number(max))));
  const filled = Math.round(ratio * size);
  return `${'█'.repeat(filled)}${'░'.repeat(size - filled)} ${Math.round(ratio * 100)}%`;
}

function timeAgo(value) {
  const timestamp = typeof value === 'number' ? value : new Date(value).getTime();
  const diff = Date.now() - timestamp;
  if (!Number.isFinite(diff) || diff < 0) return 'ahora';
  if (diff < 60000) return `hace ${Math.floor(diff / 1000)}s`;
  if (diff < 3600000) return `hace ${Math.floor(diff / 60000)}m`;
  if (diff < 86400000) return `hace ${Math.floor(diff / 3600000)}h`;
  return `hace ${Math.floor(diff / 86400000)}d`;
}

module.exports = {
  formatUptime,
  formatBytes,
  formatNumber,
  formatDate,
  formatDuration,
  formatCooldown,
  progressBar,
  timeAgo
};
