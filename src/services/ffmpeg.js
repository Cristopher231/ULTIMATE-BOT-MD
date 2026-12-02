'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { Image } = require('node-webpmux');
const config = require('../config');

const execFileAsync = promisify(execFile);
let ffmpegChecked = false;
let ffmpegAvailable = false;
let ffmpegVersion = '';

function tempPath(extension = 'bin') {
  const name = `ultimate-${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${String(extension).replace(/^\./, '')}`;
  return path.join(config.tempDir, name);
}

function writeTemp(buffer, extension) {
  const file = tempPath(extension);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buffer);
  return file;
}

function cleanup(...files) {
  for (const file of files) {
    try {
      if (file) fs.rmSync(file, { force: true });
    } catch {
      // Ignorar archivos bloqueados por Windows.
    }
  }
}

function isAvailable() {
  if (ffmpegChecked) return ffmpegAvailable;
  ffmpegChecked = true;
  try {
    const { spawnSync } = require('child_process');
    const result = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', timeout: 5000 });
    ffmpegAvailable = result.status === 0;
    ffmpegVersion = ffmpegAvailable ? String(result.stdout || '').split('\n')[0] : '';
  } catch {
    ffmpegAvailable = false;
  }
  return ffmpegAvailable;
}

function version() {
  isAvailable();
  return ffmpegVersion;
}

function requireFfmpeg() {
  if (!isAvailable()) {
    const error = new Error('ffmpeg no está instalado. Ejecuta: pkg install ffmpeg');
    error.code = 'FFMPEG_MISSING';
    throw error;
  }
}

async function run(args, { timeout = 120000 } = {}) {
  requireFfmpeg();
  try {
    const result = await execFileAsync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
      timeout,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true
    });
    return { stdout: result.stdout || '', stderr: result.stderr || '' };
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || '').trim();
    const wrapped = new Error(detail || 'ffmpeg falló.');
    wrapped.code = 'FFMPEG_FAILED';
    throw wrapped;
  }
}

function findFont() {
  if (config.media.fontPath && fs.existsSync(config.media.fontPath)) return config.media.fontPath;
  const candidates = [
    '/system/fonts/Roboto-Regular.ttf',
    '/system/fonts/RobotoCondensed-Regular.ttf',
    '/system/fonts/NotoSans-Regular.ttf',
    '/system/fonts/DroidSans.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/TTF/DejaVuSans.ttf',
    '/data/data/com.termux/files/usr/share/fonts/TTF/DejaVuSans.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
    'C:\\Windows\\Fonts\\arialbd.ttf',
    'C:\\Windows\\Fonts\\segoeui.ttf'
  ];
  return candidates.find((file) => {
    try {
      return fs.existsSync(file);
    } catch {
      return false;
    }
  }) || '';
}

function escapeDrawtext(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\n/g, '\\n');
}

function drawTextFilter(text, { font = '', size = 42, color = 'white', border = 'black', x = '(w-text_w)/2', y = 'h-text_h-30', box = false } = {}) {
  const fontFile = font || findFont();
  if (!fontFile) {
    const error = new Error('No se encontró una fuente TTF. Define FONT_PATH en .env.');
    error.code = 'FONT_MISSING';
    throw error;
  }
  const parts = [
    `fontfile='${fontFile.replace(/\\/g, '/').replace(/'/g, "\\'")}'`,
    `text='${escapeDrawtext(text)}'`,
    `fontcolor=${color}`,
    `fontsize=${size}`,
    `borderw=3`,
    `bordercolor=${border}`,
    `x=${x}`,
    `y=${y}`
  ];
  if (box) parts.push('box=1', 'boxcolor=black@0.55', 'boxborderw=10');
  return `drawtext=${parts.join(':')}`;
}

function buildExif(packname, author) {
  const json = {
    'sticker-pack-id': require('crypto').randomUUID(),
    'sticker-pack-name': String(packname || config.sticker.packname),
    'sticker-pack-publisher': String(author || config.sticker.author),
    emojis: ['🤖']
  };
  const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
  const exif = Buffer.alloc(22 + jsonBuffer.length);
  exif.writeUInt32LE(0x49492a00, 0);
  exif.writeUInt32LE(0x0100, 4);
  exif.writeUInt32LE(0x0100, 8);
  exif.writeUInt32LE(0x0100, 12);
  exif.writeUInt32LE(0x0100, 16);
  exif.writeUInt32LE(0x0100, 20);
  jsonBuffer.copy(exif, 22);
  return exif;
}

async function applyStickerMetadata(webpBuffer, packname, author) {
  const image = new Image();
  await image.load(webpBuffer);
  image.exif = buildExif(packname, author);
  return image.save(null);
}

async function imageToSticker(buffer, extension = 'jpg') {
  const input = writeTemp(buffer, extension);
  const output = tempPath('webp');
  try {
    const filter = [
      'scale=512:512:force_original_aspect_ratio=decrease',
      'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
      'format=rgba'
    ].join(',');
    await run(['-i', input, '-vf', filter, '-c:v', 'libwebp', '-lossless', '0', '-q:v', '72', '-preset', 'picture', '-an', '-vsync', '0', output]);
    let data = fs.readFileSync(output);
    if (data.length > config.sticker.maxBytes) {
      await run(['-i', input, '-vf', filter, '-c:v', 'libwebp', '-lossless', '0', '-q:v', '40', '-preset', 'picture', '-an', '-vsync', '0', output]);
      data = fs.readFileSync(output);
    }
    if (data.length > config.sticker.maxBytes) {
      await run(['-i', input, '-vf', filter, '-c:v', 'libwebp', '-lossless', '0', '-q:v', '20', '-preset', 'picture', '-an', '-vsync', '0', output]);
      data = fs.readFileSync(output);
    }
    if (data.length > config.sticker.maxBytes) {
      const error = new Error('El sticker supera 1 MB.');
      error.code = 'TOO_LARGE';
      throw error;
    }
    return applyStickerMetadata(data, config.sticker.packname, config.sticker.author);
  } finally {
    cleanup(input, output);
  }
}

