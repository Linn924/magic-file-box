import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {styleFixture,join,record} from './xlsStylesFixture';
import {readBasicWorkbook} from '../core/workbook/loadWorkbook';
import {xlsRecords} from '../core/workbook/biff';
const original=styleFixture(),book=readBasicWorkbook(original,'xls'),style=book.Sheets['样式表'].B2.s;
function check(s:any){assert.equal(s.font.name,'宋体');assert.equal(s.font.size,11);assert.equal(s.font.bold,true);assert.equal(s.font.italic,true);assert.equal(s.font.strike,true);assert.equal(s.font.underline,'double');assert.equal(s.font.color.argb,'FF123456');assert.equal(s.border.left.style,'thin');assert.equal(s.border.right.style,'medium');assert.equal(s.border.top.style,'double');assert.equal(s.border.bottom.style,'dashDot');assert.equal(s.border.left.color.argb,'FFFF0000');assert.equal(s.border.right.color.argb,'FF0000FF');assert.equal(s.fill.pattern,'solid');assert.equal(s.fill.fgColor.argb,'FFFFC080');assert.equal(s.alignment.wrapText,true);assert.equal(s.alignment.indent,2);}
check(style);assert.equal(book.Sheets['样式表'].F2.s.font.name,'宋体');
const linked=XLSX.CFB.read(original,{type:'array'}),linkedStream=XLSX.CFB.find(linked,'Workbook')!,linkedList=xlsRecords(original).list;linkedList.filter(rec=>rec.id===0xe0).at(-1)!.data[9]=0;linkedStream.content=join(linkedList.map(rec=>record(rec.id,rec.data)));linkedStream.size=linkedStream.content.length;check(readBasicWorkbook(new Uint8Array(XLSX.CFB.write(linked,{type:'array'})),'xls').Sheets['样式表'].B2.s);
console.log('PASS XLS font, fill, border, alignment and blank cell styles');
