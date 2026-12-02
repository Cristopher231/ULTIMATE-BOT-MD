'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, cleanup } = require('./helpers');
const { loadCommands } = require('../src/lib/commandRegistry');
const required = require('../scripts/required-commands');

test.before(setup);
test.after(cleanup);

test('el registro carga todos los comandos requeridos en su categoría', () => {
  const registry = loadCommands({ force: true });
  assert.ok(registry.commands.length >= 150, `Solo se cargaron ${registry.commands.length} comandos`);
  assert.ok(registry.aliases.size >= 200, `Solo hay ${registry.aliases.size} alias`);

  const missing = [];
  for (const [category, names] of Object.entries(required)) {
    for (const name of names) {
      const command = registry.get(name);
      if (!command) {
        missing.push(`${category}:${name} (no existe)`);
      } else if (command.category !== category) {
        missing.push(`${category}:${name} (categoría ${command.category})`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('cada comando tiene execute, nombre, uso y categoría válidos', () => {
  const registry = loadCommands();
  for (const command of registry.commands) {
    assert.equal(typeof command.execute, 'function', `${command.name} no tiene execute()`);
    assert.match(command.name, /^[a-z0-9_]+$/, `${command.name} tiene un nombre inválido`);
    assert.ok(command.category, `${command.name} no tiene categoría`);
    assert.ok(command.description, `${command.name} no tiene descripción`);
    assert.ok(command.usage, `${command.name} no tiene uso`);
    assert.ok(Array.isArray(command.aliases), `${command.name} no tiene lista de alias`);
  }
});

test('los alias resuelven al comando correcto y no se repiten', () => {
  const registry = loadCommands();
  for (const command of registry.commands) {
    for (const alias of command.aliases) {
      assert.equal(registry.get(alias).name, command.name, `El alias ${alias} no resuelve a ${command.name}`);
    }
  }

  // Comandos que deben ser accesibles por sus alias en mayúsculas/minúsculas.
  assert.equal(registry.get('cmdOn').name, 'cmdon');
  assert.equal(registry.get('cmdOf').name, 'cmdoff');
  assert.equal(registry.get('stiker').name, 'sticker');
  assert.equal(registry.get('chatgpt').category, 'ai');
});

test('los comandos de propietario y bromas están marcados como ownerOnly', () => {
  const registry = loadCommands();
  for (const category of ['owner', 'pranks']) {
    for (const command of registry.commands.filter((item) => item.category === category)) {
      assert.equal(command.ownerOnly || command.primaryOnly, true, `${command.name} debería ser de propietario`);
    }
  }
});

test('los comandos de owner son esenciales (no desactivables)', () => {
  const registry = loadCommands();
  assert.equal(registry.get('cmdmenu').essential, true);
  assert.equal(registry.get('cmdon').essential, true);
  assert.equal(registry.get('shutdown').essential, true);
});
