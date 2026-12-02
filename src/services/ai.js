'use strict';

const axios = require('axios');
const config = require('../config');

const DEFAULT_GEMINI_KEYS = [
  'AQ.Ab8RN6IiEQQzNnSPU5ujFRQdaZRZ9pcEy5WXhs2NSthsmWTRPg',
  'AQ.Ab8RN6KtjRyEE4BZFIzF-mch_vToQ8mH1VKL63JxSKzXzkQudw',
  'AQ.Ab8RN6JML7r_QQRsMvJZ9fYQfS2kDftD9U1kmBGfM6kKYx1OXQ',
  'AQ.Ab8RN6LAOygT5svcg600XWCS0dCTTGyN_1hYeOf53dViWqeEWQ'
];

const FALLBACK_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.0-flash'
];

let geminiKeyCursor = 0;

class AIError extends Error {
  constructor(message, code = 'AI_ERROR', status = null) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    this.status = status;
  }
}

function getGeminiKeys() {
  const candidates = [];

  if (Array.isArray(config.ai?.geminiKeys)) {
    candidates.push(...config.ai.geminiKeys);
  } else if (typeof config.ai?.geminiKeys === 'string') {
    candidates.push(...config.ai.geminiKeys.split(','));
  }

  if (typeof config.ai?.geminiKey === 'string') {
    candidates.push(...config.ai.geminiKey.split(','));
  }

  if (typeof process.env.GEMINI_API_KEYS === 'string') {
    candidates.push(...process.env.GEMINI_API_KEYS.split(','));
  }

  if (typeof process.env.GEMINI_API_KEY === 'string') {
    candidates.push(...process.env.GEMINI_API_KEY.split(','));
  }

  candidates.push(...DEFAULT_GEMINI_KEYS);

  const cleaned = candidates
    .map((key) => String(key || '').trim())
    .filter((key) => key && !key.includes('TU_LLAVE') && !key.includes('AQUI_VA_TU_KEY'));

  return [...new Set(cleaned)];
}

function getGeminiModels() {
  const models = [config.ai?.geminiModel, ...FALLBACK_GEMINI_MODELS]
    .map((m) => String(m || '').trim())
    .filter(Boolean);

  return [...new Set(models)];
}

function hasOpenAI() {
  return Boolean(config.ai?.openaiKey);
}

function hasGemini() {
  return getGeminiKeys().length > 0;
}

function hasCopilot() {
  return Boolean(config.ai?.githubToken);
}

function hasBlackbox() {
  return Boolean(config.ai?.blackboxKey && config.ai?.blackboxBaseUrl);
}

function hasOpenRouter() {
  return Boolean(config.ai?.openrouterKey);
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

async function requestGeminiWithKey({ apiKey, model, system, contents, maxTokens }) {
  const response = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents,
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7 }
    },
    {
      timeout: 90000,
      params: { key: apiKey },
      headers: { 'Content-Type': 'application/json' },
      validateStatus: (status) => status >= 200 && status < 300
    }
  );

  const parts = response.data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts) ? parts.map((part) => part.text || '').join('') : '';
  if (!text.trim()) {
    throw new AIError('Gemini no devolvió texto.', 'AI_EMPTY');
  }
  return text.trim();
}

async function generateWithGemini({ messages, maxTokens = 900 }) {
  const keys = getGeminiKeys();
  if (!keys.length) {
    throw new AIError('No hay API keys de Gemini configuradas.', 'AI_NOT_CONFIGURED');
  }

  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n');

  const contents = messages
    .filter((message) => message.role !== 'system')
    .map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }]
    }));

  const models = getGeminiModels();
  const startIndex = geminiKeyCursor % keys.length;
  let lastError = null;

  for (let offset = 0; offset < keys.length; offset++) {
    const keyIndex = (startIndex + offset) % keys.length;
    const apiKey = keys[keyIndex];

    for (const model of models) {
      try {
        const text = await requestGeminiWithKey({
          apiKey,
          model,
          system,
          contents,
          maxTokens
        });

        geminiKeyCursor = (keyIndex + 1) % keys.length;
        return text;
      } catch (error) {
        const err = error instanceof AIError ? error : apiError(error, 'Gemini');
        lastError = err;
      }
    }
  }

  geminiKeyCursor = (startIndex + 1) % keys.length;
  throw lastError || new AIError('Todas las API keys de Gemini fallaron.', 'AI_PROVIDER_ERROR');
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
      baseUrl: config.ai.openrouterBaseUrl || 'https://openrouter.ai/api/v1',
      apiKey: config.ai.openrouterKey,
      model: config.ai.openrouterModel,
      messages,
      maxTokens,
      headers: { 'HTTP-Referer': config.repoUrl, 'X-Title': 'ULTIMATE-MD' }
    });
  }

  throw new AIError(`Proveedor de IA no soportado: ${selected}`, 'AI_PROVIDER_ERROR');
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
  getGeminiKeys,
  getGeminiModels,
  hasOpenAI,
  hasGemini,
  hasCopilot,
  hasBlackbox,
  hasOpenRouter,
  defaultProvider,
  ensureProvider,
  providerStatus,
  generateText,
  generateImage
};
