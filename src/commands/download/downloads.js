'use strict';

const axios = require('axios');
const config = require('../../config');
const downloader = require('../../services/downloader');
const ffmpeg = require('../../services/ffmpeg');
const { mediaExtension, downloadUrl, sendMedia } = require('../../lib/media');
const { sanitizeFileName } = require('../../utils/text');
const { formatDuration } = require('../../utils/format');
const { withTyping } = require('../../lib/commandHelpers');
const {
  isHttpUrl,
  isYoutubeUrl,
  isTikTokUrl,
  isInstagramUrl,
  isFacebookUrl,
  isPinterestUrl,
  isSpotifyUrl
} = require('../../utils/validate');

function requireText(ctx, message) {
  const text = (ctx.argsText || '').trim();
  if (!text) throw Object.assign(new Error(message), { code: 'USAGE' });
  return text;
}

function audioCaption(result) {
  return [
    `🎵 *${result.title || 'Audio'}*`,
    result.duration ? `⏱️ ${formatDuration(result.duration * 1000)}` : '',
    result.webpageUrl ? `🔗 ${result.webpageUrl}` : ''
  ].filter(Boolean).join('\n');
}

function videoCaption(result) {
  return [
    `🎬 *${result.title || 'Video'}*`,
    result.duration ? `⏱️ ${formatDuration(result.duration * 1000)}` : '',
    result.webpageUrl ? `🔗 ${result.webpageUrl}` : ''
  ].filter(Boolean).join('\n');
}

async function sendAudioFile(ctx, result) {
  await withTyping(ctx);
  return ctx.sendMedia(
    {
      buffer: result.buffer,
      type: 'audio',
      mimetype: 'audio/mpeg',
      fileName: `${sanitizeFileName(result.title || 'audio', 'audio')}.mp3`
    },
    audioCaption(result)
  );
}

async function sendVideoFile(ctx, result) {
  await withTyping(ctx);
  return ctx.sendMedia(
    {
      buffer: result.buffer,
      type: 'video',
      mimetype: result.mimetype || 'video/mp4',
      fileName: `${sanitizeFileName(result.title || 'video', 'video')}.${result.extension || 'mp4'}`
    },
    videoCaption(result)
  );
}

async function play(ctx) {
  const query = requireText(ctx, `Escribe qué quieres escuchar: ${ctx.usedPrefix}play nombre o enlace.`);
  await ctx.reply(`🔎 Buscando *${query.slice(0, 120)}*...`);
  const result = await downloader.downloadAudio(query);
  await sendAudioFile(ctx, result);
}

const playCommand = {
  name: 'play',
  aliases: ['musica', 'música'],
  category: 'download',
  description: 'Busca y descarga audio de YouTube con yt-dlp.',
  usage: '#play <nombre o enlace>',
  cooldown: 8000,
  execute: play
};

const ytmp3 = {
  name: 'ytmp3',
  aliases: ['ytaudio'],
  category: 'download',
  description: 'Descarga el audio de un vídeo de YouTube.',
  usage: '#ytmp3 <enlace de YouTube>',
  cooldown: 8000,
  async execute(ctx) {
    const query = requireText(ctx, `Envía un enlace de YouTube: ${ctx.usedPrefix}ytmp3 https://youtu.be/...`);
    if (isHttpUrl(query) && !isYoutubeUrl(query)) throw new Error('El enlace no pertenece a YouTube.');
    await ctx.reply('🎧 Preparando el audio...');
    await sendAudioFile(ctx, await downloader.downloadAudio(query));
  }
};

const ytmp4 = {
  name: 'ytmp4',
  aliases: ['ytvideo'],
  category: 'download',
  description: 'Descarga un vídeo de YouTube.',
  usage: '#ytmp4 <enlace de YouTube>',
  cooldown: 10000,
  async execute(ctx) {
    const query = requireText(ctx, `Envía un enlace de YouTube: ${ctx.usedPrefix}ytmp4 https://youtu.be/...`);
    if (isHttpUrl(query) && !isYoutubeUrl(query)) throw new Error('El enlace no pertenece a YouTube.');
    await ctx.reply('🎬 Preparando el vídeo...');
    await sendVideoFile(ctx, await downloader.downloadVideo(query));
  }
};

