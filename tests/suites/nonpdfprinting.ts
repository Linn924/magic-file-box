import {app,BrowserWindow,type WebContents} from 'electron';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import type {Suite} from '../context';
import {printTestDriver} from '../printTestDriver';
const suite:Suite=async c=>{
  printTestDriver.reset();
  const submissions:Array<{paper:string;paperKind:number;pages:number;width:number;height:number;jobDir:string}>=[];
  const intercept=(_event:Electron.Event,wc:WebContents)=>{
    wc.getPrintersAsync=async()=>[{name:'nonpdf-test-printer',displayName:'模拟打印出口',isDefault:true,status:0,description:'test',options:{}}];
    wc.print=(_options,callback)=>{callback?.(false,'Unexpected system dialog in silent test');};
  };
  async function waitPrintPanel() {
    for(let i=0; i<100; i++){
      const panel=BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&w.webContents.getURL().includes('print-panel=1'));
      if(panel) return panel;
      await c.pause(50);
    }
    throw Error('Print window did not open');
  }
  app.on('web-contents-created',intercept);
  try{
    for(const [name,paper] of [['image.png','A5'],['document.docx','A4']] as const){
      const preview=await c.open(name);await c.click(preview,'.file-print-button');
      const panel=await waitPrintPanel();
      await c.check(panel,name+' print options ready',"!!document.querySelector('[aria-label=打印纸张]')&&!document.querySelector('.print-batch-sidebar')");
      await c.check(panel,name+' print settings omit the read-only PDF dimensions block',"!!document.querySelector('[aria-label=打印纸张]')&&!document.querySelector('.page-dims,.paper-dimensions,.page-size-list')");
      await c.evaluate(panel,`(()=>{const p=document.querySelector('[aria-label=打印纸张]');p.value='${paper}';p.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      await c.check(panel,name+' renders without PDF.js or PDF errors', (paper==='A5'
        ? "document.querySelector('.print-image-thumbnail')?.naturalWidth>0"
        : "!!document.querySelector('.docx-outline')&&document.querySelector('.paper-caption')?.textContent.includes('仅示意纸张')")+
        "&&!document.querySelector('.paper-layout-error')&&!performance.getEntriesByType('resource').some(r=>/\\/pdf-[^/]+\\.js$/.test(r.name))&&!document.querySelector('.print-go').disabled");
      const before=printTestDriver.nativePrints.length;await c.click(panel,'.print-go');await c.check(panel,name+' submits through intercepted native print exit',"document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')");
      assert.equal(printTestDriver.nativePrints.length,before+1);
      const rec=printTestDriver.nativePrints.at(-1)!;
      const page0=rec.pdfPages[0]!;
      submissions.push({paper:rec.payload.paper,paperKind:rec.payload.paperKind,pages:rec.pdfPageCount,width:page0.widthPt,height:page0.heightPt,jobDir:rec.jobDir});
      const result=submissions.at(-1)!;
      assert.equal(rec.layoutMode,'prebuilt');
      assert.ok(result.pages>=1);
      assert.equal(result.paper,paper);
      assert.equal(rec.payload.landscape,paper==='A5');
      assert.equal(result.paperKind,paper==='A5'?11:9);
      assert.equal(rec.payload.trayId,paper==='A5'?258:259);
      if(name==='document.docx')assert.equal(rec.hasVectorFont,true,'DOCX print PDF must preserve vector fonts');
      const ratio=paper==='A5'?210/148:210/297;
      assert.ok(Math.abs(result.width/result.height-ratio)<0.03,`unexpected ${paper} vector PDF ratio ${result.width}x${result.height}`);
      if(result.jobDir)assert.equal(existsSync(result.jobDir),false,'native print temp folder must be deleted');
      c.pass(name+' real vector PDF layout has correct '+paper+' dimensions & DEVMODE paperKind without a printer');c.close(panel);c.close(preview);
    }
    const [mixed] = await c.program.openPaths(['image.png','document.docx','document.pdf','text.txt','legacy.doc'].map(name => c.fixture(name)), 'tabs');
    await c.check(mixed,'mixed tabs have a printable image', "!!document.querySelector('.file-print-button') && document.querySelectorAll('.tab').length===5");
    await c.click(mixed,'.file-print-button');
    const panel=await waitPrintPanel();
    try {
      await c.check(panel,'image starts a single-file queue with optional tab import',"!!document.querySelector('.add-window-files')&&!document.querySelector('.print-batch-sidebar')");
      await c.evaluate(mixed,"[...document.querySelectorAll('.tab')].find(el=>el.textContent.includes('document.pdf')).querySelector('.tab-close').click()");
      await c.check(mixed,'closed PDF leaves the preview', "document.querySelectorAll('.tab').length===4");
      await c.click(panel,'.add-window-files');
      await c.check(panel,'only open printable image and DOCX reach the mixed queue', "(()=>{const list=document.querySelector('.print-files');return list?.querySelectorAll('li').length===2&&list.textContent.includes('image.png')&&list.textContent.includes('document.docx')&&!document.querySelector('.add-window-files')})()");
      await c.click(panel, '.print-files li:first-child [aria-label=移除]');
      await c.check(panel, 'removing original file down to one restores add-window-files button', "!document.querySelector('.print-batch-sidebar')&&document.querySelector('.preview-file-name')?.textContent.includes('document.docx')&&!!document.querySelector('.add-window-files')");
      await c.click(panel, '.add-window-files');
      await c.check(panel, 'clicking restored add-window-files re-adds missing printable tab', "(()=>{const list=document.querySelector('.print-files');return list?.querySelectorAll('li').length===2&&list.textContent.includes('image.png')&&list.textContent.includes('document.docx')&&!document.querySelector('.add-window-files')})()");
    } finally {
      c.close(panel);c.close(mixed);
    }
  }finally{app.removeListener('web-contents-created',intercept);printTestDriver.reset();}
};
export default suite;
