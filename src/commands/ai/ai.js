'use strict';

const ai = require('../../services/ai');
const { withTyping, requestText, sendChunks } = require('../../lib/commandHelpers');

function usageError(message) {
  return Object.assign(new Error(message), { code: 'USAGE' });
}

function requirePrompt(ctx, instruction) {
  const text = requestText(ctx);
  if (!text) throw usageError(instruction);
  return text;
}

async function textCommand(ctx, { provider = 'default', system = null, prompt, maxTokens = 900 }) {
  await withTyping(ctx);
  const answer = await ai.generateText(prompt, { provider, system, maxTokens });
  await sendChunks(ctx, answer);
}

function askCommand(name, aliases, description, { provider = 'default', system = null, intro = '' } = {}) {
  return {
    name,
    aliases,
    category: 'ai',
    description,
    usage: `#${name} <mensaje>`,
    cooldown: 3000,
    async execute(ctx) {
      const prompt = requirePrompt(
        ctx,
        `Escribe tu mensaje para ${name.toUpperCase()}. Ejemplo: ${ctx.usedPrefix}${name} Explícame la fotosíntesis.`
      );
      await textCommand(ctx, {
        provider,
        system:
          system ||
          'Eres un asistente útil del bot ULTIMATE-MD. Responde en español, de forma clara, honesta y sin inventar datos. Si no sabes algo, dilo.',
        prompt: intro ? `${intro}\n\n${prompt}` : prompt
      });
    }
  };
}

const gpt = askCommand('gpt', ['openai'], 'Pregunta a un proveedor de IA configurado (OpenAI por defecto).');
const ia = askCommand('ia', ['asistente'], 'Pregunta a la IA por defecto configurada.');
const chatgpt = askCommand('chatgpt', ['chat'], 'Alias de GPT con el proveedor por defecto.');

const gemini = askCommand('gemini', ['googleai'], 'Pregunta a Google Gemini.', { provider: 'gemini' });
const mc = askCommand('mc', ['MC'], 'Pregunta a Google Gemini con rotación de llaves.', { provider: 'gemini' });
const gbot = askCommand('gbot', ['GBot'], 'Pregunta a Google Gemini con rotación de llaves.', { provider: 'gemini' });

const copilot = askCommand('copilot', ['githubai'], 'Pregunta a GitHub Models (comando copilot).', { provider: 'copilot' });

const blackbox = askCommand('blackbox', ['bb'], 'Pregunta a un proveedor compatible con Blackbox configurado.', {
  provider: 'blackbox'
});

async function generateImageCommand(ctx) {
  const prompt = requirePrompt(
    ctx,
    `Describe la imagen que quieres generar. Ejemplo: ${ctx.usedPrefix}dalle un gato astronauta en Marte.`
  );
  await withTyping(ctx);
  const image = await ai.generateImage(prompt);
  await ctx.sendMedia(
    {
      buffer: image.buffer,
      type: 'image',
      mimetype: image.mimetype || 'image/png',
      fileName: 'imagen-ia.png'
    },
    `🎨 *IMAGEN GENERADA*\n\n▸ Prompt: ${prompt.slice(0, 500)}`
  );
}

const dalle = {
  name: 'dalle',
  aliases: ['dall-e'],
  category: 'ai',
  description: 'Genera una imagen con la API de imágenes configurada.',
  usage: '#dalle <descripción>',
  cooldown: 15000,
  execute: generateImageCommand
};

const imagine = {
  name: 'imagine',
  aliases: ['imagina'],
  category: 'ai',
  description: 'Alias para generar imágenes con IA.',
  usage: '#imagine <descripción>',
  cooldown: 15000,
  execute: generateImageCommand
};

const resumir = {
  name: 'resumir',
  aliases: ['resume', 'summary'],
  category: 'ai',
  description: 'Resume un texto con la IA configurada.',
  usage: '#resumir <texto> (o responde a un texto)',
  cooldown: 4000,
  async execute(ctx) {
    const text = requirePrompt(ctx, 'Escribe o responde al texto que quieres resumir.');
    await textCommand(ctx, {
      system:
        'Resume el texto en español. Extrae las ideas principales, conserva datos y nombres relevantes, y no inventes información. Usa viñetas si ayuda.',
      prompt: text
    });
  }
};

const traducir = {
  name: 'traducir',
  aliases: ['translate', 'traduccion'],
  category: 'ai',
  description: 'Traduce un texto a otro idioma con la IA configurada.',
  usage: '#traducir <idioma> <texto>',
  cooldown: 4000,
  async execute(ctx) {
    const raw = requirePrompt(
      ctx,
      `Escribe el idioma y el texto. Ejemplo: ${ctx.usedPrefix}traducir inglés Hola, ¿cómo estás?`
    );
    const match = /^([^\s]+)\s+([\s\S]+)$/.exec(raw);
    const language = match ? match[1] : 'inglés';
    const text = match ? match[2] : raw;
    await textCommand(ctx, {
      system:
        'Eres un traductor profesional. Traduce fielmente el texto al idioma solicitado. Devuelve solo la traducción, sin explicaciones ni texto adicional. Si el idioma no es claro, indícalo.',
      prompt: `Idioma de destino: ${language}\n\nTexto:\n${text}`
    });
  }
};

const corregir = {
  name: 'corregir',
  aliases: ['corrige', 'ortografia'],
  category: 'ai',
  description: 'Corrige la ortografía y gramática de un texto.',
  usage: '#corregir <texto>',
  cooldown: 4000,
  async execute(ctx) {
    const text = requirePrompt(ctx, 'Escribe o responde al texto que quieres corregir.');
    await textCommand(ctx, {
      system:
        'Corrige la ortografía, gramática y puntuación en español. Devuelve el texto corregido y, debajo, una lista breve de cambios importantes. No cambies el significado.',
      prompt: text
    });
  }
};

const codigo = {
  name: 'codigo',
  aliases: ['code', 'programar'],
  category: 'ai',
  description: 'Pide ayuda para escribir o explicar código.',
  usage: '#codigo <petición>',
  cooldown: 5000,
  async execute(ctx) {
    const prompt = requirePrompt(
      ctx,
      `Describe lo que necesitas programar. Ejemplo: ${ctx.usedPrefix}codigo función en JavaScript que valide un correo.`
    );
    await textCommand(ctx, {
      system:
        'Eres un ingeniero de software senior. Responde en español con código completo y ejecutable, explica los supuestos y menciona dependencias. No inventes APIs. Si falta información, pide lo necesario.',
      prompt,
      maxTokens: 1200
    });
  }
};

module.exports = [gpt, ia, chatgpt, gemini, mc, gbot, copilot, blackbox, dalle, imagine, resumir, traducir, corregir, codigo];
