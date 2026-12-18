import {dialog} from 'electron';
import {existsSync,writeFileSync} from 'node:fs';
import type {TestContext} from './context';
export async function checkTabbarLayout(c:TestContext){
  const paths=Array.from({length:18},(_,i)=>{const file=c.fixture(`tabbar-${i}-很长的文件名称用于验证标签截断与按钮位置.txt`);if(!existsSync(file))writeFileSync(file,'tabbar fixture '+i);return file;});
  const extra=c.fixture('tabbar-new-file.txt');if(!existsSync(extra))writeFileSync(extra,'added through docked button');
  const priorMax=c.program.settings.get().maximizePreview;c.program.updateSettings({maximizePreview:false});
  const win=(await c.program.openPaths(paths,'tabs'))[0],realOpen=dialog.showOpenDialog,priorZoom=c.home.webContents.getZoomFactor();
  const layout="(()=>{const row=document.querySelector('.tabbar'),nav=document.querySelector('.tabs'),settings=document.querySelector('.tab-settings'),add=document.querySelector('.tab-add-file'),r=row.getBoundingClientRect(),s=settings.getBoundingClientRect(),a=add.getBoundingClientRect();return {overflow:row.classList.contains('has-overflow'),right:s.right,add:a.left,rowRight:r.right,scroll:nav.scrollLeft,innerHeight:nav.clientHeight}})()";
  try{
    win.unmaximize();win.setContentSize(720,620);await c.check(win,'many-tab window is ready',"document.querySelectorAll('.tab').length===18&&!!document.querySelector('.tabbar,.tabs')");await c.check(win,'many tabs use a dedicated scrollbar lane',"(()=>{const row=document.querySelector('.tabbar'),nav=document.querySelector('.tabs'),r=nav.getBoundingClientRect();return row.classList.contains('has-overflow')&&nav.scrollWidth>nav.clientWidth&&nav.scrollHeight<=nav.clientHeight+1&&[...nav.querySelectorAll('.tab')].every(t=>{const b=t.getBoundingClientRect();return Math.abs(b.height-32)<1&&b.top>=r.top&&b.bottom<=r.top+nav.clientHeight+1})})()");
    await c.check(win,'overflow add and settings are outside the scroll area',"!document.querySelector('.tabs .tab-add-file,.tabs .tab-settings')&&document.querySelectorAll('.tab-add-file').length===1&&document.querySelector('.tab-actions .tab-add-file')");
    const fixed=await c.evaluate<{right:number;add:number}>(win,layout);
    await c.evaluate(win,"document.querySelector('.tabs').scrollLeft=0");await c.pause(300);
    const point=await c.evaluate<{x:number;y:number}>(win,"(()=>{const r=document.querySelector('.tabs').getBoundingClientRect();return {x:r.left+20,y:r.bottom-3}})()");
    win.webContents.debugger.attach('1.3');try{await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x+280,y:point.y,button:'left',buttons:1});await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x+280,y:point.y,button:'left',clickCount:1});}finally{win.webContents.debugger.detach();}
    await c.check(win,'native scrollbar drag moves tabs without moving actions',`(()=>{const s=document.querySelector('.tab-settings').getBoundingClientRect(),a=document.querySelector('.tab-add-file').getBoundingClientRect();return document.querySelector('.tabs').scrollLeft>100&&Math.abs(s.right-${fixed.right})<1&&Math.abs(a.left-${fixed.add})<1})()`);
    await c.check(win,'fixed controls hit-test as themselves',"[...document.querySelectorAll('.tab-actions button')].every(b=>{const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return hit===b||b.contains(hit)})");
    await c.evaluate(win,"document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',ctrlKey:true,bubbles:true,cancelable:true}))");await c.pause(350);await c.check(win,'active tab stays visible after switching in an overflow strip',"(()=>{const a=document.querySelector('.tab.active').getBoundingClientRect(),n=document.querySelector('.tabs').getBoundingClientRect();return a.left>=n.left-2&&a.right<=n.right+2})()");
    await c.evaluate(win, "(()=>{const nav=document.querySelector('.tabs'),t=nav.querySelectorAll('.tab')[2];nav.scrollTo({left:t.offsetLeft,behavior:'instant'})})()");
    await c.pause(80);
    const rightPick = await c.evaluate<number>(win, "(()=>{const nav=document.querySelector('.tabs'),nr=nav.getBoundingClientRect(),tabs=[...nav.querySelectorAll('.tab')];let idx=-1;tabs.forEach((t,i)=>{const r=t.getBoundingClientRect();if(r.left>=nr.left-1&&r.right<=nr.right+1)idx=i;});return idx;})()");
    await c.evaluate(win, `document.querySelectorAll('.tab')[${rightPick}].click()`);
    await c.pause(450);
    await c.check(
      win,
      'clicking rightmost visible tab reveals exactly one next tab without leaking the one after',
      `(()=>{const nav=document.querySelector('.tabs'),nr=nav.getBoundingClientRect(),tabs=[...nav.querySelectorAll('.tab')],next=tabs[${rightPick}+1].getBoundingClientRect(),after=tabs[${rightPick}+2].getBoundingClientRect();return next.right<=nr.right+1.5 && after.left>=nr.right-1.5})()`,
    );
    const leftPick = await c.evaluate<number>(win, "(()=>{const nav=document.querySelector('.tabs'),nr=nav.getBoundingClientRect(),tabs=[...nav.querySelectorAll('.tab')];return tabs.findIndex(t=>{const r=t.getBoundingClientRect();return r.left>=nr.left-1&&r.right<=nr.right+1;});})()");
    await c.evaluate(win, `document.querySelectorAll('.tab')[${leftPick}].click()`);
    await c.pause(450);
    await c.check(
      win,
      'clicking leftmost visible tab reveals exactly one previous tab without leaking the one before',
      `(()=>{const nav=document.querySelector('.tabs'),nr=nav.getBoundingClientRect(),tabs=[...nav.querySelectorAll('.tab')],prev=tabs[${leftPick}-1].getBoundingClientRect(),before=tabs[${leftPick}-2].getBoundingClientRect();return prev.left>=nr.left-1.5 && before.right<=nr.left+1.5})()`,
    );
    await c.snapshot(win,'tabbar-overflow-fixed-actions');
    for(const scale of [1.25,1.5]){win.webContents.setZoomFactor(scale);await c.pause(150);await c.check(win,'scaled tabs retain height and controls '+scale,"(()=>{const row=document.querySelector('.tabbar'),nav=document.querySelector('.tabs'),r=row.getBoundingClientRect(),s=document.querySelector('.tab-settings').getBoundingClientRect();return nav.scrollHeight<=nav.clientHeight+1&&Math.abs(s.right-(r.right-8))<2&&[...nav.querySelectorAll('.tab')].every(t=>Math.abs(t.getBoundingClientRect().height-32)<1)})()");}
    win.webContents.setZoomFactor(priorZoom);await c.pause(150);
    dialog.showOpenDialog=(async()=>({canceled:false,filePaths:[extra]})) as typeof realOpen;await c.click(win,'.tab-add-file');await c.check(win,'docked add button actually appends a file',"document.querySelectorAll('.tab').length===19&&document.querySelector('.tab.active').textContent.includes('tabbar-new-file')");dialog.showOpenDialog=realOpen;
    win.setContentSize(1000,620);await c.evaluate(win,"[...document.querySelectorAll('.tab-close')].slice(0,15).forEach(button=>button.click())");await c.check(win,'closing tabs restores inline add without a scrollbar',"document.querySelectorAll('.tab').length===4&&!document.querySelector('.tabbar').classList.contains('has-overflow')&&!!document.querySelector('.tabs .tab-add-file')");
    await c.check(win,'inline add immediately follows last tab while settings stay right',"(()=>{const tabs=[...document.querySelectorAll('.tab')],last=tabs.at(-1).getBoundingClientRect(),add=document.querySelector('.tab-add-file').getBoundingClientRect(),setting=document.querySelector('.tab-settings').getBoundingClientRect(),row=document.querySelector('.tabbar').getBoundingClientRect();return add.left>=last.right&&add.left-last.right<=12&&Math.abs(setting.right-(row.right-8))<2})()");await c.snapshot(win,'tabbar-inline-add');
    win.setContentSize(720,620);await c.check(win,'shrinking switches add to fixed position',"document.querySelector('.tabbar').classList.contains('has-overflow')&&!!document.querySelector('.tab-actions .tab-add-file')");win.setContentSize(1000,620);await c.check(win,'widening restores inline add without oscillation',"!document.querySelector('.tabbar').classList.contains('has-overflow')&&!!document.querySelector('.tabs .tab-add-file')");
    await c.click(win,'.tab-settings');await c.check(win,'gear button opens settings in the preview window',"!!document.querySelector('.settings-panel')||!!document.querySelector('[role=dialog]')");
    const pdf=(await c.program.openPaths([c.fixture('document.pdf'),c.fixture('text.txt')],'tabs'))[0];try{await c.check(pdf,'tabbed PDF is ready for chrome visibility checks',"!!document.querySelector('.pdf-page canvas')&&document.querySelector('.pdf-page canvas').width>0");await c.check(pdf,'PDF uses shared fullscreen only',"!document.querySelector('.pdf-present')&&document.querySelector('.tab-settings').getClientRects().length>0");}finally{c.close(pdf);}
  }finally{dialog.showOpenDialog=realOpen;win.webContents.setZoomFactor(priorZoom);c.home.webContents.setZoomFactor(priorZoom);c.program.updateSettings({maximizePreview:priorMax});c.close(win);}
}
