import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import electron from 'electron';

const electronExe = electron as unknown as string;

type ScenarioName =
  | 'home'
  | 'open-text'
  | 'open-pdf'
  | 'second-instance-text'
  | 'second-instance-pdf';

const ALL_SCENARIOS: ScenarioName[] = [
  'home',
  'open-text',
  'open-pdf',
  'second-instance-text',
  'second-instance-pdf',
];

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const runsArg = parseArg('--runs');
const runs = runsArg === undefined ? 7 : Number(runsArg);
if (!Number.isInteger(runs) || runs < 1) {
  throw new Error(`Invalid --runs value: ${runsArg}. Expected integer >= 1.`);
}
const label = (parseArg('--label') ?? 'baseline').replace(/[^a-zA-Z0-9._-]/g, '_');
const openHomeActionArg = parseArg('--open-home-action') ?? 'keep';
if (!['keep', 'tray', 'ask'].includes(openHomeActionArg)) {
  throw new Error(`Invalid --open-home-action value: ${openHomeActionArg}. Expected keep, tray, or ask.`);
}
const openHomeAction = openHomeActionArg as 'keep' | 'tray' | 'ask';
const scenariosArg = parseArg('--scenarios');
const scenarios: ScenarioName[] = scenariosArg
  ? (scenariosArg.split(',').map((s) => s.trim()) as ScenarioName[])
  : ALL_SCENARIOS;
for (const s of scenarios) {
  if (!ALL_SCENARIOS.includes(s)) {
    throw new Error(`Unknown scenario: ${s}. Supported: ${ALL_SCENARIOS.join(',')}`);
  }
}

const appRoot = path.resolve(parseArg('--app-root') ?? '.');
const appRootArgument = `--bench-app-root=${appRoot}`;
const mainBundle = path.join(appRoot, 'electron-dist/main.cjs');
const distIndex = path.join(appRoot, 'dist/index.html');
if (!existsSync(mainBundle) || !existsSync(distIndex)) {
  throw new Error('Missing build artifacts (electron-dist/main.cjs or dist/index.html). Run `npm run build` first.');
}

const textFixture = path.resolve('work/fixtures/text.txt');
const pdfFixture = path.resolve('work/fixtures/document.pdf');
if (!existsSync(textFixture) || !existsSync(pdfFixture)) {
  throw new Error('Missing fixtures (work/fixtures/text.txt or work/fixtures/document.pdf). Run `npm run test:fixtures` first.');
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const fixtureDigests = new Map<string, string>([
  [textFixture, sha256(textFixture)],
  [pdfFixture, sha256(pdfFixture)],
]);

const FIXED_PREFERENCES = {
  theme: 'light',
  closeAction: 'quit',
  openHomeAction,
  multiFileMode: 'windows',
  defaultZoom: 100,
  maximizePreview: false,
  checkUpdatesOnStart: false,
  printEntry: 'all',
  notificationDuration: 'always',
};

function createProfile(dir: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify(FIXED_PREFERENCES, null, 2), 'utf8');
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function delta(origin: number, target?: number): number | undefined {
  if (typeof target !== 'number' || !Number.isFinite(target)) return undefined;
  return round1(target - origin);
}

interface RawBenchEvent {
  mode: string;
  originEpochMs: number;
  entryEpochMs: number;
  mainModuleLoadedEpoch: number;
  whenReadyEpoch?: number;
  window: Record<string, any>;
  homeWindow?: Record<string, any>;
  workingSetMiB: number;
  workingSetByTypeMiB: Record<string, number>;
  processCount: number;
  mainRssMiB: number;
  mainHeapUsedMiB: number;
}

function runColdProcess(
  args: string[],
  profileDir: string,
): Promise<RawBenchEvent> {
  createProfile(profileDir);
  const origin = performance.timeOrigin + performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(
      electronExe,
      ['.test-build/startup-bench.cjs', appRootArgument, `--bench-origin=${origin}`, `--user-data-dir=${profileDir}`, ...args],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    let buf = '';
    let stderr = '';
    let result: RawBenchEvent | undefined;
    let errorMsg: string | undefined;

    child.stdout.on('data', (chunk) => {
      buf += String(chunk);
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('__STARTUP_BENCH__')) {
          result = JSON.parse(line.slice('__STARTUP_BENCH__'.length)) as RawBenchEvent;
        } else if (line.startsWith('__STARTUP_BENCH_ERROR__')) {
          errorMsg = line.slice('__STARTUP_BENCH_ERROR__'.length);
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + String(chunk)).slice(-8000);
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (errorMsg) {
        reject(new Error(`Electron benchmark error: ${errorMsg}\n${stderr}`));
        return;
      }
      if (code !== 0 || !result) {
        reject(new Error(`Electron exited with code ${code} without result.\n${stderr}`));
        return;
      }
      resolve(result);
    });
  });
}

