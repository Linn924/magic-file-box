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
  app.on('web-contents-created',intercept);c.program.updateSettings({printEntry:'current'});
  try{
    for(const [name,paper] of [['image.png','A5'],['document.docx','A4']] as const){
      const preview=await c.open(name);await c.click(preview,'.file-print-button');
      let panel:BrowserWindow|undefined;
      for(let i=0;i<40&&!panel;i++){panel=BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&w.webContents.getURL().includes('print-panel=1'));if(!panel)await c.pause(50);}
      assert.ok(panel);await c.check(panel,name+' print options ready',"!!document.querySelector('[aria-label=打印纸张]')&&!document.querySelector('.print-batch-sidebar')");
      await c.check(panel,name+' print settings omit the read-only PDF dimensions block',"!!document.querySelector('[aria-label=打印纸张]')&&!document.querySelector('.page-dims,.paper-dimensions,.page-size-list')");
      await c.evaluate(panel,`(()=>{const p=document.querySelector('[aria-label=打印纸张]');p.value='${paper}';p.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      await c.check(panel,name+' renders without PDF.js or PDF errors', (paper==='A5'
        ? "document.querySelector('.print-image-thumbnail')?.naturalWidth>0"
        : "!!document.querySelector('.docx-outline')&&document.querySelector('.paper-caption')?.textContent.includes('仅示意纸张')")+
        "&&!document.querySelector('.paper-layout-error')&&!performance.getEntriesByType('resource').some(r=>/\\/pdf-[^/]+\\.js$/.test(r.name))&&!document.querySelector('.print-go').disabled");
      const before=printTestDriver.nativePrints.length;await c.click(panel,'.print-go');await c.check(panel,name+' submits through intercepted native print exit',"document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')");
      assert.equal(printTestDriver.nativePrints.length,before+1);
      const rec=printTestDriver.nativePrints.at(-1)!;
      submissions.push({paper:rec.payload.paper,paperKind:rec.payload.paperKind,pages:rec.pageCount,width:rec.pages[0]!.width,height:rec.pages[0]!.height,jobDir:rec.jobDir});
      const result=submissions.at(-1)!;
      assert.ok(result.pages>=1);
      assert.equal(result.paper,paper);
      assert.equal(result.paperKind,paper==='A5'?11:9);
      assert.equal(rec.payload.trayId,paper==='A5'?258:259);
      const ratio=paper==='A5'?148/210:210/297;
      assert.ok(Math.abs(result.width/result.height-ratio)<0.03,`unexpected ${paper} raster ratio ${result.width}x${result.height}`);
      if(result.jobDir)assert.equal(existsSync(result.jobDir),false,'native print temp folder must be deleted');
      c.pass(name+' real print layout has correct '+paper+' dimensions & DEVMODE paperKind without a printer');c.close(panel);c.close(preview);
    }
  }finally{app.removeListener('web-contents-created',intercept);printTestDriver.reset();c.program.updateSettings({printEntry:'all'});}
};
export default suite;
