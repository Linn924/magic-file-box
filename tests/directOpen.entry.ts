import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import { trayMenu } from './trayMenuDriver';

for (const flag of ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows']) {
  app.commandLine.appendSwitch(flag);
}
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const caseName = parseArg('--case') ?? '';
const userData = parseArg('--user-data-dir');
if (userData) {
  mkdirSync(userData, { recursive: true });
  app.setPath('userData', userData);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn: () => boolean | Promise<boolean>, label: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await pause(40);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function evalWin<T = unknown>(win: BrowserWindow, script: string): Promise<T> {
  return (await win.webContents.executeJavaScript(script, true)) as T;
}

const createdRoles: Array<'preview' | 'home'> = [];
app.on('browser-window-created', (_e, win) => {
  win.webContents.setBackgroundThrottling(false);
  const index = createdRoles.length;
  createdRoles.push('home');
  win.webContents.once('did-start-navigation', (_ev, url) => {
    createdRoles[index] = url.includes('preview=1') ? 'preview' : 'home';
  });
});

let prompts = 0;
if (caseName === 'ask') {
  dialog.showMessageBox = (async (...args: unknown[]) => {
    const options = args.at(-1) as Electron.MessageBoxOptions;
    assert.equal(options.title, '打开文件后的主页');
    prompts++;
    return { response: 0, checkboxChecked: true };
  }) as typeof dialog.showMessageBox;
}

const program = require('../electron-dist/main.cjs') as typeof import('../electron/main');
if (caseName === 'second-instance-host') {
  console.log('__DIRECT_OPEN_LOCKED__');
}

function previewWindows() {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.webContents.getURL().includes('preview=1'));
}

function homeWindows() {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !w.webContents.getURL().includes('preview=1'));
}

async function waitPreviewReady(win: BrowserWindow, expectError = false) {
  await waitFor(
    () =>
      evalWin<boolean>(
        win,
        expectError
          ? "document.querySelector('.preview-body')?.dataset.loadPhase==='error' && !!document.querySelector('.error')"
          : "document.querySelector('.preview-body')?.dataset.loadPhase==='ready'",
      ),
    expectError ? 'preview error phase' : 'preview ready phase',
  );
}

async function waitHomeReady(win: BrowserWindow) {
  await waitFor(
    () =>
      evalWin<boolean>(
        win,
        "!!document.querySelector('.dropzone') && !document.querySelector('#startup-status')",
      ),
    'home dropzone ready',
  );
}

function clickTrayItem(label: string) {
  const menu = trayMenu();
  assert.ok(menu, `Expected tray menu before clicking "${label}"`);
  const item = menu.items.find((i) => i.label === label);
  assert.ok(item, `Missing tray menu item "${label}"`);
  item.click();
}

void (async () => {
  if (caseName === 'second-instance-client') {
    await program.ready;
    return;
  }

  await program.ready;

  if (caseName === 'tray-ok') {
    assert.equal(homeWindows().length, 0, 'Home window must not be created in tray mode');
    const previews = previewWindows();
    assert.equal(previews.length, 1, 'Expected 1 preview window');
    assert.equal(createdRoles[0], 'preview');
    await waitPreviewReady(previews[0]);
    assert.ok(trayMenu(), 'Tray menu must be created');

    previews[0].close();
    await waitFor(() => BrowserWindow.getAllWindows().length === 0, 'preview closed');
    await pause(250);
    assert.equal(BrowserWindow.getAllWindows().length, 0, 'App must remain alive in tray with 0 windows');

    clickTrayItem('显示窗口');
    await waitFor(() => homeWindows().length === 1, 'lazy home created from tray');
    const home = homeWindows()[0];
    await waitHomeReady(home);
    assert.equal(home.isVisible(), true, 'Home window must be visible after tray show');

    clickTrayItem('退出软件');
  } else if (caseName === 'tray-settings') {
    assert.equal(homeWindows().length, 0, 'Home window must not be created in tray mode');
    const previews = previewWindows();
    assert.equal(previews.length, 1);
    await waitPreviewReady(previews[0]);
    assert.ok(trayMenu(), 'Tray menu must be created');

    clickTrayItem('设置');
    await waitFor(() => homeWindows().length === 1, 'lazy home created for tray settings');
    const home = homeWindows()[0];
    await waitHomeReady(home);
    await waitFor(
      () => evalWin<boolean>(home, "!!document.querySelector('.settings-panel')"),
      'settings panel open from tray',
    );
    assert.equal(home.isVisible(), true);

    clickTrayItem('退出软件');
  } else if (caseName === 'tray-all-failed') {
    const previews = previewWindows();
    assert.equal(previews.length, 1, 'Expected error preview window');
    await waitPreviewReady(previews[0], true);
    await waitFor(() => homeWindows().length === 1, 'fallback home created when all startup files fail');
    const home = homeWindows()[0];
    await waitHomeReady(home);
    assert.equal(home.isVisible(), true, 'Fallback home must be visible');
    assert.equal(trayMenu(), undefined, 'Tray must not be created on all-failed startup batch');
    app.quit();
  } else if (caseName === 'keep') {
    await waitFor(() => previewWindows().length === 1 && homeWindows().length === 1, 'preview and home created');
    assert.equal(createdRoles[0], 'preview', 'Preview window must be created before Home');
    assert.equal(createdRoles[1], 'home', 'Home window must be created after Preview');
    await waitPreviewReady(previewWindows()[0]);
    await waitHomeReady(homeWindows()[0]);
    app.quit();
  } else if (caseName === 'ask') {
    await waitFor(() => prompts === 1, 'open-home ask prompt once');
    assert.equal(createdRoles[0], 'preview', 'Preview window must be created before Home');
    await waitPreviewReady(previewWindows()[0]);
    const homes = homeWindows();
    assert.equal(homes.length, 1);
    assert.equal(homes[0].isVisible(), false, 'Home must be hidden to tray after choosing tray');
    assert.ok(trayMenu(), 'Tray must exist after choosing tray');
    assert.equal(program.settings.get().openHomeAction, 'tray', 'Choice must persist');
    const saved = JSON.parse(readFileSync(path.join(app.getPath('userData'), 'preferences.json'), 'utf8'));
    assert.equal(saved.openHomeAction, 'tray');
    clickTrayItem('退出软件');
  } else if (caseName === 'second-instance-host') {
    await waitFor(() => previewWindows().length === 2, 'both startup and second-instance previews created');
    assert.equal(homeWindows().length, 0, 'Home must not be created in tray mode');
    const previews = previewWindows();
    for (const w of previews) await waitPreviewReady(w);
    const names = await Promise.all(
      previews.map((w) => evalWin<string>(w, "document.querySelector('.tab.active .tab-name')?.textContent?.trim() || ''")),
    );
    assert.ok(names.includes('text.txt'), `Expected text.txt tab, got ${JSON.stringify(names)}`);
    assert.ok(names.includes('data.json'), `Expected data.json tab, got ${JSON.stringify(names)}`);
    assert.ok(trayMenu(), 'Tray must exist');
    clickTrayItem('退出软件');
  } else {
    throw new Error(`Unknown directOpen case: ${caseName}`);
  }
})().catch((err) => {
  console.error(err);
  app.exit(1);
});
