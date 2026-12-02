'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const config = require('../config');

const execFileAsync = promisify(execFile);

async function git(args, { timeout = 120000 } = {}) {
  try {
    const result = await execFileAsync('git', args, {
      cwd: config.rootDir,
      timeout,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true
    });
    return { stdout: String(result.stdout || '').trim(), stderr: String(result.stderr || '').trim() };
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || '').trim();
    throw new Error(detail || `git ${args.join(' ')} falló.`);
  }
}

async function runNpm(args) {
  const program = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = await execFileAsync(program, args, {
    cwd: config.rootDir,
    timeout: 600000,
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true
  });
  return { stdout: String(result.stdout || '').trim(), stderr: String(result.stderr || '').trim() };
}

async function updateFromGit() {
  if (!fs.existsSync(path.join(config.rootDir, '.git'))) {
    throw new Error('Esta instalación no es un repositorio Git. Clona el proyecto desde GitHub para usar #update.');
  }

  const status = await git(['status', '--porcelain']);
  if (status.stdout) {
    throw new Error('Hay cambios locales sin confirmar. Haz commit o guárdalos antes de actualizar.');
  }

  const remote = config.updateRemote || 'origin';
  const remoteUrl = await git(['remote', 'get-url', remote]);
  if (!remoteUrl.stdout) throw new Error(`El remoto ${remote} no está configurado.`);

  const branch = (await git(['branch', '--show-current'])).stdout;
  if (!branch) throw new Error('No se pudo detectar la rama actual.');

  const oldCommit = (await git(['rev-parse', 'HEAD'])).stdout;
  const output = [];
  output.push(`Remoto: ${remoteUrl.stdout}`);
  output.push(`Rama: ${branch}`);
  output.push(`Commit actual: ${oldCommit.slice(0, 10)}`);

  await git(['fetch', remote, '--prune'], { timeout: 180000 });
  const remoteRef = `${remote}/${branch}`;
  const newCommit = (await git(['rev-parse', remoteRef])).stdout;
  if (newCommit === oldCommit) {
    return { ok: true, upToDate: true, oldCommit, newCommit, output };
  }

  output.push(`Commit remoto: ${newCommit.slice(0, 10)}`);
  let merged = false;

  try {
    await git(['merge', '--ff-only', remoteRef]);
    merged = true;
    output.push('Código actualizado con fast-forward.');

    const install = await runNpm(['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund']);
    output.push(install.stdout || 'Dependencias verificadas.');

    const check = await execFileAsync(process.execPath, [path.join(config.rootDir, 'scripts', 'check.js')], {
      cwd: config.rootDir,
      timeout: 180000,
      maxBuffer: 5 * 1024 * 1024,
      windowsHide: true
    });
    output.push(String(check.stdout || '').trim());
    output.push('Verificación completada. Reinicia con #restart para aplicar los cambios.');
    return { ok: true, upToDate: false, oldCommit, newCommit, output };
  } catch (error) {
    if (merged) {
      try {
        await git(['reset', '--hard', oldCommit]);
        await runNpm(['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund']);
        output.push(`ROLLBACK: se restauró ${oldCommit.slice(0, 10)}.`);
      } catch (rollbackError) {
        output.push(`ERROR DE ROLLBACK: ${rollbackError.message}`);
      }
    }
    throw new Error(`${error.message}\n${output.join('\n')}`);
  }
}

module.exports = { updateFromGit, git };
