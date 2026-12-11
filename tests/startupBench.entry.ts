import { app, BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';

const nowEpoch = () => performance.timeOrigin + performance.now();
const entryEpochMs = nowEpoch();

function flagValue(prefix: string): string | undefined {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

type BenchMode = 'home' | 'open-file' | 'second-instance-host' | 'second-instance-client';
const mode = (flagValue('--bench-mode=') ?? 'home') as BenchMode;
const originEpochMs = Number(flagValue('--bench-origin=') ?? entryEpochMs);
const appRoot = flagValue('--bench-app-root=');

// Keep measurement independent of other desktop windows covering the benchmark.
// This is a test-only policy, shared by baseline and candidate runs.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

interface WindowTiming {
  role: 'home' | 'preview';
  windowCreatedEpoch: number;
  windowShowCallEpoch?: number;
  readyToShowEpoch?: number;
  domReadyEpoch?: number;
  firstPaintEpoch?: number;
  firstContentfulPaintEpoch?: number;
  firstObservedAnimationFrameEpoch?: number;
  interactiveEpoch?: number;
  interactivePaintEpoch?: number;
  previewReadyEpoch?: number;
  previewPaintEpoch?: number;
  errorText?: string;
}

interface RendererObserveResult {
  firstPaintEpoch?: number;
  firstContentfulPaintEpoch?: number;
  firstObservedAnimationFrameEpoch?: number;
  readyEpoch: number;
  readyPaintEpoch: number;
  errorText?: string;
}

let whenReadyEpoch: number | undefined;
let mainModuleLoadedEpoch: number | undefined;
let secondInstanceReceivedEpoch: number | undefined;
let hostSettled = false;

const windowRecords: WindowTiming[] = [];
const windowPromises = new Map<number, Promise<WindowTiming>>();
const previewWaiters: Array<(timing: WindowTiming) => void> = [];

function emit(tag: string, payload?: unknown) {
  const line = payload === undefined ? tag : `${tag}${JSON.stringify(payload)}`;
  process.stdout.write(`${line}\n`);
}

function sampleMemory() {
  const metrics = app.getAppMetrics();
  const byType: Record<string, number> = {};
  let totalKiB = 0;
  for (const item of metrics) {
    const kiB = item.memory.workingSetSize;
    totalKiB += kiB;
    byType[item.type] = (byType[item.type] ?? 0) + kiB;
  }
  const byTypeMiB: Record<string, number> = {};
  for (const [k, v] of Object.entries(byType)) {
    byTypeMiB[k] = Number((v / 1024).toFixed(1));
  }
  const proc = process.memoryUsage();
  return {
    workingSetMiB: Number((totalKiB / 1024).toFixed(1)),
    workingSetByTypeMiB: byTypeMiB,
    processCount: metrics.length,
    mainRssMiB: Number((proc.rss / 1024 / 1024).toFixed(1)),
    mainHeapUsedMiB: Number((proc.heapUsed / 1024 / 1024).toFixed(1)),
  };
}

function buildObserverScript(role: 'home' | 'preview'): string {
  return `(() => new Promise((resolve) => {
    const toEpoch = (t) => performance.timeOrigin + t;
    let firstPaintEpoch;
    let firstContentfulPaintEpoch;
    let firstObservedAnimationFrameEpoch;

    const recordPaintEntries = (entries) => {
      for (const entry of entries) {
        if (entry.name === 'first-paint' && firstPaintEpoch === undefined) {
          firstPaintEpoch = toEpoch(entry.startTime);
        } else if (entry.name === 'first-contentful-paint' && firstContentfulPaintEpoch === undefined) {
          firstContentfulPaintEpoch = toEpoch(entry.startTime);
        }
      }
    };

    try {
      recordPaintEntries(performance.getEntriesByType('paint'));
    } catch {}

    let paintObserver;
    try {
      paintObserver = new PerformanceObserver((list) => {
        recordPaintEntries(list.getEntries());
      });
      paintObserver.observe({ type: 'paint', buffered: true });
    } catch {}

    const waitFirstAnimationFrame = () => {
      if (firstObservedAnimationFrameEpoch !== undefined) return;
      if (document.visibilityState === 'visible') {
        requestAnimationFrame(() => {
          if (firstObservedAnimationFrameEpoch === undefined) {
            firstObservedAnimationFrameEpoch = performance.timeOrigin + performance.now();
          }
        });
      } else {
        const onVis = () => {
          if (document.visibilityState === 'visible') {
            document.removeEventListener('visibilitychange', onVis);
            requestAnimationFrame(() => {
              if (firstObservedAnimationFrameEpoch === undefined) {
                firstObservedAnimationFrameEpoch = performance.timeOrigin + performance.now();
              }
            });
          }
        };
        document.addEventListener('visibilitychange', onVis);
      }
    };
    waitFirstAnimationFrame();

    let settled = false;
    let observer;
    const finish = (readyEpoch, errorText) => {
      if (settled) return;
      settled = true;
      observer?.disconnect();
      requestAnimationFrame(() => {
        const readyPaintEpoch = performance.timeOrigin + performance.now();
        const respond = () => {
          paintObserver?.disconnect();
          resolve({
            firstPaintEpoch,
            firstContentfulPaintEpoch,
            firstObservedAnimationFrameEpoch,
            readyEpoch,
            readyPaintEpoch,
            errorText,
          });
        };
        if (firstPaintEpoch !== undefined && firstContentfulPaintEpoch !== undefined) {
          respond();
        } else {
          setTimeout(respond, 200);
        }
      });
    };

    const checkCondition = () => {
      if (${JSON.stringify(role)} === 'home') {
        const startup = document.querySelector('#startup-status');
        const dropzone = document.querySelector('.dropzone');
        const appEl = document.getElementById('app');
        if (!startup && dropzone && appEl && getComputedStyle(appEl).visibility === 'visible') {
          finish(performance.timeOrigin + performance.now(), undefined);
          return true;
        }
        return false;
      }
      const body = document.querySelector('.preview-body');
      const phase = body?.getAttribute('data-load-phase');
      if (phase === 'ready') {
        finish(performance.timeOrigin + performance.now(), undefined);
        return true;
      }
      if (phase === 'error') {
        const err = body?.querySelector('.error p')?.textContent?.trim() || 'preview load error';
        finish(performance.timeOrigin + performance.now(), err);
        return true;
      }
      return false;
    };

    if (!checkCondition()) {
      const target = document.documentElement;
      observer = new MutationObserver(() => {
        checkCondition();
      });
      observer.observe(target, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-load-phase', 'style', 'class', 'data-home-startup'],
      });
    }
  }))()`;
}

if (mode !== 'second-instance-client') {
  app.whenReady().then(() => {
    whenReadyEpoch = nowEpoch();
  });

  app.on('second-instance', () => {
    secondInstanceReceivedEpoch = nowEpoch();
  });

  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    const wcId = win.webContents.id;
    const record: WindowTiming = {
      role: 'home',
      windowCreatedEpoch: nowEpoch(),
    };
    windowRecords.push(record);

    win.once('show', () => {
      record.windowShowCallEpoch = nowEpoch();
    });
    win.once('ready-to-show', () => {
      record.readyToShowEpoch = nowEpoch();
    });

    const promise = new Promise<WindowTiming>((resolve, reject) => {
      win.webContents.once('dom-ready', () => {
        if (win.isDestroyed()) return;
        record.domReadyEpoch = nowEpoch();
        const url = win.webContents.getURL();
        const role: 'home' | 'preview' = url.includes('preview=1') ? 'preview' : 'home';
        record.role = role;
        win.webContents
          .executeJavaScript(buildObserverScript(role), true)
          .then((res: RendererObserveResult) => {
            record.firstPaintEpoch = res.firstPaintEpoch;
            record.firstContentfulPaintEpoch = res.firstContentfulPaintEpoch;
            record.firstObservedAnimationFrameEpoch = res.firstObservedAnimationFrameEpoch;
            if (role === 'home') {
              record.interactiveEpoch = res.readyEpoch;
              record.interactivePaintEpoch = res.readyPaintEpoch;
            } else {
              record.previewReadyEpoch = res.readyEpoch;
              record.previewPaintEpoch = res.readyPaintEpoch;
            }
            if (res.errorText) {
              record.errorText = res.errorText;
            }
            resolve(record);
            if (mode === 'second-instance-host' && hostSettled && role === 'preview' && !win.isDestroyed()) {
              const waiter = previewWaiters.shift();
              if (waiter) {
                waiter(record);
              } else {
                const mem = sampleMemory();
                emit('__STARTUP_BENCH_PREVIEW__', {
                  secondInstanceReceivedEpoch,
                  ...record,
                  ...mem,
                });
                win.once('closed', () => emit('__STARTUP_BENCH_PREVIEW_CLOSED__'));
                setImmediate(() => {
                  if (!win.isDestroyed()) program.closePreview(win);
                  else emit('__STARTUP_BENCH_PREVIEW_CLOSED__');
                });
              }
            }
          })
          .catch(reject);
      });
    });

    windowPromises.set(wcId, promise);
    win.once('closed', () => {
      windowPromises.delete(wcId);
    });
  });
}