function platformVideo(name, description, domainCheck, usage) {
  return {
    name,
    category: 'download',
    description,
    usage,
    cooldown: 10000,
    async execute(ctx) {
      const url = requireText(ctx, `Envía un enlace válido: ${ctx.usedPrefix}${name} https://...`);
      if (!isHttpUrl(url) || !domainCheck(url)) throw new Error(`El enlace no parece de ${name}.`);
      await ctx.reply('📥 Descargando contenido...');
      await sendVideoFile(ctx, await downloader.downloadVideo(url));
    }
  };
}

const tiktok = platformVideo(
  'tiktok',
  'Descarga un vídeo público de TikTok.',
  isTikTokUrl,
  '#tiktok <enlace>'
);
tiktok.aliases = ['tt'];

const ig = platformVideo(
  'ig',
  'Descarga un vídeo público de Instagram (puede requerir cookies).',
  isInstagramUrl,
  '#ig <enlace>'
);
ig.aliases = ['instagram'];

const fb = platformVideo(
  'fb',
  'Descarga un vídeo público de Facebook.',
  isFacebookUrl,
  '#fb <enlace>'
);
fb.aliases = ['facebook'];

const imagen = {
  name: 'imagen',
  aliases: ['img', 'image'],
  category: 'download',
  description: 'Busca y envía una imagen de Unsplash o Wikimedia Commons.',
  usage: '#imagen <búsqueda>',
  cooldown: 5000,
  async execute(ctx) {
    const query = requireText(ctx, `Escribe qué imagen buscar: ${ctx.usedPrefix}imagen gatos.`);
    await ctx.reply(`🖼️ Buscando imágenes de *${query.slice(0, 100)}*...`);
    let imageUrl = '';
    let credit = 'Wikimedia Commons';

    if (config.media.unsplashKey) {
      const response = await axios.get('https://api.unsplash.com/search/photos', {
        params: { query, per_page: 1, orientation: 'landscape' },
        headers: { Authorization: `Client-ID ${config.media.unsplashKey}` },
        timeout: 30000
      });
      const photo = response.data?.results?.[0];
      if (photo) {
        imageUrl = photo.urls?.regular || photo.urls?.full || '';
        credit = `Unsplash · ${photo.user?.name || 'autor'}`;
      }
    }

    if (!imageUrl) {
      const response = await axios.get('https://commons.wikimedia.org/w/api.php', {
        params: {
          action: 'query',
          generator: 'search',
          gsrsearch: `filetype:bitmap ${query}`,
          gsrnamespace: 6,
          gsrlimit: 1,
          prop: 'imageinfo',
          iiprop: 'url',
          iiurlwidth: 1280,
          format: 'json',
          origin: '*'
        },
        timeout: 30000,
        headers: { 'User-Agent': 'ULTIMATE-MD/1.0 (WhatsApp bot)' }
      });
      const pages = response.data?.query?.pages;
      const page = pages ? Object.values(pages)[0] : null;
      imageUrl = page?.imageinfo?.[0]?.thumburl || page?.imageinfo?.[0]?.url || '';
    }

    if (!imageUrl) throw new Error('No encontré una imagen para esa búsqueda.');
    const downloaded = await downloadUrl(imageUrl);
    await ctx.sendMedia(
      { buffer: downloaded.buffer, type: 'image', mimetype: downloaded.mimetype || 'image/jpeg', fileName: 'imagen.jpg' },
      `🖼️ *${query}*\n▸ Fuente: ${credit}`
    );
  }
};

