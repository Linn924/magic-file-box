import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import electron from 'electron';

const electronExe = electron as unknown as string;

await build({
  tsconfig: 'tsconfig.electron.json',
  entryPoints: ['tests/directOpen.entry.ts'],
  outfile: '.test-build/direct-open.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', '../electron-dist/main.cjs'],
});

const runRoot = path.resolve(`work/test-profiles/direct-open-${process.pid}`);
const textFixture = path.resolve('work/fixtures/text.txt');
const jsonFixture = path.resolve('work/fixtures/data.json');
const missingFixture = path.resolve('work/fixtures/missing-direct-open.txt');
assert.ok(existsSync(textFixture) && existsSync(jsonFixture), 'Missing test fixtures');

function writePrefs(profileDir: string, openHomeAction: 'keep' | 'tray' | 'ask') {
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(
    path.join(profileDir, 'preferences.json'),
    JSON.stringify(
      {
        theme: 'light',
        closeAction: 'quit',
        openHomeAction,
        multiFileMode: 'windows',
        defaultZoom: 100,
        maximizePreview: false,
        checkUpdatesOnStart: false,
        printEntry: 'all',
        notificationDuration: 'always',
      },
      null,
      2,
    ),
    'utf8',
  );
}

async function runCase(
  caseName: string,
  openHomeAction: 'keep' | 'tray' | 'ask',
  fileArgs: string[],
  onLocked?: (profileDir: string) => void,
) {
  const profileDir = path.join(runRoot, caseName);
  writePrefs(profileDir, openHomeAction);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      electronExe,
      ['.test-build/direct-open.cjs', '--case', caseName, `--user-data-dir=${profileDir}`, ...fileArgs],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    let lockedHandled = false;
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error(`directOpen case "${caseName}" timed out.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, 25_000);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
      if (!lockedHandled && stdout.includes('__DIRECT_OPEN_LOCKED__') && onLocked) {
        lockedHandled = true;
        onLocked(profileDir);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + String(chunk)).slice(-8000);
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`directOpen case "${caseName}" exited with ${code}.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
        return;
      }
      resolve();
    });
  });
  console.log(`PASS directOpen: ${caseName}`);
}

try {
  await runCase('tray-ok', 'tray', [textFixture]);
  await runCase('tray-settings', 'tray', [textFixture]);
  await runCase('tray-all-failed', 'tray', [missingFixture]);
  await runCase('keep', 'keep', [textFixture]);
  await runCase('ask', 'ask', [textFixture]);
  await runCase('second-instance-host', 'tray', [textFixture], (profileDir) => {
    const second = spawn(
      electronExe,
      ['.test-build/direct-open.cjs', '--case', 'second-instance-client', `--user-data-dir=${profileDir}`, jsonFixture],
      { stdio: 'ignore' },
    );
    second.unref();
  });
} finally {
  try {
    rmSync(runRoot, { recursive: true, force: true });
  } catch {}
}
