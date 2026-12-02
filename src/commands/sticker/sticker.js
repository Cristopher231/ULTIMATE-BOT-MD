'use strict';

const fs = require('fs');
const axios = require('axios');
const config = require('../../config');
const ffmpeg = require('../../services/ffmpeg');
const { mediaExtension } = require('../../lib/media');
const { withTyping } = require('../../lib/commandHelpers');

async function sendSticker(ctx, buffer) {
  if (!buffer || !buffer.length) throw new Error('El sticker está vacío.');
  if (buffer.length > config.sticker.maxBytes) throw Object.assign(new Error('El sticker supera 1 MB.'), { code: 'TOO_LARGE' });
  await ctx.sock.sendMessage(ctx.chatJid, { sticker: buffer }, { quoted: ctx.message });
}

async function getStickerMedia(ctx, { allowImage = false, allowVideo = false } = {}) {
  const media = await ctx.downloadMedia();
  if (!media) {
    throw Object.assign(new Error('Responde a una imagen, vídeo o sticker.'), { code: 'USAGE' });
  }
  if (media.type === 'sticker') return { ...media, extension: 'webp', isVideo: false };
  if (media.type === 'image' && allowImage) return { ...media, extension: mediaExtension(media), isVideo: false };
  if (media.type === 'video' && allowVideo) return { ...media, extension: mediaExtension(media), isVideo: true };
  if (media.type === 'image') return { ...media, extension: mediaExtension(media), isVideo: false };
  if (media.type === 'video') return { ...media, extension: mediaExtension(media), isVideo: true };
  throw Object.assign(new Error('El archivo debe ser una imagen, vídeo o sticker.'), { code: 'USAGE' });
}

async function editableMedia(ctx) {
  const media = await ctx.downloadMedia();
  if (!media) throw Object.assign(new Error('Responde a una imagen, vídeo o sticker.'), { code: 'USAGE' });
  if (media.type === 'sticker') {
    return { buffer: await ffmpeg.stickerToImage(media.buffer), extension: 'png', isVideo: false, original: media };
  }
  if (media.type === 'image') {
    return { buffer: media.buffer, extension: mediaExtension(media), isVideo: false, original: media };
  }
  if (media.type === 'video') {
    return { buffer: media.buffer, extension: mediaExtension(media), isVideo: true, original: media };
  }
  throw Object.assign(new Error('Este comando necesita una imagen, vídeo o sticker.'), { code: 'USAGE' });
}

async function applyFilter(ctx, filter, { caption = '' } = {}) {
  const media = await editableMedia(ctx);
  await withTyping(ctx);
  const result = await ffmpeg.renderEffect(media.buffer, {
    extension: media.extension,
    filter,
    isVideo: media.isVideo
  });
  if (media.isVideo) {
    await ctx.sendMedia(
      { buffer: result.buffer, type: 'video', mimetype: 'video/mp4', fileName: 'efecto.mp4' },
      caption
    );
  } else {
    await ctx.sendMedia({ buffer: result.buffer, type: 'image', mimetype: 'image/png', fileName: 'efecto.png' }, caption);
  }
}

const sticker = {
  name: 'sticker',
  aliases: ['s', 'stiker', 'figu'],
  category: 'sticker',
  description: 'Convierte una imagen, GIF o vídeo corto en sticker.',
  usage: '#sticker (responde a una imagen/vídeo)',
  cooldown: 3000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) {
      await ctx.reply(
        [
          '🎨 *STICKER*',
          '',
          `▸ Responde a una imagen o vídeo con *${ctx.usedPrefix}s*`,
          `▸ O envía el archivo con *${ctx.usedPrefix}s* en el pie`,
          '',
          '▸ Imágenes: JPG, PNG, WEBP',
          '▸ Vídeos: hasta 6 segundos',
          '▸ Requiere ffmpeg'
        ].join('\n')
      );
      return;
    }
    await withTyping(ctx);
    if (media.type === 'sticker') {
      const image = await ffmpeg.stickerToImage(media.buffer);
      const converted = await ffmpeg.imageToSticker(image, 'png');
      await sendSticker(ctx, converted);
      return;
    }
    if (!['image', 'video'].includes(media.type)) {
      throw Object.assign(new Error('Solo puedo convertir imágenes y vídeos.'), { code: 'USAGE' });
    }
    const converted = await ffmpeg.convertToSticker({
      buffer: media.buffer,
      isVideo: media.type === 'video',
      extension: mediaExtension(media)
    });
    await sendSticker(ctx, converted);
  }
};

