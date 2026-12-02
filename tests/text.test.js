'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('./helpers');
const {
  parseCommand,
  replaceCommandName,
  normalizeAnswer,
  extractText,
  getMediaType,
  sanitizeFileName
} = require('../src/utils/text');
const {
  parseAmount,
  parseDuration,
  parseGroupJid,
  extractGroupJid,
  isValidPrefix,
  isYoutubeUrl,
  isTikTokUrl,
  isSpotifyUrl
} = require('../src/utils/validate');

test.after(cleanup);

const PREFIXES = ['.', '#', '!', '/'];

test('parseCommand reconoce todos los prefijos y separa argumentos', () => {
  for (const prefix of PREFIXES) {
    const parsed = parseCommand(`${prefix}ping`, PREFIXES);
    assert.equal(parsed.usedPrefix, prefix);
    assert.equal(parsed.name, 'ping');
    assert.equal(parsed.argsText, '');
  }

  const withArgs = parseCommand('#play  never gonna give you up', PREFIXES);
  assert.equal(withArgs.name, 'play');
  assert.equal(withArgs.argsText, 'never gonna give you up');
  assert.deepEqual(withArgs.args, ['never', 'gonna', 'give', 'you', 'up']);

  assert.equal(parseCommand('texto sin prefijo', PREFIXES), null);
  assert.equal(parseCommand('', PREFIXES), null);
  assert.equal(parseCommand('#', PREFIXES).name, '');
});

test('parseCommand prioriza el prefijo más largo', () => {
  const parsed = parseCommand('!!ping hola', ['!', '!!']);
  assert.equal(parsed.usedPrefix, '!!');
  assert.equal(parsed.name, 'ping');
  assert.equal(parsed.argsText, 'hola');

  const replaced = replaceCommandName('!ping 123', ['!'], 'pong');
  assert.equal(replaced, '!pong 123');
});

test('normalizeAnswer distingue negativos y tolera acentos y decimales', () => {
  assert.notEqual(normalizeAnswer('-7'), normalizeAnswer('7'));
  assert.equal(normalizeAnswer('−7'), normalizeAnswer('-7'));
  assert.equal(normalizeAnswer('-7,0'), normalizeAnswer('-7'));
  assert.equal(normalizeAnswer(' 7.0 '), normalizeAnswer('7'));
  assert.equal(normalizeAnswer('Júpiter'), 'jupiter');
  assert.equal(normalizeAnswer('dióxido de carbono'), normalizeAnswer('dioxido de carbono'));
  assert.equal(normalizeAnswer('Piedra Papel o Tijera'), 'piedra papel o tijera');
  assert.equal(normalizeAnswer(null), '');
});

test('parseAmount entiende k/m y respeta límites', () => {
  assert.equal(parseAmount('1500'), 1500);
  assert.equal(parseAmount('1,500'), 1500);
  assert.equal(parseAmount('2k'), 2000);
  assert.equal(parseAmount('1.5k'), 1500);
  assert.equal(parseAmount('1m'), 1_000_000);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount('2000000000'), null);
  assert.equal(parseDuration('15'), 15);
  assert.equal(parseDuration('0'), null);
  assert.equal(parseDuration('500'), null);
});

test('los JIDs de grupo se extraen solo con el formato correcto', () => {
  assert.equal(parseGroupJid('120000000000@g.us'), '120000000000@g.us');
  assert.equal(parseGroupJid('hola'), '');
  assert.equal(extractGroupJid(['hola', '120000000000@g.us', 'otro']), '120000000000@g.us');
  assert.equal(extractGroupJid(['hola', 'mundo']), '');
});

test('validación de prefijos y URLs de plataformas', () => {
  assert.equal(isValidPrefix('#'), true);
  assert.equal(isValidPrefix('##'), true);
  assert.equal(isValidPrefix(''), false);
  assert.equal(isValidPrefix(' '), false);
  assert.equal(isValidPrefix('1'), false);
  assert.equal(isYoutubeUrl('https://youtu.be/dQw4w9WgXcQ'), true);
  assert.equal(isYoutubeUrl('https://example.com/video'), false);
  assert.equal(isTikTokUrl('https://www.tiktok.com/@user/video/1'), true);
  assert.equal(isSpotifyUrl('https://open.spotify.com/track/abc'), true);
});

test('extractText y getMediaType leen mensajes envueltos', () => {
  assert.equal(extractText({ conversation: 'hola' }), 'hola');
  assert.equal(extractText({ extendedTextMessage: { text: 'mundo' } }), 'mundo');
  assert.equal(
    extractText({ ephemeralMessage: { message: { conversation: 'efímero' } } }),
    'efímero'
  );
  assert.equal(
    extractText({ viewOnceMessageV2: { message: { imageMessage: { caption: 'foto' } } } }),
    'foto'
  );
  assert.equal(getMediaType({ imageMessage: {} }), 'image');
  assert.equal(getMediaType({ videoMessage: {} }), 'video');
  assert.equal(getMediaType({ conversation: 'hola' }), null);
});

test('sanitizeFileName elimina caracteres peligrosos', () => {
  assert.equal(sanitizeFileName('mi/archivo:malo?.png'), 'mi_archivo_malo_.png');
  assert.equal(sanitizeFileName('   ', 'respaldo'), 'respaldo');
});
