'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, cleanup, database } = require('./helpers');
const settings = require('../src/database/settings');
const owners = require('../src/database/owners');
const users = require('../src/database/users');
const economy = require('../src/database/economy');
const moderation = require('../src/database/moderation');
const pranks = require('../src/database/pranks');
const stats = require('../src/database/stats');

test.before(setup);
test.after(cleanup);

const jid = (number) => `${number}@s.whatsapp.net`;

test('las migraciones crean todas las tablas principales', () => {
  for (const table of [
    'users',
    'owners',
    'settings',
    'groups',
    'economy',
    'inventory',
    'transactions',
    'blocked_users',
    'warnings',
    'mutes',
    'special_tags',
    'pranks',
    'cooldowns',
    'stats',
    'command_history'
  ]) {
    assert.equal(database.tableExists(table), true, `Falta la tabla ${table}`);
  }
});

test('los ajustes tienen valores por defecto y el prefijo se puede cambiar', () => {
  assert.equal(settings.getActivePrefix(), require('../src/config').defaultPrefix);
  assert.ok(settings.getBotName());
  settings.setActivePrefix('!');
  assert.equal(settings.getActivePrefix(), '!');
  settings.setActivePrefix(require('../src/config').defaultPrefix);
  assert.equal(settings.isMaintenance(), false);
  settings.setMaintenance(true);
  assert.equal(settings.isMaintenance(), true);
  settings.setMaintenance(false);
});

test('el propietario principal es único y los secundarios se pueden quitar', () => {
  const primary = jid('5211111111111');
  const secondary = jid('5222222222222');

  const created = owners.ensurePrimaryOwner(primary, 'Principal');
  assert.equal(created.jid, primary);
  const again = owners.ensurePrimaryOwner(jid('5233333333333'));
  assert.equal(again.jid, created.jid, 'ensurePrimaryOwner no debe reemplazar al principal');
  assert.equal(again.is_primary, true);

  owners.addOwner([secondary], { name: 'Secundario', addedBy: primary });
  assert.equal(owners.isOwnerJids([secondary]), true);

  assert.throws(
    () => owners.addOwner([jid('5244444444444')], { isPrimary: true }),
    /Ya existe un propietario principal/
  );

  assert.deepEqual(owners.removeOwner([primary]), { removed: false, reason: 'primary' });
  const removed = owners.removeOwner([secondary]);
  assert.equal(removed.removed, true);
  assert.equal(owners.isOwnerJids([secondary]), false);
});

test('los usuarios se crean y se reconocen por JID alternativo', () => {
  const main = jid('5255555555555');
  const alt = 'abc123@lid';
  users.touchUser([main, alt], 'Usuario de prueba');
  assert.equal(users.isRegistered([main]), false);
  users.registerUser([main], 'Usuario de prueba');
  assert.equal(users.isRegistered([alt]), true, 'El registro debe reconocerse por JID alternativo');
  assert.equal(users.findUserByJids([alt]).jid, main);
});

test('la economía crea cuentas, cobra comisiones y respeta saldos', () => {
  const alice = jid('5266666666666');
  const bob = jid('5277777777777');

  assert.equal(economy.ensureAccount([alice]).coins, 0);
  economy.addCoins([alice], 1000, 'test');
  assert.equal(economy.getAccount([alice]).coins, 1000);

  const transfer = economy.transferCoins([alice], [bob], 200);
  assert.equal(transfer.ok, true);
  assert.equal(transfer.fee, 4);
  assert.equal(transfer.net, 196);
  assert.equal(economy.getAccount([alice]).coins, 800);
  assert.equal(economy.getAccount([bob]).coins, 196);

  assert.equal(economy.transferCoins([alice], [bob], 100000).reason, 'insufficient');

  assert.equal(economy.depositCoins([alice], 100).ok, true);
  assert.equal(economy.getAccount([alice]).coins, 700);
  assert.equal(economy.getAccount([alice]).bank, 100);
  assert.equal(economy.withdrawCoins([alice], 50).ok, true);
  assert.equal(economy.getAccount([alice]).coins, 750);
  assert.equal(economy.getAccount([alice]).bank, 50);
  assert.equal(economy.debitCoins([alice], 100000).reason, 'insufficient');

  const bet = economy.placeBet([alice], 100, 2, 'test-bet');
  assert.equal(bet.ok, true);
  assert.equal(economy.getAccount([alice]).coins, 850);

  const bought = economy.buyItem([alice], 'pocion', 1);
  assert.equal(bought.ok, true);
  assert.equal(economy.getAccount([alice]).coins, 250);
  assert.equal(economy.listInventory([alice])[0].quantity, 1);

  const sold = economy.sellItem([alice], 'pocion', 1);
  assert.equal(sold.ok, true);
  assert.equal(sold.price, 300);
  assert.equal(economy.getAccount([alice]).coins, 550);
  assert.equal(economy.listInventory([alice]).length, 0);
});