const toimg = {
  name: 'toimg',
  aliases: ['toimage'],
  category: 'sticker',
  description: 'Convierte un sticker en imagen PNG.',
  usage: '#toimg (responde a un sticker)',
  cooldown: 3000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw Object.assign(new Error('Responde a un sticker.'), { code: 'USAGE' });
    if (media.type === 'image') {
      await ctx.sendMedia({ buffer: media.buffer, type: 'image', mimetype: media.mimetype || 'image/png', fileName: 'imagen.png' });
      return;
    }
    if (media.type !== 'sticker') throw Object.assign(new Error('El archivo no es un sticker.'), { code: 'USAGE' });
    const image = await ffmpeg.stickerToImage(media.buffer);
    await ctx.sendMedia({ buffer: image, type: 'image', mimetype: 'image/png', fileName: 'sticker.png' });
  }
};

const tovideo = {
  name: 'tovideo',
  aliases: ['tomp4'],
  category: 'sticker',
  description: 'Convierte un sticker animado en vídeo MP4.',
  usage: '#tovideo (responde a un sticker)',
  cooldown: 5000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw Object.assign(new Error('Responde a un sticker animado.'), { code: 'USAGE' });
    if (media.type === 'video') {
      await ctx.sendMedia({ buffer: media.buffer, type: 'video', mimetype: media.mimetype || 'video/mp4', fileName: 'video.mp4' });
      return;
    }
    if (media.type !== 'sticker') throw Object.assign(new Error('El archivo no es un sticker.'), { code: 'USAGE' });
    const video = await ffmpeg.stickerToVideo(media.buffer);
    await ctx.sendMedia({ buffer: video, type: 'video', mimetype: 'video/mp4', fileName: 'sticker.mp4' });
  }
};

const togif = {
  name: 'togif',
  aliases: ['togifsticker'],
  category: 'sticker',
  description: 'Convierte un sticker animado o vídeo en GIF.',
  usage: '#togif (responde a un sticker/vídeo)',
  cooldown: 5000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw Object.assign(new Error('Responde a un sticker animado o vídeo.'), { code: 'USAGE' });
    if (media.type === 'image') throw Object.assign(new Error('Una imagen fija no se puede convertir a GIF animado.'), { code: 'USAGE' });
    let buffer = media.buffer;
    if (media.type === 'sticker') {
      buffer = await ffmpeg.stickerToVideo(media.buffer);
    } else if (media.type !== 'video') {
      throw Object.assign(new Error('El archivo debe ser un sticker animado o un vídeo.'), { code: 'USAGE' });
    }
    // WhatsApp reproduce los GIF como vídeo MP4 con gifPlayback; enviar image/gif
    // hace que el archivo se muestre estático o se rechace.
    await ctx.sock.sendMessage(
      ctx.chatJid,
      {
        video: buffer,
        mimetype: 'video/mp4',
        fileName: 'sticker.mp4',
        gifPlayback: true
      },
      { quoted: ctx.message }
    );
  }
};

const tomp3 = {
  name: 'tomp3',
  aliases: ['tomp3audio'],
  category: 'sticker',
  description: 'Extrae el audio de un vídeo o audio a MP3.',
  usage: '#tomp3 (responde a un audio/vídeo)',
  cooldown: 6000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw Object.assign(new Error('Responde a un audio o vídeo.'), { code: 'USAGE' });
    if (!['audio', 'video'].includes(media.type)) throw Object.assign(new Error('El archivo no tiene audio.'), { code: 'USAGE' });
    const buffer = await ffmpeg.mediaToMp3(media.buffer, mediaExtension(media));
    await ctx.sendMedia({ buffer, type: 'audio', mimetype: 'audio/mpeg', fileName: 'audio.mp3' }, '🎧 Audio extraído');
  }
};