async function videoToSticker(buffer, extension = 'mp4') {
  const input = writeTemp(buffer, extension);
  const output = tempPath('webp');
  try {
    const filter = [
      `fps=15`,
      'scale=512:512:force_original_aspect_ratio=decrease',
      'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
      'format=rgba'
    ].join(',');
    await run([
      '-t',
      String(config.sticker.seconds),
      '-i',
      input,
      '-vf',
      filter,
      '-c:v',
      'libwebp',
      '-lossless',
      '0',
      '-q:v',
      '55',
      '-loop',
      '0',
      '-an',
      '-vsync',
      '0',
      output
    ]);
    let data = fs.readFileSync(output);
    if (data.length > config.sticker.maxBytes) {
      await run([
        '-t',
        String(config.sticker.seconds),
        '-i',
        input,
        '-vf',
        filter,
        '-c:v',
        'libwebp',
        '-lossless',
        '0',
        '-q:v',
        '30',
        '-loop',
        '0',
        '-an',
        '-vsync',
        '0',
        output
      ]);
      data = fs.readFileSync(output);
    }
    if (data.length > config.sticker.maxBytes) {
      const error = new Error('El sticker animado supera 1 MB.');
      error.code = 'TOO_LARGE';
      throw error;
    }
    return applyStickerMetadata(data, config.sticker.packname, config.sticker.author);
  } finally {
    cleanup(input, output);
  }
}

async function convertToSticker({ buffer, isVideo, extension }) {
  return isVideo
    ? videoToSticker(buffer, extension || 'mp4')
    : imageToSticker(buffer, extension || 'jpg');
}

async function stickerToImage(buffer) {
  const input = writeTemp(buffer, 'webp');
  const output = tempPath('png');
  try {
    await run(['-i', input, '-frames:v', '1', output]);
    return fs.readFileSync(output);
  } finally {
    cleanup(input, output);
  }
}

async function stickerToVideo(buffer) {
  const input = writeTemp(buffer, 'webp');
  const output = tempPath('mp4');
  try {
    await run([
      '-i',
      input,
      '-movflags',
      'faststart',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-an',
      output
    ]);
    return fs.readFileSync(output);
  } finally {
    cleanup(input, output);
  }
}

async function mediaToGif(buffer, extension = 'mp4') {
  const input = writeTemp(buffer, extension);
  const output = tempPath('gif');
  try {
    await run(['-i', input, '-vf', 'fps=12,scale=480:-1:flags=lanczos', '-loop', '0', output]);
    return fs.readFileSync(output);
  } finally {
    cleanup(input, output);
  }
}

async function mediaToMp3(buffer, extension = 'mp4') {
  const input = writeTemp(buffer, extension);
  const output = tempPath('mp3');
  try {
    await run(['-i', input, '-vn', '-codec:a', 'libmp3lame', '-b:a', '128k', output]);
    return fs.readFileSync(output);
  } finally {
    cleanup(input, output);
  }
}

function inputExtensionForMime(mimetype, fallback = 'bin') {
  const map = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a'
  };
  return map[String(mimetype || '').toLowerCase()] || fallback;
}

async function renderEffect(buffer, { extension = 'jpg', filter, isVideo = false, output = null, maxSeconds = 12 } = {}) {
  if (!filter) throw new Error('No se indicó un filtro.');
  const input = writeTemp(buffer, extension);
  const ext = output || (isVideo ? 'mp4' : 'png');
  const result = tempPath(ext);
  try {
    const args = [];
    if (isVideo) args.push('-t', String(maxSeconds));
    args.push('-i', input);
    if (isVideo) {
      args.push('-vf', filter, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', 'faststart', '-an', result);
    } else {
      args.push('-vf', filter, '-frames:v', '1', result);
    }
    await run(args);
    return { buffer: fs.readFileSync(result), extension: ext };
  } finally {
    cleanup(input, result);
  }
}

async function textSticker(text, { animated = false, color = '#00d4ff', size = 64 } = {}) {
  const font = findFont();
  if (!font) {
    const error = new Error('No se encontró una fuente TTF. Define FONT_PATH en .env.');
    error.code = 'FONT_MISSING';
    throw error;
  }
  const output = tempPath('webp');
  try {
    const draw = drawTextFilter(text, { font, size, color: 'white', border: 'black', box: false });
    const filter = animated
      ? `color=c=${color.replace('#', '0x')}:s=512x512:d=3,format=rgba,${draw}`
      : `color=c=${color.replace('#', '0x')}:s=512x512,format=rgba,${draw}`;
    const args = ['-f', 'lavfi', '-i', filter];
    if (animated) args.push('-t', '3', '-loop', '0');
    args.push('-c:v', 'libwebp', '-q:v', '60', '-an', output);
    await run(args);
    return applyStickerMetadata(fs.readFileSync(output), config.sticker.packname, config.sticker.author);
  } finally {
    cleanup(output);
  }
}

module.exports = {
  tempPath,
  writeTemp,
  cleanup,
  isAvailable,
  version,
  requireFfmpeg,
  run,
  findFont,
  escapeDrawtext,
  drawTextFilter,
  buildExif,
  applyStickerMetadata,
  imageToSticker,
  videoToSticker,
  convertToSticker,
  stickerToImage,
  stickerToVideo,
  mediaToGif,
  mediaToMp3,
  inputExtensionForMime,
  renderEffect,
  textSticker
};
