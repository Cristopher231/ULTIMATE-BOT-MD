'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('./helpers');
const confirmation = require('../src/lib/confirmation');

test.after(cleanup);

const jid = (number) => `${number}@s.whatsapp.net`;

function makeCtx(number) {
  const replies = [];
  return {
    replies,
    ctx: {
      senderJid: jid(number),
      usedPrefix: '#',
      config: { defaultPrefix: '#' },
      async reply(text) {
        replies.push(text);
      }
    }
  };
}

test('la confirmación rechaza un código incorrecto y permite cancelar', async () => {
  const { ctx, replies } = makeCtx('5210000000001');
  let executed = 0;

  const { code } = await confirmation.request(ctx, 'Acción de prueba', async () => {
    executed += 1;
  });
  assert.equal(confirmation.hasPending(ctx), true);
  assert.match(replies[0], new RegExp(`#confirm ${code}`));

  const wrong = await confirmation.consume(ctx, '000000');
  assert.equal(wrong.ok, false);
  assert.equal(wrong.reason, 'wrong');
  assert.equal(executed, 0);
  assert.equal(confirmation.hasPending(ctx), true);

  const cancelled = await confirmation.consume(ctx, 'cancelar');
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.cancelled, true);
  assert.equal(executed, 0);
  assert.equal(confirmation.hasPending(ctx), false);
});

test('el código correcto ejecuta la acción una sola vez', async () => {
  const { ctx } = makeCtx('5210000000002');
  let executed = 0;

  const { code } = await confirmation.request(ctx, 'Acción única', async () => {
    executed += 1;
  });
  const result = await confirmation.consume(ctx, code);
  assert.equal(result.ok, true);
  assert.equal(result.executed, true);
  assert.equal(executed, 1);
  assert.equal(confirmation.hasPending(ctx), false);

  const again = await confirmation.consume(ctx, code);
  assert.equal(again.ok, false);
  assert.equal(again.reason, 'none');
  assert.equal(executed, 1);
});

test('un error en la acción confirmada se informa y consume la confirmación', async () => {
  const { ctx, replies } = makeCtx('5210000000003');
  const { code } = await confirmation.request(ctx, 'Acción fallida', async () => {
    throw new Error('fallo controlado');
  });

  const result = await confirmation.consume(ctx, code);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'failed');
  assert.equal(confirmation.hasPending(ctx), false);
  assert.ok(replies.some((text) => text.includes('fallo controlado')));
});

test('varias confirmaciones usan claves por remitente', async () => {
  const first = makeCtx('5210000000004');
  const second = makeCtx('5210000000005');
  const { code: firstCode } = await confirmation.request(first.ctx, 'Primera', async () => {});
  const { code: secondCode } = await confirmation.request(second.ctx, 'Segunda', async () => {});

  assert.equal((await confirmation.consume(first.ctx, firstCode)).ok, true);
  assert.equal(confirmation.hasPending(second.ctx), true);
  assert.equal((await confirmation.consume(second.ctx, secondCode)).ok, true);
});