function collectSampleMetrics(raw: RawBenchEvent, role: 'home' | 'preview') {
  const o = raw.originEpochMs;
  const w = raw.window;
  const metrics: Record<string, number | undefined> = {
    spawnToEntryMs: delta(o, raw.entryEpochMs),
    mainRequireMs: delta(raw.entryEpochMs, raw.mainModuleLoadedEpoch),
    entryToWhenReadyMs: delta(raw.entryEpochMs, raw.whenReadyEpoch),
    totalToWhenReadyMs: delta(o, raw.whenReadyEpoch),
    totalToWindowCreateMs: delta(o, w.windowCreatedEpoch),
    totalToShowCallMs: delta(o, w.windowShowCallEpoch),
    totalToReadyToShowMs: delta(o, w.readyToShowEpoch),
    totalToDomReadyMs: delta(o, w.domReadyEpoch),
    totalToFirstPaintMs: delta(o, w.firstPaintEpoch),
    totalToFirstContentfulPaintMs: delta(o, w.firstContentfulPaintEpoch),
    totalToFirstObservedAnimationFrameMs: delta(o, w.firstObservedAnimationFrameEpoch),
    showCallToFirstObservedAnimationFrameMs:
      typeof w.windowShowCallEpoch === 'number' && typeof w.firstObservedAnimationFrameEpoch === 'number'
        ? round1(w.firstObservedAnimationFrameEpoch - w.windowShowCallEpoch)
        : undefined,
    workingSetMiB: raw.workingSetMiB,
    mainRssMiB: raw.mainRssMiB,
    mainHeapUsedMiB: raw.mainHeapUsedMiB,
    processCount: raw.processCount,
  };
  if (role === 'home') {
    metrics.totalToInteractiveMs = delta(o, w.interactiveEpoch);
    metrics.totalToInteractivePaintMs = delta(o, w.interactivePaintEpoch);
    metrics.domReadyToInteractiveMs =
      typeof w.domReadyEpoch === 'number' && typeof w.interactiveEpoch === 'number'
        ? round1(w.interactiveEpoch - w.domReadyEpoch)
        : undefined;
  } else {
    metrics.totalToPreviewReadyMs = delta(o, w.previewReadyEpoch);
    metrics.totalToPreviewPaintMs = delta(o, w.previewPaintEpoch);
    metrics.domReadyToPreviewReadyMs =
      typeof w.domReadyEpoch === 'number' && typeof w.previewReadyEpoch === 'number'
        ? round1(w.previewReadyEpoch - w.domReadyEpoch)
        : undefined;
    if (raw.homeWindow) {
      metrics.homeShowCallMs = delta(o, raw.homeWindow.windowShowCallEpoch);
      metrics.homeDomReadyMs = delta(o, raw.homeWindow.domReadyEpoch);
    }
  }
  return Object.fromEntries(Object.entries(metrics).filter(([, v]) => v !== undefined)) as Record<string, number>;
}