function textOrQuoted(ctx) {
  return (ctx.argsText || '').trim() || (ctx.quotedText || '').trim();
}

const wm = {
  name: 'wm',
  aliases: ['marca', 'watermark'],
  category: 'sticker',
  description: 'Añade una marca de agua de texto a imagen o vídeo.',
  usage: '#wm <texto> (responde a una imagen/vídeo)',
  cooldown: 5000,
  async execute(ctx) {
    const text = textOrQuoted(ctx);
    if (!text) throw Object.assign(new Error('Escribe el texto de la marca de agua.'), { code: 'USAGE' });
    const draw = ffmpeg.drawTextFilter(text.slice(0, 80), {
      size: 36,
      color: 'white@0.85',
      x: 'w-text_w-24',
      y: 'h-text_h-24'
    });
    await applyFilter(ctx, draw);
  }
};

const attp = {
  name: 'attp',
  aliases: ['attpsticker'],
  category: 'sticker',
  description: 'Crea un sticker animado con texto.',
  usage: '#attp <texto>',
  cooldown: 5000,
  async execute(ctx) {
    const text = textOrQuoted(ctx);
    if (!text) throw Object.assign(new Error('Escribe el texto del sticker.'), { code: 'USAGE' });
    await withTyping(ctx);
    const buffer = await ffmpeg.textSticker(text.slice(0, 60), { animated: true });
    await sendSticker(ctx, buffer);
  }
};

const ttp = {
  name: 'ttp',
  aliases: ['textsticker'],
  category: 'sticker',
  description: 'Crea un sticker estático con texto.',
  usage: '#ttp <texto>',
  cooldown: 5000,
  async execute(ctx) {
    const text = textOrQuoted(ctx);
    if (!text) throw Object.assign(new Error('Escribe el texto del sticker.'), { code: 'USAGE' });
    await withTyping(ctx);
    const buffer = await ffmpeg.textSticker(text.slice(0, 60), { animated: false });
    await sendSticker(ctx, buffer);
  }
};

function emojiCode(emoji) {
  return [...String(emoji || '')]
    .map((character) => character.codePointAt(0).toString(16))
    .filter((code) => code !== 'fe0f')
    .join('-');
}