const watchdogMs = mode === 'second-instance-host' ? 180_000 : 30_000;
const watchdog = setTimeout(() => {
  emit('__STARTUP_BENCH_ERROR__', { mode, error: `Benchmark watchdog timeout after ${watchdogMs}ms` });
  app.exit(1);
}, watchdogMs);
watchdog.unref();

process.on('uncaughtException', (err) => {
  emit('__STARTUP_BENCH_ERROR__', { mode, error: String(err?.stack || err) });
  app.exit(1);
});
process.on('unhandledRejection', (err) => {
  emit('__STARTUP_BENCH_ERROR__', { mode, error: String(err) });
  app.exit(1);
});

const program = require(appRoot ? path.join(appRoot, 'electron-dist/main.cjs') : '../electron-dist/main.cjs') as typeof import('../electron/main');
mainModuleLoadedEpoch = nowEpoch();

async function waitForRole(role: 'home' | 'preview'): Promise<WindowTiming> {
  const existing = windowRecords.find((r) => r.role === role && (role === 'home' ? r.interactiveEpoch !== undefined : r.previewReadyEpoch !== undefined));
  if (existing) return existing;

  return await new Promise<WindowTiming>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      app.removeListener('browser-window-created', listener);
      reject(new Error(`Timed out waiting for ${role} window`));
    }, 25_000);

    const attach = (p: Promise<WindowTiming>) => {
      void p.then((res) => {
        if (!settled && res.role === role) {
          settled = true;
          clearTimeout(timer);
          app.removeListener('browser-window-created', listener);
          resolve(res);
        }
      }, (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          app.removeListener('browser-window-created', listener);
          reject(err);
        }
      });
    };

    for (const [, p] of windowPromises) attach(p);

    const listener = (_e: Electron.Event, win: BrowserWindow) => {
      const p = windowPromises.get(win.webContents.id);
      if (p) attach(p);
    };
    app.on('browser-window-created', listener);
  });
}