async function runSecondInstanceScenario(fixturePath: string, profileDir: string, count: number) {
  createProfile(profileDir);
  const host = spawn(
    electronExe,
    ['.test-build/startup-bench.cjs', appRootArgument, '--bench-mode=second-instance-host', `--user-data-dir=${profileDir}`],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  let buf = '';
  let stderr = '';
  let quitRequested = false;
  let hostReadyResolve: (() => void) | undefined;
  let hostReadyReject: ((err: Error) => void) | undefined;
  let previewResolve: ((payload: Record<string, any>) => void) | undefined;
  let previewReject: ((err: Error) => void) | undefined;
  let closedResolve: (() => void) | undefined;
  let closedAlready = false;

  const hostExited = new Promise<number | null>((resolve) => {
    host.once('exit', (code) => {
      if (!quitRequested) {
        const err = new Error(`Second-instance host exited unexpectedly with code ${code}\n${stderr}`);
        hostReadyReject?.(err);
        previewReject?.(err);
      }
      resolve(code);
    });
  });

  host.stdout.on('data', (chunk) => {
    buf += String(chunk);
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (line === '__STARTUP_BENCH_HOST_READY__') {
        hostReadyResolve?.();
      } else if (line.startsWith('__STARTUP_BENCH_PREVIEW__')) {
        const data = JSON.parse(line.slice('__STARTUP_BENCH_PREVIEW__'.length));
        previewResolve?.(data);
      } else if (line === '__STARTUP_BENCH_PREVIEW_CLOSED__') {
        if (closedResolve) {
          closedResolve();
        } else {
          closedAlready = true;
        }
      } else if (line.startsWith('__STARTUP_BENCH_ERROR__')) {
        const msg = line.slice('__STARTUP_BENCH_ERROR__'.length);
        const err = new Error(msg);
        hostReadyReject?.(err);
        previewReject?.(err);
      }
    }
  });
  host.stderr.on('data', (chunk) => {
    stderr = (stderr + String(chunk)).slice(-8000);
  });

  try {
    await new Promise<void>((resolve, reject) => {
      let readyTimer: ReturnType<typeof setTimeout> | undefined;
      hostReadyResolve = () => {
        clearTimeout(readyTimer);
        hostReadyResolve = undefined;
        hostReadyReject = undefined;
        resolve();
      };
      hostReadyReject = (err) => {
        clearTimeout(readyTimer);
        hostReadyResolve = undefined;
        hostReadyReject = undefined;
        reject(err);
      };
      readyTimer = setTimeout(() => reject(new Error(`Second-instance host startup timeout\n${stderr}`)), 25_000);
    });

    const samples: Array<Record<string, number>> = [];
    for (let i = 0; i < count; i++) {
      closedAlready = false;
      closedResolve = undefined;

      let previewTimer: ReturnType<typeof setTimeout> | undefined;
      const previewPromise = new Promise<Record<string, any>>((resolve, reject) => {
        previewResolve = (data) => {
          clearTimeout(previewTimer);
          previewResolve = undefined;
          previewReject = undefined;
          resolve(data);
        };
        previewReject = (err) => {
          clearTimeout(previewTimer);
          previewResolve = undefined;
          previewReject = undefined;
          reject(err);
        };
        previewTimer = setTimeout(() => reject(new Error(`Second-instance preview timeout on run ${i + 1}\n${stderr}`)), 25_000);
      });

      const triggerEpoch = performance.timeOrigin + performance.now();
      const client = spawn(
        electronExe,
        ['.test-build/startup-bench.cjs', appRootArgument, '--bench-mode=second-instance-client', `--user-data-dir=${profileDir}`, fixturePath],
        { stdio: 'ignore', windowsHide: true },
      );
      const clientExited = new Promise<void>((resolve) => {
        client.once('exit', () => resolve());
      });

      const preview = await previewPromise;
      if (preview.errorText) {
        throw new Error(`Second-instance preview failed: ${preview.errorText}`);
      }

      const closedPromise = closedAlready
        ? Promise.resolve()
        : new Promise<void>((resolve, reject) => {
            const closedTimer = setTimeout(() => {
              closedResolve = undefined;
              reject(new Error(`Second-instance preview close timeout on run ${i + 1}`));
            }, 10_000);
            closedResolve = () => {
              clearTimeout(closedTimer);
              closedResolve = undefined;
              resolve();
            };
          });

      await Promise.all([clientExited, closedPromise]);

      const sample: Record<string, number | undefined> = {
        triggerToReceivedMs: delta(triggerEpoch, preview.secondInstanceReceivedEpoch),
        triggerToWindowCreateMs: delta(triggerEpoch, preview.windowCreatedEpoch),
        triggerToShowCallMs: delta(triggerEpoch, preview.windowShowCallEpoch),
        triggerToReadyToShowMs: delta(triggerEpoch, preview.readyToShowEpoch),
        triggerToDomReadyMs: delta(triggerEpoch, preview.domReadyEpoch),
        triggerToFirstPaintMs: delta(triggerEpoch, preview.firstPaintEpoch),
        triggerToFirstContentfulPaintMs: delta(triggerEpoch, preview.firstContentfulPaintEpoch),
        triggerToFirstObservedAnimationFrameMs: delta(triggerEpoch, preview.firstObservedAnimationFrameEpoch),
        triggerToPreviewReadyMs: delta(triggerEpoch, preview.previewReadyEpoch),
        triggerToPreviewPaintMs: delta(triggerEpoch, preview.previewPaintEpoch),
        receivedToReadyMs:
          typeof preview.secondInstanceReceivedEpoch === 'number' && typeof preview.previewReadyEpoch === 'number'
            ? round1(preview.previewReadyEpoch - preview.secondInstanceReceivedEpoch)
            : undefined,
        workingSetMiB: preview.workingSetMiB,
        processCount: preview.processCount,
      };
      samples.push(
        Object.fromEntries(Object.entries(sample).filter(([, v]) => v !== undefined)) as Record<string, number>,
      );
      await new Promise((r) => setTimeout(r, 250));
    }

    quitRequested = true;
    writeFileSync(path.join(profileDir, 'bench-quit.flag'), 'quit', 'utf8');
    const exitCode = await hostExited;
    assert.equal(exitCode, 0, `Second-instance host exited with ${exitCode}\n${stderr}`);
    return samples;
  } catch (err) {
    try {
      host.kill();
    } catch {}
    throw err;
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function summarizeSamples(samples: Array<Record<string, number>>) {
  const keys = new Set<string>();
  for (const s of samples) for (const k of Object.keys(s)) keys.add(k);
  const summary: Record<string, Record<string, number>> = {};
  for (const key of keys) {
    const vals = samples.map((s) => s[key]).filter((v): v is number => typeof v === 'number').sort((a, b) => a - b);
    if (!vals.length) continue;
    const min = vals[0];
    const max = vals[vals.length - 1];
    const p25 = round1(percentile(vals, 0.25));
    const median = round1(percentile(vals, 0.5));
    const p75 = round1(percentile(vals, 0.75));
    summary[key] = {
      count: vals.length,
      min: round1(min),
      p25,
      median,
      p75,
      max: round1(max),
      iqr: round1(p75 - p25),
      spread: round1(max - min),
    };
  }
  return summary;
}

function collectArtifacts() {
  const electronDist: Record<string, number> = {};
  for (const name of readdirSync(path.join(appRoot, 'electron-dist'))) {
    if (name.endsWith('.cjs') || name.endsWith('.mjs')) {
      electronDist[name] = statSync(path.join(appRoot, 'electron-dist', name)).size;
    }
  }
  const html = readFileSync(distIndex, 'utf8');
  const distAssets: Record<string, number> = { 'index.html': statSync(distIndex).size };
  const refs = new Set<string>();
  for (const m of html.matchAll(/(?:src|href)="\.\/assets\/([^"]+)"/g)) refs.add(m[1]);
  const queue = [...refs];
  while (queue.length) {
    const file = queue.shift()!;
    const full = path.join(appRoot, 'dist/assets', file);
    if (!existsSync(full) || distAssets[`assets/${file}`] !== undefined) continue;
    distAssets[`assets/${file}`] = statSync(full).size;
    if (file.endsWith('.js') || file.endsWith('.mjs')) {
      const code = readFileSync(full, 'utf8');
      for (const m of code.matchAll(/["']\.\/([^"']+\.(?:js|mjs|css))["']/g)) {
        const dep = m[1];
        if (!refs.has(dep)) {
          refs.add(dep);
          queue.push(dep);
        }
      }
    }
  }
  return { electronDist, reachableAssetsIncludingDynamicImports: distAssets };
}

function fingerprint() {
  const hashEntries = (files: string[], root: string) => {
    const entries = files.filter(file => existsSync(path.join(root,file)) && statSync(path.join(root,file)).isFile())
      .sort().map(file => ({file,sha256:sha256(path.join(root,file))}));
    return {sha256:createHash('sha256').update(JSON.stringify(entries)).digest('hex'),files:entries};
  };
  const sourceFiles=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'})
    .split('\0').filter(file=>/^(src|electron|shared|scripts|assets|public)\//.test(file)||/^(package(-lock)?\.json|tsconfig.*\.json|vite\.config\.ts|index\.html)$/.test(file));
  const artifactFiles:string[]=[];
  function visit(relative:string){
    for(const item of readdirSync(path.join(appRoot,relative),{withFileTypes:true})){
      const file=relative+'/'+item.name;
      if(item.isDirectory())visit(file);else if(item.isFile())artifactFiles.push(file);
    }
  }
  visit('dist');
  // Include runtime entries only; ignore historical files left by older builds.
  for(const name of ['main.cjs','preload.cjs','sourceProviders.cjs'])if(existsSync(path.join(appRoot,'electron-dist',name)))artifactFiles.push('electron-dist/'+name);
  return {source:hashEntries([...new Set(sourceFiles)],appRoot),artifacts:hashEntries(artifactFiles,appRoot),
    harness:hashEntries(['tests/startupBench.ts','tests/startupBench.entry.ts'],process.cwd())};
}

function gitInfo() {
  const runGit = (args: string[]) =>
    execFileSync('git', ['--no-optional-locks', ...args], { encoding: 'utf8' }).trim();
  try {
    return {
      branch: runGit(['branch', '--show-current']),
      commit: runGit(['rev-parse', 'HEAD']),
      shortCommit: runGit(['rev-parse', '--short', 'HEAD']),
      dirty: runGit(['status', '--short']).length > 0,
    };
  } catch {
    return { branch: 'unknown', commit: 'unknown', shortCommit: 'unknown', dirty: true };
  }
}

mkdirSync('.test-build', { recursive: true });
await build({
  tsconfig: 'tsconfig.electron.json',
  entryPoints: ['tests/startupBench.entry.ts'],
  outfile: '.test-build/startup-bench.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', '../electron-dist/main.cjs'],
});

const runRoot = path.resolve(`work/test-profiles/startup-bench-${process.pid}`);
mkdirSync(runRoot, { recursive: true });

const scenarioResults: Record<string, { samples: Array<Record<string, number>>; summary: Record<string, Record<string, number>> }> = {};
const beforeFingerprint=fingerprint();

try {
  for (const scenario of scenarios) {
    console.log(`\nRunning scenario: ${scenario} (${runs} samples)...`);
    let samples: Array<Record<string, number>> = [];
    if (scenario === 'home') {
      for (let i = 0; i < runs; i++) {
        const raw = await runColdProcess(['--bench-mode=home'], path.join(runRoot, `${scenario}-${i}`));
        samples.push(collectSampleMetrics(raw, 'home'));
      }
    } else if (scenario === 'open-text' || scenario === 'open-pdf') {
      const fixture = scenario === 'open-text' ? textFixture : pdfFixture;
      for (let i = 0; i < runs; i++) {
        const raw = await runColdProcess(['--bench-mode=open-file', fixture], path.join(runRoot, `${scenario}-${i}`));
        samples.push(collectSampleMetrics(raw, 'preview'));
      }
    } else if (scenario === 'second-instance-text' || scenario === 'second-instance-pdf') {
      const fixture = scenario === 'second-instance-text' ? textFixture : pdfFixture;
      samples = await runSecondInstanceScenario(fixture, path.join(runRoot, scenario), runs);
    }
    scenarioResults[scenario] = {
      samples,
      summary: summarizeSamples(samples),
    };
  }
} catch(error) {
  mkdirSync('outputs/bench',{recursive:true});
  writeFileSync(path.resolve('outputs/bench',`startup-${label}-${Date.now()}-failed.json`),JSON.stringify({
    label,runs,complete:false,error:String(error),identity:beforeFingerprint,scenarios:scenarioResults,
  },null,2));
  throw error;
} finally {
  for (const [file, before] of fixtureDigests) {
    assert.equal(sha256(file), before, `Source fixture SHA256 changed: ${file}`);
  }
  try {
    rmSync(runRoot, { recursive: true, force: true });
  } catch {}
}

const afterFingerprint=fingerprint();
assert.deepEqual(afterFingerprint,beforeFingerprint,'Source or build artifacts changed during benchmark');
const pkg = JSON.parse(readFileSync(path.join(appRoot,'package.json'), 'utf8'));
const electronPkg = JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8'));
const outputDir = path.resolve('outputs/bench');
mkdirSync(outputDir, { recursive: true });
const reportPath = path.join(outputDir, `startup-${label}-${Date.now()}.json`);

const report = {
  schemaVersion: 2,
  complete: true,
  at: new Date().toISOString(),
  label,
  runs,
  measurementScope: 'process-cold-start',
  notes: [
    'Process cold start with isolated per-run userData profiles and checkUpdatesOnStart=false.',
    'OS standby/page cache is NOT flushed; this does not represent OS reboot cold cache or first-run-after-install.',
    'Test windows disable background throttling and occlusion suspension; compare only runs with the same harness hash/policy.',
    'Animation-frame timestamps are renderer observations, not proof of pixels presented on the physical screen.',
    'Reachable asset sizes include dynamic imports and are not measured homepage network payloads.',
  ],
  git: gitInfo(),
  appRoot,
  sourceRef:parseArg('--source-ref'),
  identity:beforeFingerprint,
  version: pkg.version,
  electronVersion: electronPkg.version,
  environment: {
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    node: process.version,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    cpuCores: os.cpus().length,
    totalMemGiB: round1(os.totalmem() / 1024 / 1024 / 1024),
  },
  preferences: FIXED_PREFERENCES,
  artifacts: collectArtifacts(),
  scenarios: scenarioResults,
};

writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

console.log('\n=== Startup Benchmark Summary ===');
for (const [name, data] of Object.entries(scenarioResults)) {
  const s = data.summary;
  const primaryKey = name === 'home'
    ? 'totalToInteractiveMs'
    : name.startsWith('open-')
      ? 'totalToPreviewReadyMs'
      : 'triggerToPreviewReadyMs';
  const primary = s[primaryKey];
  const show = s.totalToShowCallMs ?? s.triggerToShowCallMs;
  const frame = s.totalToFirstObservedAnimationFrameMs ?? s.triggerToFirstObservedAnimationFrameMs;
  const ws = s.workingSetMiB;
  console.log(
    `${name.padEnd(22)} | ${primaryKey}=${primary?.median ?? '-'}ms [${primary?.min ?? '-'}-${primary?.max ?? '-'}]` +
    ` | show=${show?.median ?? '-'}ms | observed-rAF=${frame?.median ?? '-'}ms | ws=${ws?.median ?? '-'}MiB`,
  );
}
console.log('Report written:', reportPath);