async function emojiPng(emoji) {
  const code = emojiCode(emoji);
  if (!code) throw new Error('Emoji inválido.');
  const urls = [
    `https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/72x72/${code}.png`,
    `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${code}.png`,
    `https://twemoji.maxcdn.com/v/latest/72x72/${code}.png`
  ];
  let lastError = null;
  for (const url of urls) {
    try {
      const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
      return Buffer.from(response.data);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`No encontré el emoji ${emoji}: ${lastError ? lastError.message : 'desconocido'}`);
}

const emojimix = {
  name: 'emojimix',
  aliases: ['mixemoji'],
  category: 'sticker',
  description: 'Combina dos emojis en un sticker.',
  usage: '#emojimix 😀 😎',
  cooldown: 5000,
  async execute(ctx) {
    const [left, right] = ctx.args;
    if (!left || !right) throw Object.assign(new Error('Escribe dos emojis separados por espacio.'), { code: 'USAGE' });
    const [a, b] = await Promise.all([emojiPng(left), emojiPng(right)]);
    const fileA = ffmpeg.writeTemp(a, 'png');
    const fileB = ffmpeg.writeTemp(b, 'png');
    const output = ffmpeg.tempPath('png');
    try {
      await ffmpeg.run([
        '-i',
        fileA,
        '-i',
        fileB,
        '-filter_complex',
        'hstack=inputs=2,scale=512:256:flags=lanczos,pad=512:512:256:128:color=0x00000000',
        '-frames:v',
        '1',
        output
      ]);
      const combined = fs.readFileSync(output);
      const stickerBuffer = await ffmpeg.imageToSticker(combined, 'png');
      await sendSticker(ctx, stickerBuffer);
    } finally {
      ffmpeg.cleanup(fileA, fileB, output);
    }
  }
};

const take = {
  name: 'take',
  aliases: ['steal'],
  category: 'sticker',
  description: 'Cambia el nombre y autor de un sticker.',
  usage: '#take [pack | autor] (responde a un sticker)',
  cooldown: 3000,
  async execute(ctx) {
    const media = await ctx.downloadMedia();
    if (!media) throw Object.assign(new Error('Responde a un sticker.'), { code: 'USAGE' });
    let stickerBuffer = media.buffer;
    if (media.type !== 'sticker') {
      stickerBuffer = await ffmpeg.convertToSticker({
        buffer: media.buffer,
        isVideo: media.type === 'video',
        extension: mediaExtension(media)
      });
    }
    const text = (ctx.argsText || '').trim();
    const [packname, author] = text.includes('|')
      ? text.split('|').map((part) => part.trim())
      : [text || config.sticker.packname, config.sticker.author];
    const output = await ffmpeg.applyStickerMetadata(stickerBuffer, packname.slice(0, 40), author.slice(0, 40));
    await sendSticker(ctx, output);
  }
};

const smeme = {
  name: 'smeme',
  aliases: ['meme'],
  category: 'sticker',
  description: 'Añade texto superior e inferior a una imagen o sticker.',
  usage: '#smeme texto arriba | texto abajo',
  cooldown: 5000,
  async execute(ctx) {
    const raw = textOrQuoted(ctx);
    if (!raw) throw Object.assign(new Error('Escribe el texto del meme.'), { code: 'USAGE' });
    const [top, bottom] = raw.includes('|')
      ? raw.split('|').map((part) => part.trim())
      : [raw, ''];
    const filters = [];
    if (top) {
      filters.push(
        ffmpeg.drawTextFilter(top.slice(0, 50), {
          size: 38,
          color: 'white',
          x: '(w-text_w)/2',
          y: '24'
        })
      );
    }
    if (bottom) {
      filters.push(
        ffmpeg.drawTextFilter(bottom.slice(0, 50), {
          size: 38,
          color: 'white',
          x: '(w-text_w)/2',
          y: 'h-text_h-24'
        })
      );
    }
    await applyFilter(ctx, filters.join(','));
  }
};

const circle = {
  name: 'circle',
  aliases: ['circular'],
  category: 'sticker',
  description: 'Recorta una imagen o sticker en círculo.',
  usage: '#circle (responde a una imagen/sticker)',
  cooldown: 5000,
  async execute(ctx) {
    const filter = [
      'scale=512:512:force_original_aspect_ratio=decrease',
      'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
      'format=rgba',
      "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte((X-256)*(X-256)+(Y-256)*(Y-256),256*256),255,0)'"
    ].join(',');
    await applyFilter(ctx, filter);
  }
};

const crop = {
  name: 'crop',
  aliases: ['recortar'],
  category: 'sticker',
  description: 'Recorta una imagen o vídeo al centro en cuadrado.',
  usage: '#crop (responde a una imagen/vídeo)',
  cooldown: 5000,
  async execute(ctx) {
    await applyFilter(ctx, 'crop=min(iw\\,ih):min(iw\\,ih)');
  }
};

const removebg = {
  name: 'removebg',
  aliases: ['sinfondo'],
  category: 'sticker',
  description: 'Quita el fondo de una imagen con la API de remove.bg.',
  usage: '#removebg (responde a una imagen)',
  cooldown: 10000,
  async execute(ctx) {
    if (!config.media.removeBgKey) {
      throw Object.assign(
        new Error('Falta REMOVEBG_API_KEY en .env. No se puede quitar el fondo sin una API configurada.'),
        { code: 'REMOVEBG_NOT_CONFIGURED' }
      );
    }
    const media = await ctx.downloadMedia();
    if (!media || !['image', 'sticker'].includes(media.type)) {
      throw Object.assign(new Error('Responde a una imagen.'), { code: 'USAGE' });
    }
    const buffer = media.type === 'sticker' ? await ffmpeg.stickerToImage(media.buffer) : media.buffer;
    const form = new FormData();
    form.append('image_file', new Blob([buffer], { type: 'image/png' }), 'imagen.png');
    form.append('size', 'auto');
    const response = await fetch('https://api.remove.bg/v1.0/removebg', {
      method: 'POST',
      headers: { 'X-Api-Key': config.media.removeBgKey },
      body: form
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`remove.bg respondió ${response.status}: ${detail.slice(0, 200)}`);
    }
    const result = Buffer.from(await response.arrayBuffer());
    await ctx.sendMedia({ buffer: result, type: 'image', mimetype: 'image/png', fileName: 'sinfondo.png' }, '🪄 Fondo eliminado');
  }
};

const blur = {
  name: 'blur',
  aliases: ['desenfoque'],
  category: 'sticker',
  description: 'Aplica desenfoque a imagen o vídeo.',
  usage: '#blur (responde a una imagen/vídeo)',
  cooldown: 5000,
  async execute(ctx) {
    await applyFilter(ctx, 'boxblur=12:2');
  }
};

async function textEffect(ctx, label, filter) {
  const media = await editableMedia(ctx);
  const draw = ffmpeg.drawTextFilter(label, {
    size: label === 'WANTED' ? 78 : 58,
    color: 'white',
    border: 'black',
    x: '(w-text_w)/2',
    y: label === 'WASTED' ? 'h/2-text_h/2' : '24'
  });
  await withTyping(ctx);
  const result = await ffmpeg.renderEffect(media.buffer, {
    extension: media.extension,
    filter: `${filter},${draw}`,
    isVideo: media.isVideo
  });
  if (media.isVideo) {
    await ctx.sendMedia({ buffer: result.buffer, type: 'video', mimetype: 'video/mp4', fileName: 'efecto.mp4' });
  } else {
    await ctx.sendMedia({ buffer: result.buffer, type: 'image', mimetype: 'image/png', fileName: 'efecto.png' });
  }
}

const wanted = {
  name: 'wanted',
  aliases: ['buscado'],
  category: 'sticker',
  description: 'Crea un póster estilo WANTED.',
  usage: '#wanted (responde a una imagen/sticker)',
  cooldown: 6000,
  async execute(ctx) {
    await textEffect(ctx, 'WANTED', 'eq=saturation=0.25:contrast=1.25,colorchannelmixer=rr=0.8:gg=0.55:bb=0.25');
  }
};

const triggered = {
  name: 'triggered',
  aliases: ['disparado'],
  category: 'sticker',
  description: 'Aplica un efecto exagerado estilo triggered.',
  usage: '#triggered (responde a una imagen/vídeo)',
  cooldown: 6000,
  async execute(ctx) {
    await textEffect(ctx, 'TRIGGERED', 'eq=contrast=1.5:saturation=1.4,noise=alls=22:allf=t,scale=iw*1.06:ih*1.06,crop=iw/1.06:ih/1.06');
  }
};

const jail = {
  name: 'jail',
  aliases: ['carcel', 'cárcel'],
  category: 'sticker',
  description: 'Añade barras de prisión a una imagen o vídeo.',
  usage: '#jail (responde a una imagen/vídeo)',
  cooldown: 6000,
  async execute(ctx) {
    await applyFilter(ctx, 'drawgrid=width=64:height=512:thickness=9:color=black@0.75');
  }
};

const gay = {
  name: 'gay',
  aliases: ['arcoiris'],
  category: 'sticker',
  description: 'Aplica un efecto de colores arcoíris.',
  usage: '#gay (responde a una imagen/vídeo)',
  cooldown: 6000,
  async execute(ctx) {
    await applyFilter(ctx, 'hue=H=2*PI*t:s=2');
  }
};

const wasted = {
  name: 'wasted',
  aliases: ['eliminado'],
  category: 'sticker',
  description: 'Aplica un efecto WASTED en blanco y negro.',
  usage: '#wasted (responde a una imagen/vídeo)',
  cooldown: 6000,
  async execute(ctx) {
    await textEffect(ctx, 'WASTED', 'hue=s=0,eq=contrast=1.35:brightness=-0.08');
  }
};

module.exports = [sticker, toimg, tovideo, togif, tomp3, wm, attp, ttp, emojimix, take, smeme, circle, crop, removebg, blur, wanted, triggered, jail, gay, wasted];
