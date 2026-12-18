import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  analyzeObsoleteRule,
  dialogExtensions,
  isSupportedFileName,
  normalizeLanguageMappings,
  resolveLanguageMapping,
  validateLanguageMappingPattern,
  type LanguageMappingRule,
} from '@shared/languageMapping';
import { defaults, normalizeSettings } from '@shared/settings';
import { fileSourceKind } from '@shared/fileSource';
import { fileArguments, preparePreviewFile, setLanguageMappingsProvider } from '../electron/files';

// 1. Pattern validation
assert.equal(validateLanguageMappingPattern('', []).ok, false);
assert.equal(validateLanguageMappingPattern('a/b.conf', []).ok, false);
assert.equal(validateLanguageMappingPattern('a\\b.conf', []).ok, false);
assert.equal(validateLanguageMappingPattern('*', []).ok, false);
assert.equal(validateLanguageMappingPattern('*.*', []).ok, false);
assert.equal(validateLanguageMappingPattern('*.pdf', []).ok, false);
assert.equal(validateLanguageMappingPattern('report.docx', []).ok, false);

const validConf = validateLanguageMappingPattern(' *.conf ', []);
assert.equal(validConf.ok, true);
if (validConf.ok) {
  assert.equal(validConf.pattern, '*.conf');
  assert.equal(validConf.overrodeBuiltinOnCreate, false);
}

const overrideHeader = validateLanguageMappingPattern('*.h', []);
assert.equal(overrideHeader.ok, true);
if (overrideHeader.ok) {
  assert.equal(overrideHeader.overrodeBuiltinOnCreate, true);
  assert.ok(overrideHeader.hint?.includes('C'));
}

assert.equal(
  validateLanguageMappingPattern('*.CONF', [{ pattern: '*.conf', lang: 'ini' }]).ok,
  false,
);

// 2. Normalization & settings whitelist
const normalized = normalizeLanguageMappings([
  null,
  { pattern: ' *.conf ', lang: 'ini' },
  { pattern: '*.CONF', lang: 'yaml' },
  { pattern: '*.bogus', lang: 'unknown' },
  { pattern: '*.*', lang: 'plain' },
  { pattern: '*.png', lang: 'plain', overrodeBuiltinOnCreate: false },
]);
assert.deepEqual(normalized, [
  { pattern: '*.conf', lang: 'ini', overrodeBuiltinOnCreate: false },
  { pattern: '*.png', lang: 'plain', overrodeBuiltinOnCreate: false },
]);

const settings = normalizeSettings({ languageMappings: normalized });
assert.deepEqual(settings.languageMappings, normalized);
assert.deepEqual(defaults.languageMappings, []);

// 3. Resolution priority & redundant upgrade notices
const rules: LanguageMappingRule[] = [
  { pattern: '*.conf', lang: 'ini', overrodeBuiltinOnCreate: false },
  { pattern: '.env.*', lang: 'ini', overrodeBuiltinOnCreate: false },
  { pattern: 'Dockerfile', lang: 'bash', overrodeBuiltinOnCreate: false },
  { pattern: '*.h', lang: 'cpp', overrodeBuiltinOnCreate: true },
  { pattern: '*.js', lang: 'plain', overrodeBuiltinOnCreate: false },
  { pattern: '*.png', lang: 'plain', overrodeBuiltinOnCreate: false },
  { pattern: 'image.*', lang: 'ini', overrodeBuiltinOnCreate: false },
];

const confResolved = resolveLanguageMapping('nginx.conf', rules);
assert.equal(confResolved.kind, 'rule');
if (confResolved.kind === 'rule') {
  assert.equal(confResolved.lang, 'ini');
  assert.equal(confResolved.matchType, 'wildcard');
  assert.equal(confResolved.redundantNotice, null);
}

const exactPriority = resolveLanguageMapping('Dockerfile', [
  { pattern: 'Docker*', lang: 'ini' },
  { pattern: 'Dockerfile', lang: 'bash' },
]);
assert.equal(exactPriority.kind, 'rule');
if (exactPriority.kind === 'rule') {
  assert.equal(exactPriority.matchType, 'exact');
  assert.equal(exactPriority.lang, 'bash');
}

const intentionalOverride = resolveLanguageMapping('math.h', rules);
assert.equal(intentionalOverride.kind, 'rule');
if (intentionalOverride.kind === 'rule') {
  assert.equal(intentionalOverride.lang, 'cpp');
  assert.equal(intentionalOverride.redundantNotice, null);
}
assert.equal(analyzeObsoleteRule(rules[3]), null);

const textUpgrade = resolveLanguageMapping('app.js', rules);
assert.equal(textUpgrade.kind, 'rule');
if (textUpgrade.kind === 'rule') {
  assert.equal(textUpgrade.redundantNotice?.kind, 'text-upgrade');
  assert.equal(textUpgrade.redundantNotice?.canSafeDelete, true);
}
assert.equal(analyzeObsoleteRule(rules[4])?.kind, 'builtin-text');

const dedicatedSingle = resolveLanguageMapping('photo.png', rules);
assert.equal(dedicatedSingle.kind, 'protected');
assert.equal(dedicatedSingle.redundantNotice?.kind, 'dedicated-single');
assert.equal(dedicatedSingle.redundantNotice?.canSafeDelete, true);

const dedicatedBroad = resolveLanguageMapping('image.pdf', rules);
assert.equal(dedicatedBroad.kind, 'protected');
assert.equal(dedicatedBroad.redundantNotice?.kind, 'dedicated-broad');
assert.equal(dedicatedBroad.redundantNotice?.canSafeDelete, false);
assert.equal(analyzeObsoleteRule(rules[6]), null);

assert.equal(isSupportedFileName('unknown.xyz', rules), false);
assert.equal(isSupportedFileName('nginx.conf', rules), true);
assert.ok(dialogExtensions(rules).includes('conf'));

// 4. Main-process validation, CLI args, and large-file routing
assert.equal(fileSourceKind('conf', 5 * 1024 * 1024, false), undefined);
assert.equal(fileSourceKind('conf', 5 * 1024 * 1024, true), 'text');

const tempDir = path.resolve('.test-build/lm-unit');
mkdirSync(tempDir, { recursive: true });
const confPath = path.join(tempDir, 'sample.conf');
const dockerPath = path.join(tempDir, 'Dockerfile');
writeFileSync(confPath, '[core]\nport=8080\n');
writeFileSync(dockerPath, 'FROM node:22\n');
try {
  setLanguageMappingsProvider(() => rules);
  assert.deepEqual(fileArguments([confPath, dockerPath, path.join(tempDir, 'skip.xyz')]), [
    confPath,
    dockerPath,
  ]);
  const preparedConf = await preparePreviewFile(confPath);
  assert.equal(preparedConf.error, '');
  const preparedDocker = await preparePreviewFile(dockerPath);
  assert.equal(preparedDocker.error, '');
  assert.equal(preparedDocker.ext, '');
} finally {
  setLanguageMappingsProvider(() => []);
  rmSync(tempDir, { recursive: true, force: true });
}

console.log('PASS unit: language mapping validation, priority, obsolete detection, and main-process routing');
