import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import type {Suite} from '../../../../tests/context';

const suite:Suite=async c=>{
  const digest=(name:string)=>createHash('sha256').update(readFileSync(c.fixture(name))).digest('hex');
  for(const large of [false,true]){
    const name=large?'find-all-large-v1.log':'find-all-small-v1.log';
    const rows=Array.from({length:large?46000:600},(_,i)=>i===10?'ERROR needle needle':i===(large?45000:500)?'tail NEEDLE':('row '+i+' '+'x'.repeat(100)));
    rows[100]='x'.repeat(32766)+'needle';
    writeFileSync(c.fixture(name),rows.join('\r\n'));
    const before=digest(name),win=await c.open(name);
    const input='.text-search-input';
    async function query(value:string){await c.evaluate(win,`(()=>{const input=document.querySelector('${input}');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);}
    try{
      await c.click(win,'.text-search-toggle');
      await c.check(win,'log floating panel open '+large,"!!document.querySelector('.preview-floating-panel .text-search-input')");
      await query('needle');
      await c.check(win,'log Find All enabled '+large,"!!document.querySelector('.log-find-all-run')&&!document.querySelector('.log-find-all-run').disabled");
      await c.click(win,'.log-find-all-run');
      await c.check(win,'whole log count and matching lines '+large,"document.querySelector('.log-find-all-status')?.textContent.includes('查找完成 · 4 处匹配，3 个匹配行')");
      await c.check(win,'line snippets and repeated occurrences '+large,"document.querySelector('[data-log-line=\"11\"]')?.textContent.includes('2 处')&&document.querySelectorAll('.log-find-all-list li').length===3");
      if(large){
        await c.click(win,'.text-find-next');
        await c.check(win,'next button selects first match row '+large,"document.querySelector('[data-log-line=\"11\"]')?.getAttribute('aria-current')==='true'");
        await c.click(win,'.text-find-previous');
        await c.check(win,'previous button wraps to last match row '+large,"document.querySelector('[data-log-line=\"45001\"]')?.getAttribute('aria-current')==='true'");
      }
      await c.click(win,`[data-log-line="${large?45001:501}"]`);
      const visible=large?"(()=>{const mark=[...document.querySelectorAll('.source-scroll mark')].find(e=>e.textContent==='NEEDLE');if(!mark)return false;const r=mark.getBoundingClientRect(),b=document.querySelector('.source-scroll').getBoundingClientRect();return r.top>=b.top&&r.bottom<=b.bottom;})()":"document.querySelector('.text-current-hit')?.textContent==='NEEDLE'&&document.querySelector('.text-current-hit')?.closest('[data-line]')?.dataset.line==='501'";
      await c.check(win,'click distant log match reveals content '+large,visible);
      await c.click(win,'[data-log-line="101"]');
      await c.check(win,'cross-fragment log result highlights '+large,large?"[...document.querySelectorAll('.source-scroll mark')].map(e=>e.textContent).join('').includes('needle')":"document.querySelector('.text-current-hit')?.textContent==='needle'");
      const fits="[...document.querySelectorAll('.log-find-all-list button')].every(button=>{const b=button.getBoundingClientRect();return [...button.children].every(child=>{const r=child.getBoundingClientRect();return r.top>=b.top&&r.bottom<=b.bottom&&r.right<=b.right;});})";
      await c.check(win,'result rows contain their text without overlap '+large,fits);
      if(large){
        const before=await c.evaluate<{x:number;y:number;w:number;h:number}>(win,"(()=>{const h=document.querySelector('.preview-panel-resize-sw').getBoundingClientRect(),l=document.querySelector('.log-find-all-list').getBoundingClientRect();return {x:h.left+h.width/2,y:h.top+h.height/2,w:l.width,h:l.height}})()");
        win.webContents.debugger.attach('1.3');try{await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:before.x,y:before.y,button:'left',clickCount:1});await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:before.x-100,y:before.y+120,button:'left',buttons:1});await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:before.x-100,y:before.y+120,button:'left',clickCount:1});}finally{win.webContents.debugger.detach();}
        await c.check(win,'resizing log search panel expands match list width and height',`(()=>{const l=document.querySelector('.log-find-all-list').getBoundingClientRect();return l.width>${before.w}+60&&l.height>${before.h}+80})()`);
      }
      await c.snapshot(win,large?'log-find-all-large':'log-find-all-small');
      win.unmaximize();win.setContentSize(720,520);win.webContents.setZoomFactor(1.25);c.program.updateSettings({theme:'dark'});
      await c.check(win,'narrow dark log list has no overlapping text '+large,fits);
      await c.snapshot(win,large?'log-find-all-large-dark-small':'log-find-all-small-dark-small');
      c.program.updateSettings({theme:'light'});win.webContents.setZoomFactor(1);win.maximize();
      await query('missing-log-query');
      await c.check(win,'changing log query clears old results '+large,"!document.querySelector('.log-find-all-list')&&!document.querySelector('.log-find-all-run').disabled");
      await c.click(win,'.log-find-all-run');
      await c.check(win,'no matches completes '+large,"document.querySelector('.log-find-all-status')?.textContent.includes('查找完成 · 0 处匹配，0 个匹配行')");
      if(large){
        await c.click(win,'.search-close');
        await c.check(win,'close large log search clears panel and query',"!document.querySelector('.preview-floating-panel')&&!document.querySelector('.source-scroll mark')");
        await c.evaluate(win,"window.dispatchEvent(new KeyboardEvent('keydown',{key:'f',ctrlKey:true,bubbles:true,cancelable:true}))");
        await c.check(win,'large log Ctrl F opens floating panel and focuses input',"document.activeElement?.classList.contains('log-search-input')");
        await query('row');await c.click(win,'.log-find-all-run');
        await c.click(win,'.log-find-all-cancel');
        await c.check(win,'cancel keeps reading and marks incomplete',"document.querySelector('.log-find-all-status')?.textContent.includes('已取消')&&!!document.querySelector('.source-record')");
        await query('needle');await c.click(win,'.log-find-all-run');
        await query('ERROR');
        await c.check(win,'new query cancels stale scan',"!document.querySelector('.log-find-all-status')&&!document.querySelector('.log-find-all-list')");
        await c.click(win,'.log-find-all-run');
        await c.check(win,'scan can restart after cancellation',"document.querySelector('.log-find-all-status')?.textContent.includes('查找完成 · 1 处匹配，1 个匹配行')");
        await query('row');await c.click(win,'.log-find-all-run');
        await c.check(win,'full count exceeds retained result limit',"document.querySelector('.log-find-all-status')?.textContent.includes('查找完成 · 45997 处匹配，45997 个匹配行')");
        await c.check(win,'bounded paginated log result DOM',"document.querySelectorAll('.log-find-all-list li').length===50&&document.querySelector('.log-find-all').textContent.includes('列表仅保留前 10000')");
        await c.click(win,'.log-results-next');
        await c.check(win,'next result page',"document.querySelector('.log-find-all-list').start===51");
        await c.evaluate(win,"(()=>{const e=document.querySelector('.source-controls select');e.value='gb18030';e.dispatchEvent(new Event('change',{bubbles:true}));})()");
        await c.check(win,'changing log encoding clears result list',"!document.querySelector('.log-find-all-status')&&!document.querySelector('.log-find-all-run').disabled");
        await query('needle');await c.click(win,'.log-find-all-run');
      }else{
        await c.click(win,'.search-close');
        await c.check(win,'close log search clears list',"!document.querySelector('.log-find-all-list')");
      }
      assert.equal(digest(name),before,'Find All must not modify log bytes');
    }finally{c.close(win);}
    await c.pause(300);
    const stats=c.program.previewResourceStats();
    assert.equal(stats.sourceSessions,0,'log search and reading sessions released');
    assert.equal(stats.sourceHandles,0,'log file handles released');
  }
  const brokenName='find-all-invalid-tail-v1.log';
  writeFileSync(c.fixture(brokenName),Buffer.concat([Buffer.from('needle\n'+('ordinary row '+'x'.repeat(100)+'\n').repeat(46000)),Buffer.from([255])]));
  const before=digest(brokenName),broken=await c.open(brokenName);
  try{
    await c.click(broken,'.text-search-toggle');
    await c.evaluate(broken,"(()=>{const e=document.querySelector('.log-search-input');e.value='needle';e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await c.click(broken,'.log-find-all-run');
    await c.check(broken,'read failure preserves partial log results',"document.querySelector('.log-find-all-status')?.textContent.includes('查找未完成')&&document.querySelector('.log-find-all-list button')?.dataset.logLine==='1'&&!!document.querySelector('.source-record')");
    await c.click(broken,'[data-log-line="1"]');
    await c.check(broken,'partial result remains navigable',"document.querySelector('.source-record mark')?.textContent==='needle'");
    assert.equal(digest(brokenName),before);
  }finally{c.close(broken);}
  await c.pause(300);
  assert.equal(c.program.previewResourceStats().sourceSessions,0);
  assert.equal(c.program.previewResourceStats().sourceHandles,0);
};
export default suite;
