import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import path from 'node:path';
import {normalizeSettings,defaults} from '@shared/contracts';
import {SettingsStore} from '../../../../electron/settings';
assert.equal(defaults.codePreset,'default');
assert.equal(normalizeSettings({codePreset:'bad' as never}).codePreset,'default');
assert.equal(normalizeSettings({theme:'dark'},normalizeSettings({codePreset:'soft'})).codePreset,'soft');
const folder=mkdtempSync(path.resolve('.test-build/appearance-'));
try {
  const file=path.join(folder,'preferences.json'),store=new SettingsStore(file);
  store.update({codePreset:'contrast', codeAppearance:{customCss:'body{display:none}'}} as never);
  const copy=store.get();copy.codePreset='default';
  assert.equal(store.get().codePreset,'contrast');
  assert.equal(new SettingsStore(file).get().codePreset,'contrast');
  assert.ok(!/customCss|codeAppearance|sourcePath|history|filePath/.test(readFileSync(file,'utf8')));
}finally{assert.ok(folder.startsWith(path.resolve('.test-build')+path.sep));rmSync(folder,{recursive:true,force:true});}
console.log('PASS built-in palette whitelist, legacy migration, persistence and defensive copies');
