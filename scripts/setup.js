#!/usr/bin/env node
'use strict';

const { runSetupWizard } = require('../src/config/setup');

const force = process.argv.includes('--force');

runSetupWizard({ force })
  .then((result) => {
    if (result) {
      console.log('✓ Configuración lista. Inicia el bot con: npm start');
    }
  })
  .catch((error) => {
    console.error(`✗ ${error.message}`);
    process.exitCode = 1;
  });