const pinterest = {
  name: 'pinterest',
  aliases: ['pin'],
  category: 'download',
  description: 'Busca una imagen pública en Pinterest o extrae la de un pin.',
  usage: '#pinterest <búsqueda o enlace>',
  cooldown: 8000,
  async execute(ctx) {
    const query = requireText(ctx, `Escribe una búsqueda o enlace de Pinterest: ${ctx.usedPrefix}pinterest paisajes.`);
    let html = '';
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
      'Accept-Language': 'es-MX,es;q=0.9,en;q=0.8'
    };

    if (isPinterestUrl(query)) {
      html = (await axios.get(query, { headers, timeout: 30000 })).data;
    } else {
      html = (
        await axios.get(`https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`, {
          headers,
          timeout: 30000
        })
      ).data;
    }

    const candidates = [];
    const og = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
    if (og) candidates.push(og[1]);
    for (const match of html.matchAll(/https:\/\/i\.pinimg\.com\/[^"'\\\s]+?\.(?:jpg|jpeg|png|webp)/gi)) {
      candidates.push(match[0]);
    }
    const imageUrl = [...new Set(candidates)].find((url) => isHttpUrl(url) && !url.includes('/75x75/'));
    if (!imageUrl) throw new Error('Pinterest no devolvió una imagen pública. Prueba con otra búsqueda o enlace.');

    const downloaded = await downloadUrl(imageUrl);
    await ctx.sendMedia(
      { buffer: downloaded.buffer, type: 'image', mimetype: downloaded.mimetype || 'image/jpeg', fileName: 'pinterest.jpg' },
      `📌 *Pinterest*\n▸ ${query.slice(0, 200)}`
    );
  }
};

let spotifyToken = null;
let spotifyTokenExpires = 0;

async function getSpotifyToken() {
  if (spotifyToken && spotifyTokenExpires > Date.now() + 30000) return spotifyToken;
  const credentials = Buffer.from(`${config.media.spotifyId}:${config.media.spotifySecret}`).toString('base64');
  const response = await axios.post(
    'https://accounts.spotify.com/api/token',
    'grant_type=client_credentials',
    {
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      timeout: 30000
    }
  );
  spotifyToken = response.data.access_token;
  spotifyTokenExpires = Date.now() + Number(response.data.expires_in || 3600) * 1000;
  return spotifyToken;
}

const spotify = {
  name: 'spotify',
  aliases: ['sp'],
  category: 'download',
  description: 'Busca una canción en Spotify; envía preview si está disponible.',
  usage: '#spotify <canción o artista>',
  cooldown: 6000,
  async execute(ctx) {
    if (!config.media.spotifyId || !config.media.spotifySecret) {
      throw Object.assign(
        new Error('Falta configurar SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET en .env. Spotify no permite descargar streams completos por API.'),
        { code: 'SPOTIFY_NOT_CONFIGURED' }
      );
    }
    const query = requireText(ctx, `Escribe una canción: ${ctx.usedPrefix}spotify nombre.`);
    const token = await getSpotifyToken();
    const response = await axios.get('https://api.spotify.com/v1/search', {
      params: { q: query, type: 'track', limit: 1, market: 'MX' },
      headers: { Authorization: `Bearer ${token}` },
      timeout: 30000
    });
    const track = response.data?.tracks?.items?.[0];
    if (!track) throw new Error('Spotify no encontró esa canción.');

    const artists = (track.artists || []).map((artist) => artist.name).join(', ');
    if (track.preview_url) {
      const preview = await downloadUrl(track.preview_url);
      await ctx.sendMedia(
        {
          buffer: preview.buffer,
          type: 'audio',
          mimetype: 'audio/mpeg',
          fileName: `${sanitizeFileName(track.name, 'spotify')}.mp3`
        },
        `🎵 *${track.name}*\n▸ ${artists}\n▸ Preview oficial de 30 s\n▸ ${track.external_urls?.spotify || ''}`
      );
    } else {
      await ctx.reply(
        [
          '🎵 *Spotify*',
          '',
          `▸ Canción: ${track.name}`,
          `▸ Artista: ${artists}`,
          `▸ Álbum: ${track.album?.name || '—'}`,
          `▸ Enlace: ${track.external_urls?.spotify || ''}`,
          '',
          '⚠️ Spotify no ofrece un archivo descargable para esta canción. No se simula una descarga.'
        ].join('\n')
      );
    }
  }
};

const lyrics = {
  name: 'lyrics',
  aliases: ['letra', 'letras'],
  category: 'download',
  description: 'Busca la letra de una canción con lyrics.ovh.',
  usage: '#lyrics <artista - canción>',
  cooldown: 5000,
  async execute(ctx) {
    const query = requireText(ctx, `Escribe artista y canción: ${ctx.usedPrefix}lyrics artista - canción.`);
    let title = query;
    let artist = '';

    if (query.includes(' - ')) {
      [artist, title] = query.split(' - ', 2).map((part) => part.trim());
    } else {
      const suggest = await axios.get(`https://api.lyrics.ovh/suggest/${encodeURIComponent(query)}`, { timeout: 30000 });
      const first = suggest.data?.data?.[0];
      if (!first) throw new Error('No encontré esa canción.');
      title = first.title;
      artist = first.artist?.name || '';
    }

    const response = await axios.get(
      `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
      { timeout: 30000 }
    );
    const text = String(response.data?.lyrics || '').trim();
    if (!text) throw new Error('La letra no está disponible.');
    await ctx.reply(`🎤 *${title}*${artist ? ` · ${artist}` : ''}\n\n${text.slice(0, 3200)}`);
  }
};

const video = {
  name: 'video',
  aliases: ['vdl'],
  category: 'download',
  description: 'Descarga un vídeo desde un enlace directo.',
  usage: '#video <enlace directo>',
  cooldown: 8000,
  async execute(ctx) {
    const url = requireText(ctx, `Envía un enlace directo de vídeo: ${ctx.usedPrefix}video https://...`);
    if (!isHttpUrl(url)) throw new Error('El enlace no es válido.');
    await ctx.reply('📥 Descargando enlace directo...');
    const result = await downloader.downloadDirect(url);
    if (!String(result.mimetype).startsWith('video/')) {
      throw new Error(`El enlace devolvió ${result.mimetype}, no un vídeo.`);
    }
    await sendVideoFile(ctx, { ...result, extension: result.extension || 'mp4' });
  }
};

const audio = {
  name: 'audio',
  aliases: ['mp3'],
  category: 'download',
  description: 'Extrae audio de un enlace o de un vídeo respondido.',
  usage: '#audio <enlace o responde a un audio/vídeo>',
  cooldown: 8000,
  async execute(ctx) {
    const url = (ctx.argsText || '').trim();
    let media = null;

    if (url) {
      if (!isHttpUrl(url)) throw new Error('El enlace no es válido.');
      media = await downloader.downloadDirect(url);
    } else {
      media = await ctx.downloadMedia();
      if (!media) throw new Error('Responde a un audio/vídeo o envía un enlace.');
    }

    if (String(media.mimetype || '').startsWith('audio/') && media.mimetype.includes('mpeg')) {
      await sendAudioFile(ctx, { buffer: media.buffer, title: media.title || 'Audio', mimetype: 'audio/mpeg' });
      return;
    }

    await withTyping(ctx);
    const mp3 = await ffmpeg.mediaToMp3(media.buffer, mediaExtension(media));
    await sendAudioFile(ctx, { buffer: mp3, title: media.title || 'Audio extraído', mimetype: 'audio/mpeg' });
  }
};

const tourl = {
  name: 'tourl',
  aliases: ['upload', 'url'],
  category: 'download',
  description: 'Sube un archivo respondido a tmpfiles.org y devuelve el enlace.',
  usage: '#tourl (responde a una imagen/vídeo/documento)',
  cooldown: 10000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw new Error('Responde a un archivo para subirlo.');
    if (media.buffer.length > config.maxDownloadBytes) {
      throw new Error(`El archivo supera el límite de ${Math.round(config.maxDownloadBytes / 1024 / 1024)} MB.`);
    }
    await ctx.reply('☁️ Subiendo archivo...');
    const filename = sanitizeFileName(media.fileName || `archivo.${mediaExtension(media)}`, 'archivo');
    const blob = new Blob([media.buffer], { type: media.mimetype || 'application/octet-stream' });
    const form = new FormData();
    form.append('file', blob, filename);
    const response = await fetch('https://tmpfiles.org/api/v1/upload', { method: 'POST', body: form });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json || !json.data || !json.data.url) {
      throw new Error('El servicio de subida no devolvió un enlace válido.');
    }
    const direct = String(json.data.url).replace('tmpfiles.org/', 'tmpfiles.org/dl/');
    await ctx.reply(`🔗 *Enlace temporal:*\n${direct}\n\n▸ El archivo caduca según las reglas de tmpfiles.org.`);
  }
};

module.exports = [playCommand, ytmp3, ytmp4, tiktok, ig, fb, imagen, pinterest, spotify, lyrics, video, audio, tourl];