if (mode === 'second-instance-client') {
  void program.ready.then((home) => {
    if (home) {
      emit('__STARTUP_BENCH_ERROR__', { mode, error: 'second-instance-client unexpectedly acquired single-instance lock' });
      app.exit(1);
    }
  });
} else {
  void program.ready.then(async () => {
    if (mode === 'home') {
      const homeTiming = await waitForRole('home');
      const mem = sampleMemory();
      emit('__STARTUP_BENCH__', {
        mode,
        originEpochMs,
        entryEpochMs,
        mainModuleLoadedEpoch,
        whenReadyEpoch,
        window: homeTiming,
        ...mem,
      });
      clearTimeout(watchdog);
      app.quit();
    } else if (mode === 'open-file') {
      const previewTiming = await waitForRole('preview');
      if (previewTiming.errorText) {
        throw new Error(`Preview failed: ${previewTiming.errorText}`);
      }
      const homeTiming = windowRecords.find((r) => r.role === 'home');
      const mem = sampleMemory();
      emit('__STARTUP_BENCH__', {
        mode,
        originEpochMs,
        entryEpochMs,
        mainModuleLoadedEpoch,
        whenReadyEpoch,
        window: previewTiming,
        homeWindow: homeTiming,
        ...mem,
      });
      clearTimeout(watchdog);
      app.quit();
    } else if (mode === 'second-instance-host') {
      await waitForRole('home');
      hostSettled = true;
      emit('__STARTUP_BENCH_HOST_READY__');

      const quitFlag = path.join(app.getPath('userData'), 'bench-quit.flag');
      const poll = setInterval(() => {
        if (!existsSync(quitFlag)) return;
        clearInterval(poll);
        clearTimeout(watchdog);
        app.quit();
      }, 50);
      poll.unref();
    }
  }).catch((err) => {
    emit('__STARTUP_BENCH_ERROR__', { mode, error: String(err?.stack || err) });
    app.exit(1);
  });
}
