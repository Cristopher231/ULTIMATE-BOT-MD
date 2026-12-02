'use strict';

const axios = require('axios');
const config = require('../config');

class AIError extends Error {
  constructor(message, code = 'AI_ERROR', status = null) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    this.status = status;
  }
}

function hasOpenAI() {
  return Boolean(config.ai.openaiKey);
}

function hasGemini() {
  return Boolean(config.ai.geminiKey);
}

function hasCopilot() {
  return Boolean(config.ai.githubToken);
}

function hasBlackbox() {
  return Boolean(config.ai.blackboxKey && config.ai.blackboxBaseUrl);
}

function hasOpenRouter() {
  return Boolean(config.ai.openrouterKey);
}

function defaultProvider() {
  if (hasOpenAI()) return 'openai';
  if (hasGemini()) return 'gemini';
  if (hasOpenRouter()) return 'openrouter';
  if (hasCopilot()) return 'copilot';
  if (hasBlackbox()) return 'blackbox';
  return '';
}

function ensureProvider(provider) {
  const selected = provider === 'default' || !provider ? defaultProvider() : provider;
  if (!selected) {
    throw new AIError(
      'No hay ningún proveedor de IA configurado. Añade OPENAI_API_KEY o GEMINI_API_KEY en .env.',
      'AI_NOT_CONFIGURED'
    );
  }
  if (selected === 'openai' && !hasOpenAI()) throw new AIError('Falta OPENAI_API_KEY en .env.', 'AI_NOT_CONFIGURED');
  if (selected === 'gemini' && !hasGemini()) throw new AIError('Falta GEMINI_API_KEY en .env.', 'AI_NOT_CONFIGURED');
  if (selected === 'copilot' && !hasCopilot()) throw new AIError('Falta GITHUB_TOKEN en .env.', 'AI_NOT_CONFIGURED');
  if (selected === 'blackbox' && !hasBlackbox()) {
    throw new AIError('Falta BLACKBOX_API_KEY y BLACKBOX_BASE_URL en .env.', 'AI_NOT_CONFIGURED');
  }
  if (selected === 'openrouter' && !hasOpenRouter()) {
    throw new AIError('Falta OPENROUTER_API_KEY en .env.', 'AI_NOT_CONFIGURED');
  }
  return selected;
}

function providerStatus() {
  return [
    { id: 'openai', configured: hasOpenAI() },
    { id: 'gemini', configured: hasGemini() },
    { id: 'copilot', configured: hasCopilot() },
    { id: 'blackbox', configured: hasBlackbox() },
    { id: 'openrouter', configured: hasOpenRouter() }
  ];
}

function apiError(error, provider) {
  const status = error.response && error.response.status;
  const data = error.response && error.response.data;
  let detail = '';
  if (data && typeof data === 'object') {
    detail = data.error?.message || data.message || data.error || '';
  } else if (typeof data === 'string') {
    detail = data.slice(0, 300);
  }
  return new AIError(
    `${provider} respondió con error${status ? ` ${status}` : ''}${detail ? `: ${detail}` : ''}`,
    'AI_PROVIDER_ERROR',
    status || null
  );
}

async function openAICompatible({ baseUrl, apiKey, model, messages, maxTokens = 900, headers = {} }) {
  try {
    const response = await axios.post(
      `${baseUrl}/chat/completions`,
      {
        model,
        messages,
        max_tokens: maxTokens,
        temperature: 0.7
      },
      {
        timeout: 90000,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...headers
        },
        validateStatus: (status) => status >= 200 && status < 300
      }
    );
    const content = response.data?.choices?.[0]?.message?.content;
    if (!content) throw new AIError('El proveedor no devolvió texto.', 'AI_EMPTY');
    return String(content).trim();
  } catch (error) {
    if (error instanceof AIError) throw error;
    throw apiError(error, 'El proveedor de IA');
  }
}

