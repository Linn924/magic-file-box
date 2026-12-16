import assert from 'node:assert/strict';
import { createFindMatcher, orderedAddresses, type FindOptions } from '../core/workbook/findModel';
import { cellText, visibleSheetNames } from '../core/workbook/display';
import { readBasicWorkbook } from '../core/workbook/loadWorkbook';
const options: FindOptions = { query:'a.b', caseSensitive:false, whole:false, source:'display' };
for (const text of ['A.B aXb a.b','a.b\n','','a.b','😀a.b','axb']) {
  for (const whole of [false, true]) {
    const value = text.toLowerCase();
    assert.equal(createFindMatcher({ ...options, whole })(text), whole ? value === 'a.b' : value.includes('a.b'));
  }
}
assert.ok(createFindMatcher({ ...options, query:'😀' })('😀α😀'));
assert.ok(!createFindMatcher({ ...options, query:'ALPHA', caseSensitive:true })('alpha'));
assert.deepEqual(orderedAddresses(['!ref','B12','A2','B1','A2','A3']),['B1','A2','A3','B12']);
assert.deepEqual(visibleSheetNames({ SheetNames:['a','b','c'], Sheets:{}, Workbook:{ Sheets:[{Hidden:1},{Hidden:0},{Hidden:2}] } }), ['b']);
assert.equal(cellText({ t:'n', f:'1+2', v:0, w:'0.00' }), '0.00');
assert.equal(cellText({ t:'n', f:'1+2', v:0 }, true), '=1+2');
assert.equal(cellText({ t:'z', f:'1+2' }), '=1+2');
assert.equal(cellText({ t:'b', f:'1=2', v:false }), 'FALSE');
for (const ext of ['csv','tsv']) {
  const data = new TextEncoder().encode('001' + (ext === 'csv' ? ',' : '\t') + '文本');
  const book = readBasicWorkbook(data, ext);
  assert.equal(cellText(book.Sheets[book.SheetNames[0]].A1), '001');
}
console.log('PASS literal search, visible sheets, cached formulas and delimited text');
