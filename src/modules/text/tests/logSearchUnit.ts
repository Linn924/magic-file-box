import assert from 'node:assert/strict';
import {openTextRecords} from '../core/fileRecords';
import {scanLogMatches} from '../core/logSearch';
import type {SourceRow} from '@shared/fileSource';

async function scan(text:string,term:string,encoding='utf-8',limit=10000){
  const bytes=encoding==='utf-16le'?Buffer.from('\ufeff'+text,'utf16le'):new TextEncoder().encode(text);
  const abort=new AbortController();
  const source=await openTextRecords({size:bytes.length,ext:'log',async read(start,length){return bytes.slice(start,start+Math.min(length,encoding==='utf-8'?127:128));}},abort.signal,encoding);
  async function* pages(){let start=0;while(true){const page=await source.page({start,count:1},abort.signal);yield page.rows;if(!page.more)break;start=page.rows.at(-1)!.index+1;}}
  try{return await scanLogMatches(pages(),term,abort.signal,undefined,limit);}finally{await source.close();}
}
for(const encoding of ['utf-8','utf-16le']){
  const result=await scan('head\r\nError .* error .*\r\nnone\r\nERROR .*','.*',encoding);
  assert.equal(result.count,3);assert.equal(result.matchedLines,2);
  assert.deepEqual(result.lines.map(row=>[row.line,row.count]),[[2,2],[4,1]]);
  assert.equal((await scan('Error\nERROR\nerror','error',encoding)).count,3);
}
const across=await scan('x'.repeat(32766)+'needle needle\nlast needle','needle');
assert.equal(across.count,3);assert.equal(across.matchedLines,2);
assert.equal(across.lines[0].column,32766);assert.equal(across.lines[0].record,0);
assert.ok(across.lines[0].preview.includes('needle'));
assert.equal((await scan('a'.repeat(32770),'aaa')).count,Math.floor(32770/3),'chunk boundaries preserve non-overlapping matches');
assert.equal((await scan('nee\ndle','needle')).count,0,'no matching across physical lines');
const capped=await scan('hit\nhit hit\nhit','hit','utf-8',1);
assert.equal(capped.count,4);assert.equal(capped.matchedLines,3);assert.equal(capped.lines.length,1);
assert.equal((await scan('nothing','missing')).count,0);
const abort=new AbortController();
async function* cancelled():AsyncGenerator<SourceRow[]>{yield [{index:0,cells:['hit']}];abort.abort();yield [{index:1,cells:['hit']}];}
await assert.rejects(scanLogMatches(cancelled(),'hit',abort.signal),{name:'AbortError'});
async function* broken():AsyncGenerator<SourceRow[]>{yield [{index:0,cells:['hit']}];throw Error('read failed');}
await assert.rejects(scanLogMatches(broken(),'hit',new AbortController().signal),/read failed/);
console.log('PASS log Find All: encodings, literal/case-insensitive counts, line aggregation, cross-page fragments, bounded results, cancellation and failure');