async function generateWithGemini({ messages, maxTokens = 900 }) {
  const system = messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n');
  const contents = messages
    .filter((message) => message.role !== 'system')
    .map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }]
    }));

  try {
    const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.ai.geminiModel)}:generateContent`,
      {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents,
        generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7 }
      },
      {
        timeout: 90000,
        params: { key: config.ai.geminiKey },
        headers: { 'Content-Type': 'application/json' },
        validateStatus: (status) => status >= 200 && status < 300
      }
    );
    const parts = response.data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((part) => part.text || '').join('') : '';
    if (!text.trim()) throw new AIError('Gemini no devolvió texto.', 'AI_EMPTY');
    return text.trim();
  } catch (error) {
    if (error instanceof AIError) throw error;
    throw apiError(error, 'Gemini');
  }
}

async function generateText(prompt, { provider = 'default', system = null, maxTokens = 900 } = {}) {
  const value = String(prompt || '').trim();
  if (!value) throw new AIError('El texto está vacío.', 'AI_INPUT');
  if (value.length > config.maxAiInput) {
    throw new AIError(`El texto supera el límite de ${config.maxAiInput} caracteres.`, 'AI_INPUT');
  }

  const selected = ensureProvider(provider);
  const messages = [
    ...(system ? [{ role: 'system', content: system }] : []),
    { role: 'user', content: value }
  ];

  if (selected === 'openai') {
    return openAICompatible({
      baseUrl: config.ai.openaiBaseUrl,
      apiKey: config.ai.openaiKey,
      model: config.ai.openaiModel,
      messages,
      maxTokens
    });
  }
  if (selected === 'gemini') return generateWithGemini({ messages, maxTokens });
  if (selected === 'copilot') {
    return openAICompatible({
      baseUrl: config.ai.copilotBaseUrl,
      apiKey: config.ai.githubToken,
      model: config.ai.copilotModel,
      messages,
      maxTokens
    });
  }
  if (selected === 'blackbox') {
    return openAICompatible({
      baseUrl: config.ai.blackboxBaseUrl,
      apiKey: config.ai.blackboxKey,
      model: config.ai.blackboxModel,
      messages,
      maxTokens
    });
  }
  if (selected === 'openrouter') {
    return openAICompatible({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: config.ai.openrouterKey,
      model: config.ai.openrouterModel,
      messages,
      maxTokens,
      headers: { 'HTTP-Referer': config.repoUrl, 'X-Title': 'ULTIMATE-MD' }
    });
  }

  throw new AIError('Proveedor de IA no soportado.', 'AI_PROVIDER');
}

async function generateImage(prompt, { provider = 'openai' } = {}) {
  const value = String(prompt || '').trim();
  if (!value) throw new AIError('La descripción de la imagen está vacía.', 'AI_INPUT');
  if (value.length > config.maxAiInput) throw new AIError('La descripción es demasiado larga.', 'AI_INPUT');
  if (provider !== 'openai' || !hasOpenAI()) {
    throw new AIError('La generación de imágenes requiere OPENAI_API_KEY en .env.', 'AI_NOT_CONFIGURED');
  }

  try {
    const response = await axios.post(
      `${config.ai.openaiBaseUrl}/images/generations`,
      {
        model: config.ai.imageModel,
        prompt: value,
        n: 1,
        size: '1024x1024',
        response_format: 'b64_json'
      },
      {
        timeout: 120000,
        headers: {
          Authorization: `Bearer ${config.ai.openaiKey}`,
          'Content-Type': 'application/json'
        },
        validateStatus: (status) => status >= 200 && status < 300
      }
    );
    const item = response.data?.data?.[0];
    if (!item) throw new AIError('El proveedor no devolvió una imagen.', 'AI_EMPTY');
    if (item.b64_json) return { buffer: Buffer.from(item.b64_json, 'base64'), mimetype: 'image/png' };
    if (item.url) {
      const image = await axios.get(item.url, { responseType: 'arraybuffer', timeout: 60000, maxContentLength: 20 * 1024 * 1024 });
      return { buffer: Buffer.from(image.data), mimetype: image.headers['content-type'] || 'image/png' };
    }
    throw new AIError('La respuesta de imagen no contiene datos.', 'AI_EMPTY');
  } catch (error) {
    if (error instanceof AIError) throw error;
    throw apiError(error, 'OpenAI Images');
  }
}

module.exports = {
  AIError,
  hasOpenAI,
  hasGemini,
  hasCopilot,
  hasBlackbox,
  hasOpenRouter,
  defaultProvider,
  providerStatus,
  ensureProvider,
  generateText,
  generateImage
};
