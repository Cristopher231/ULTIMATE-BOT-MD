'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const axios = require('axios');
const config = require('../config');
const { tempPath, cleanup, inputExtensionForMime } = require('./ffmpeg');

const execFileAsync = promisify(execFile);
let ytDlpChecked = false;
let ytDlpRunner = null;

function detectYtDlp() {
  if (ytDlpChecked) return ytDlpRunner;
  ytDlpChecked = true;
  const candidates = [
    { program: process.env.YTDLP_PATH || 'yt-dlp', args: [] },
    { program: 'python', args: ['-m', 'yt_dlp'] },
    { program: 'python3', args: ['-m', 'yt_dlp'] }
  ];

  for (const candidate of candidates) {
    try {
      const { spawnSync } = require('child_process');
      const result = spawnSync(candidate.program, [...candidate.args, '--version'], {
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true
      });
      if (result.status === 0) {
        ytDlpRunner = { ...candidate, version: String(result.stdout || '').trim() };
        return ytDlpRunner;
      }
    } catch {
      // Probar el siguiente candidato.
    }
  }
  return null;
}

function requireYtDlp() {
  const runner = detectYtDlp();
  if (!runner) {
    const error = new Error('yt-dlp no está instalado. En Termux: pkg install python && pip install -U yt-dlp');
    error.code = 'YTDLP_MISSING';
    throw error;
  }
  return runner;
}

function ytdlpInfo() {
  const runner = detectYtDlp();
  return runner ? { available: true, version: runner.version } : { available: false, version: '' };
}

async function run(args, { timeout = 180000, maxBuffer = 20 * 1024 * 1024 } = {}) {
  const runner = requireYtDlp();
  try {
    const result = await execFileAsync(runner.program, [...runner.args, ...args], {
      timeout,
      maxBuffer,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    return { stdout: result.stdout || '', stderr: result.stderr || '' };
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || '').trim();
    const wrapped = new Error(detail || 'yt-dlp falló.');
    wrapped.code = 'YTDLP_FAILED';
    throw wrapped;
  }
}

function searchTarget(queryOrUrl) {
  const value = String(queryOrUrl || '').trim();
  if (!value) throw new Error('Falta el enlace o la búsqueda.');
  if (/^https?:\/\//i.test(value)) return value;
  return `ytsearch1:${value}`;
}

async function info(queryOrUrl) {
  const target = searchTarget(queryOrUrl);
  const { stdout } = await run(['--dump-single-json', '--no-playlist', '--no-warnings', target], {
    timeout: 60000,
    maxBuffer: 10 * 1024 * 1024
  });
  const data = JSON.parse(stdout);
  if (Array.isArray(data.entries)) {
    if (!data.entries.length) throw new Error('No se encontraron resultados.');
    return data.entries[0];
  }
  return data;
}

function findDownloadedFile(base) {
  const dir = path.dirname(base);
  const prefix = path.basename(base);
  const files = fs.readdirSync(dir).filter((file) => file.startsWith(prefix) && !file.endsWith('.part'));
  if (!files.length) return null;
  return path.join(dir, files.sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0]);
}

async function download(queryOrUrl, { audio = false } = {}) {
  const target = searchTarget(queryOrUrl);
  const metadata = await info(queryOrUrl);
  const base = tempPath('media').replace(/\.media$/, '');
  const outputTemplate = `${base}.%(ext)s`;
  const maxSize = `${Math.max(1, Math.floor(config.maxDownloadBytes / 1024 / 1024))}M`;

  const args = [
    '--no-playlist',
    '--no-warnings',
    '--restrict-filenames',
    '--max-filesize',
    maxSize,
    '--no-progress',
    '-o',
    outputTemplate
  ];

  if (audio) {
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '128K');
  } else {
    args.push('-f', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b');
  }
  args.push(target);

  try {
    await run(args, { timeout: 180000 });
    const file = findDownloadedFile(base);
    if (!file) throw new Error('yt-dlp no generó un archivo descargable.');
    const stat = fs.statSync(file);
    if (stat.size > config.maxDownloadBytes) {
      throw new Error(`El archivo supera el límite de ${Math.round(config.maxDownloadBytes / 1024 / 1024)} MB.`);
    }
    const buffer = fs.readFileSync(file);
    const extension = path.extname(file).replace('.', '').toLowerCase();
    return {
      buffer,
      extension,
      mimetype: audio ? 'audio/mpeg' : extension === 'webm' ? 'video/webm' : 'video/mp4',
      title: metadata.title || metadata.fulltitle || 'Archivo',
      webpageUrl: metadata.webpage_url || target,
      duration: Number(metadata.duration) || 0,
      thumbnail: metadata.thumbnail || ''
    };
  } finally {
    for (const file of fs.existsSync(path.dirname(base)) ? fs.readdirSync(path.dirname(base)) : []) {
      if (file.startsWith(path.basename(base))) cleanup(path.join(path.dirname(base), file));
    }
  }
}

async function downloadAudio(queryOrUrl) {
  return download(queryOrUrl, { audio: true });
}

async function downloadVideo(queryOrUrl) {
  return download(queryOrUrl, { audio: false });
}

async function downloadDirect(url, { maxBytes = config.maxDownloadBytes } = {}) {
  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 90000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers: { 'User-Agent': 'ULTIMATE-MD/1.0' },
    validateStatus: (status) => status >= 200 && status < 300
  });
  const buffer = Buffer.from(response.data);
  if (buffer.length > maxBytes) throw new Error('El archivo supera el límite permitido.');
  const mimetype = String(response.headers['content-type'] || 'application/octet-stream').split(';')[0];
  const isVideo = mimetype.startsWith('video/');
  const isAudio = mimetype.startsWith('audio/');
  return {
    buffer,
    mimetype,
    extension: inputExtensionForMime(mimetype, isVideo ? 'mp4' : isAudio ? 'mp3' : 'bin'),
    title: (() => {
      try {
        return decodeURIComponent(new URL(url).pathname.split('/').pop() || 'archivo');
      } catch {
        return 'archivo';
      }
    })()
  };
}

module.exports = {
  detectYtDlp,
  ytdlpInfo,
  info,
  download,
  downloadAudio,
  downloadVideo,
  downloadDirect,
  searchTarget
};
