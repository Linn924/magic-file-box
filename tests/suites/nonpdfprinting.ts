import {app,BrowserWindow,type WebContents} from 'electron';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import type {Suite} from '../context';
import {printTestDriver} from '../printTestDriver';
const suite:Suite=async c=>{
  printTestDriver.reset();
  const submissions:Array<{paper:string;paperKind:number;pages:number;width:number;height:number;jobDir:string}>=[];
  type DocxPrintGeometry = {
    hasWrapper: boolean;
    paddingLeft: number;
    paddingTop: number;
    hostWidth: number;
    pages: Array<{ leftOffset: number; rightOffset: number; width: number; height: number }>;
  };
  let docxGeometry: DocxPrintGeometry | undefined;
  const capturedDocxGeometry = () => docxGeometry;
  const intercept=(_event:Electron.Event,wc:WebContents)=>{
    wc.getPrintersAsync=async()=>[{name:'nonpdf-test-printer',displayName:'模拟打印出口',isDefault:true,status:0,description:'test',options:{}}];
    wc.print=(_options,callback)=>{callback?.(false,'Unexpected system dialog in silent test');};
    const originalPrintToPDF = wc.printToPDF.bind(wc);
    wc.printToPDF = (async (pdfOptions: Electron.PrintToPDFOptions) => {
      const info = await wc.executeJavaScript(`(() => {
        const host = document.querySelector('.print-sheet.word-host');
        if (!host) return null;
        const cs = getComputedStyle(host);
        const hr = host.getBoundingClientRect();
        return {
          hasWrapper: !!host.querySelector('.docx-wrapper'),
          paddingLeft: parseFloat(cs.paddingLeft) || 0,
          paddingTop: parseFloat(cs.paddingTop) || 0,
          hostWidth: hr.width,
          pages: [...host.querySelectorAll('section.docx')].map(p => {
            const r = p.getBoundingClientRect();
            return {
              leftOffset: r.left - hr.left,
              rightOffset: hr.right - r.right,
              width: r.width,
              height: r.height,
            };
          }),
        };
      })()`) as DocxPrintGeometry | null;
      if (info) docxGeometry = info;
      return await originalPrintToPDF(pdfOptions);
    }) as typeof wc.printToPDF;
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
    for(const [name,paper] of [
      ['image.png','A5'],
      ['document.docx','A4'],
      ['readme.md','A4'],
      ['styled.xlsx','A4'],
      ['text.txt','A4'],
    ] as const){
      docxGeometry = undefined;
      const preview=await c.open(name);await c.click(preview,'.file-print-button');
      const panel=await waitPrintPanel();
      await c.check(panel,name+' print options ready',"!!document.querySelector('[aria-label=打印纸张]')&&!document.querySelector('.print-batch-sidebar')");
      await c.check(panel,name+' print settings omit the read-only PDF dimensions block',"!!document.querySelector('[aria-label=打印纸张]')&&!document.querySelector('.page-dims,.paper-dimensions,.page-size-list')");
      await c.evaluate(panel,`(()=>{const p=document.querySelector('[aria-label=打印纸张]');p.value='${paper}';p.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      if (name === 'readme.md') {
        await c.click(panel, '.print-more-toggle');
        await c.evaluate(panel, "(()=>{const n=document.querySelector('[aria-label=每页版数]');n.value='2';n.dispatchEvent(new Event('change',{bubbles:true}))})()");
      }
      await c.check(panel,name+' renders without PDF.js or PDF errors', (
        name === 'image.png'
          ? "document.querySelector('.print-image-thumbnail')?.naturalWidth>0"
          : name === 'document.docx'
            ? "!!document.querySelector('.docx-paper-preview')&&!document.querySelector('.docx-outline')&&document.querySelector('.paper-caption')?.textContent.includes('页')&&!document.querySelector('.paper-caption')?.textContent.includes('仅示意纸张')"
            : "!!document.querySelector('.format-paper-card')"
      ) + "&&!document.querySelector('.paper-layout-error')&&!performance.getEntriesByType('resource').some(r=>/\\/pdf-[^/]+\\.js$/.test(r.name))&&!document.querySelector('.print-go').disabled");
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
      assert.equal(rec.payload.pagesPerSheet, name === 'readme.md' ? 2 : 1);
      if(name==='document.docx' || name==='readme.md' || name==='styled.xlsx' || name==='text.txt'){
        assert.equal(rec.hasVectorFont,true,name+' print PDF must preserve vector fonts');
      }
      if(name==='document.docx'){
        const captured = capturedDocxGeometry();
        assert.ok(captured,'DOCX geometry must be captured before printToPDF');
        assert.equal(captured.hasWrapper,false,'DOCX print must not render .docx-wrapper padding');
        assert.equal(captured.paddingLeft,0);
        assert.equal(captured.paddingTop,0);
        assert.ok(captured.pages.length>=1);
        for(const p of captured.pages){
          assert.ok(
            Math.abs(p.leftOffset-p.rightOffset)<=2&&p.leftOffset>=-1&&p.rightOffset>=-1,
            `DOCX page shifted horizontally: ${JSON.stringify({hostWidth:captured.hostWidth,p})}`,
          );
        }
      }
      const ratio=paper==='A5'?210/148:210/297;
      assert.ok(Math.abs(result.width/result.height-ratio)<0.03,`unexpected ${paper} vector PDF ratio ${result.width}x${result.height}`);
      if(result.jobDir)assert.equal(existsSync(result.jobDir),false,'native print temp folder must be deleted');
      c.pass(name+' real vector PDF layout has correct '+paper+' dimensions & DEVMODE paperKind without a printer');c.close(panel);c.close(preview);
    }

    // Multi-page DOCX real thumbnail pager check
    const multiDocxPreview = await c.open('pages.docx');
    await c.click(multiDocxPreview, '.file-print-button');
    const multiDocxPanel = await waitPrintPanel();
    try {
      await c.check(multiDocxPanel, 'multi-page DOCX thumbnail renders real pages with pager', "document.querySelector('.paper-pager-text')?.textContent?.startsWith('1 / ')");
      await c.click(multiDocxPanel, '.paper-pager-btn[aria-label=下一张预览]');
      await c.check(multiDocxPanel, 'multi-page DOCX thumbnail advances to page 2', "document.querySelector('.paper-pager-text')?.textContent?.startsWith('2 / ')");
    } finally {
      c.close(multiDocxPanel);
      c.close(multiDocxPreview);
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
      await c.check(panel,'only open printable image, DOCX and text reach the mixed queue', "(()=>{const list=document.querySelector('.print-files');return list?.querySelectorAll('li').length===3&&list.textContent.includes('image.png')&&list.textContent.includes('document.docx')&&list.textContent.includes('text.txt')&&!list.textContent.includes('legacy.doc')&&!document.querySelector('.add-window-files')})()");
      await c.click(panel, '.print-files li:first-child [aria-label=移除]');
      await c.click(panel, '.print-files li:first-child [aria-label=移除]');
      await c.check(panel, 'removing files down to one restores add-window-files button', "!document.querySelector('.print-batch-sidebar')&&document.querySelector('.preview-file-name')?.textContent.includes('text.txt')&&!!document.querySelector('.add-window-files')");
      await c.click(panel, '.add-window-files');
      await c.check(panel, 'clicking restored add-window-files re-adds missing printable tabs', "(()=>{const list=document.querySelector('.print-files');return list?.querySelectorAll('li').length===3&&list.textContent.includes('image.png')&&list.textContent.includes('document.docx')&&list.textContent.includes('text.txt')&&!document.querySelector('.add-window-files')})()");
    } finally {
      c.close(panel);c.close(mixed);
    }
  }finally{app.removeListener('web-contents-created',intercept);printTestDriver.reset();}
};
export default suite;