test('la experiencia, el nivel y los cooldowns funcionan', () => {
  const carol = jid('5288888888888');
  const first = economy.addXp([carol], 250);
  assert.equal(first.account.level, 2);
  assert.equal(first.levelUp, true);

  const claim = economy.claimLevel([carol]);
  assert.equal(claim.ok, true);
  assert.equal(claim.reward, 400);
  assert.equal(economy.claimLevel([carol]).reason, 'already');

  const cooldown = economy.takeCooldown([carol], 'last_daily', 60_000);
  assert.equal(cooldown.ok, true);
  const again = economy.takeCooldown([carol], 'last_daily', 60_000);
  assert.equal(again.ok, false);
  assert.ok(again.remaining > 0);

  assert.throws(() => economy.takeCooldown([carol], 'campo_inventado', 1000), /Campo de cooldown no permitido/);
});

test('la moderación bloquea, advierte, silencia y etiqueta usuarios', () => {
  const dave = jid('5299999999999');
  moderation.blockUser([dave], { kind: 'ban', reason: 'prueba' });
  assert.ok(moderation.isBlocked([dave]));
  assert.equal(moderation.unblockUser([dave]).removed, true);
  assert.equal(moderation.isBlocked([dave]), null);

  moderation.addWarning({ groupJid: 'grupo@g.us', userJids: [dave], reason: 'Motivo', warnedBy: 'owner' });
  assert.equal(moderation.countWarnings('grupo@g.us', [dave]), 1);
  moderation.clearWarnings('grupo@g.us', [dave]);
  assert.equal(moderation.countWarnings('grupo@g.us', [dave]), 0);

  moderation.muteUser({
    groupJid: 'grupo@g.us',
    userJids: [dave],
    until: Date.now() + 60_000,
    mutedBy: 'owner',
    reason: 'prueba'
  });
  assert.ok(moderation.getMute('grupo@g.us', [dave]));
  assert.equal(moderation.unmuteUser('grupo@g.us', [dave]), true);
  assert.equal(moderation.getMute('grupo@g.us', [dave]), null);

  moderation.addSpecialTag({ userJids: [dave], reason: 'prueba', addedBy: 'owner' });
  assert.equal(moderation.getSpecialTag(['otro@s.whatsapp.net']), null);
  assert.ok(moderation.getSpecialTag([dave]));
  assert.equal(moderation.removeSpecialTag([dave]), true);
  assert.equal(moderation.getSpecialTag([dave]), null);
});

test('las bromas persisten, respetan el grupo y caducan', () => {
  const target = jid('5210000000000');
  const group = '120000000000@g.us';

  const prank = pranks.createPrank({
    type: 'eco',
    targetJids: [target],
    groupJid: group,
    durationMs: 60_000,
    data: { text: 'eco de prueba' },
    createdBy: 'owner@s.whatsapp.net'
  });
  assert.equal(prank.active, true);
  assert.equal(pranks.findActive('eco', [target], group).id, prank.id);
  assert.equal(pranks.findActive('eco', [target], 'otro@g.us'), null);
  assert.equal(pranks.deactivatePrank({ type: 'eco', targetJids: [target], groupJid: group }), 1);
  assert.equal(pranks.findActive('eco', [target], group), null);

  const expired = pranks.createPrank({
    type: 'fantasma',
    targetJids: [target],
    durationMs: 0
  });
  assert.equal(expired.active, true);
  assert.equal(pranks.findActive('fantasma', [target]), null, 'Una broma sin duración debe caducar de inmediato');
  assert.ok(pranks.countActive() >= 0);
});

test('las estadísticas registran comandos e incrementos', () => {
  const before = stats.getStats().commandsTotal;
  stats.recordCommand({
    userJid: jid('5211111111111'),
    groupJid: null,
    command: 'ping',
    args: '',
    success: true
  });
  assert.equal(stats.getStats().commandsTotal, before + 1);
  stats.increment('test_counter', 3);
  const counter = database
    .getDb()
    .prepare("SELECT value FROM stats WHERE key = 'test_counter'")
    .get();
  assert.equal(Number(counter.value), 3);
});
