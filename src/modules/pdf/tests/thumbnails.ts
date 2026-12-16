import type {Suite} from '../../../../tests/context';
import assert from 'node:assert/strict';
import {longFixture} from './longFixture';

const suite:Suite = async c => {
  longFixture(c.fixture('thumbs-mixed.pdf'));
  const win=await c.open('thumbs-mixed.pdf');
  win.unmaximize();win.setSize(1000,700);
  await c.click(win,'.pdf-nav-toggle');
  await c.click(win,'.pdf-nav-tab','缩略图');
  const firstPainted=`(()=>{const canvas=document.querySelector('.thumb[data-page="1"].thumb-painted canvas');if(!canvas?.width||!canvas.height)return false;const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>200&&pixels[i]<80&&pixels[i+2]>140)return true;return false})()`;
  await c.check(win,'first thumbnail has real document pixels',firstPainted);
  await c.check(win,'virtual thumbnail spacer includes full row height',`(()=>{const host=document.querySelector('.pdf-thumbs'),rows=[...host.querySelectorAll('.thumb')],last=Number(rows.at(-1)?.dataset.page),pad=host.lastElementChild;return pad?.classList.contains('thumb-pad')&&Math.abs(parseFloat(pad.style.height)-(80-last)*(Math.round(112*1.32)+42))<2})()`);
  await c.check(win,'thumbnail canvas is not squashed by its card',`[...document.querySelectorAll('.thumb.thumb-painted canvas')].every(canvas=>Math.abs(canvas.getBoundingClientRect().height-parseFloat(canvas.style.height))<1)`);
  await c.evaluate(win,"(()=>{const host=document.querySelector('.pdf-thumbs'),row=host.querySelector('.thumb[data-page=\"3\"]');host.scrollTop+=row.getBoundingClientRect().top-host.getBoundingClientRect().bottom+40})()");
  await c.pause(400);
  const beforeClick=await c.evaluate<number>(win,"document.querySelector('.pdf-thumbs').scrollTop");
  await c.click(win,'.thumb[data-page="3"]');
  await c.check(win,'partially visible thumbnail selects its PDF page',"document.querySelector('.page-nav input').value==='3'");
  await c.pause(500);
  assert.ok(Math.abs(await c.evaluate<number>(win,"document.querySelector('.pdf-thumbs').scrollTop")-beforeClick)<1,'clicking a visible thumbnail must not reposition its list');
  c.pass('clicking an edge thumbnail keeps the sidebar scroll position');
  win.show();win.focus();win.webContents.debugger.attach('1.3');
  try{
    const point=await c.evaluate<{x:number;y:number;top:number}>(win,"(()=>{const host=document.querySelector('.pdf-thumbs'),row=host.querySelector('.thumb[data-page=\"2\"]'),r=row.getBoundingClientRect(),h=host.getBoundingClientRect();return {x:r.left+r.width/2,y:(Math.max(r.top,h.top)+Math.min(r.bottom,h.bottom))/2,top:host.scrollTop}})()");
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:point.x,y:point.y});
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.x,y:point.y});
    await c.check(win,'native thumbnail click selects and focuses without browser autoscroll',"document.querySelector('.page-nav input').value==='2'&&document.activeElement?.dataset.page==='2'");
    await c.pause(400);assert.ok(Math.abs(await c.evaluate<number>(win,"document.querySelector('.pdf-thumbs').scrollTop")-point.top)<1,'native pointer focus must not scroll the sidebar');
    await c.evaluate(win,"document.querySelector('.thumb[data-page=\"3\"]').dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true}))");
    await c.check(win,'Space selects a thumbnail without scrolling its list',`document.querySelector('.page-nav input').value==='3'&&Math.abs(document.querySelector('.pdf-thumbs').scrollTop-${point.top})<1`);
    await c.click(win,'.thumb[data-page="2"]');await c.click(win,'.thumb[data-page="3"]');
    await c.pause(300);assert.ok(Math.abs(await c.evaluate<number>(win,"document.querySelector('.pdf-thumbs').scrollTop")-point.top)<1,'repeated thumbnail clicks must not accumulate sidebar scrolling');
  }finally{win.webContents.debugger.detach();}
  await c.evaluate(win,"(()=>{const p=document.querySelector('.page-nav input');p.value='40';p.dispatchEvent(new Event('change',{bubbles:true}))})()");
  await c.check(win,'distant current thumbnail is painted',"document.querySelector('.thumb[data-page=\"40\"].thumb-painted canvas')?.width>0");
  const anchor=await c.evaluate<{page:number;fraction:number}>(win,"(()=>{const host=document.querySelector('.pdf-thumbs'),top=host.getBoundingClientRect().top,row=[...host.querySelectorAll('.thumb')].find(row=>row.getBoundingClientRect().bottom>top);const r=row.getBoundingClientRect();return {page:Number(row.dataset.page),fraction:(top-r.top)/r.height}})()");
  await c.evaluate(win,"(()=>{const handle=document.querySelector('.pdf-nav-resizer');for(let i=0;i<7;i++)handle.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))})()");
  await c.pause(500);
  await c.check(win,'widening thumbnails retains the page at the sidebar scroll anchor',`(()=>{const row=document.querySelector('.thumb[data-page="${anchor.page}"]');if(!row)return false;const r=row.getBoundingClientRect(),top=document.querySelector('.pdf-thumbs').getBoundingClientRect().top;return Math.abs((top-r.top)/r.height-${anchor.fraction})<.03})()`);
  win.show();win.focus();win.webContents.debugger.attach('1.3');
  try{
    const point=await c.evaluate<{x:number;y:number}>(win,"(()=>{const r=document.querySelector('.pdf-nav-resizer').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    for(const delta of [16,32,48]){
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:point.x+delta,y:point.y});
      await c.check(win,'dragging sidebar preserves its visible thumbnail anchor '+delta,`(()=>{const row=document.querySelector('.thumb[data-page="${anchor.page}"]');if(!row)return false;const r=row.getBoundingClientRect(),host=document.querySelector('.pdf-thumbs'),top=host.getBoundingClientRect().top;return Math.abs((top-r.top)/r.height-${anchor.fraction})<.03&&host.scrollWidth<=host.clientWidth+1})()`);
    }
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.x+48,y:point.y});
    await c.check(win,'dragged sidebar reaches its full width',"parseFloat(document.querySelector('.pdf-nav').style.width)===320");
  }finally{win.webContents.debugger.detach();}
  await c.evaluate(win,"(()=>{const handle=document.querySelector('.pdf-nav-resizer');for(let i=0;i<10;i++)handle.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}))})()");
  await c.pause(300);
  await c.check(win,'narrowing thumbnails restores the same sidebar anchor',`(()=>{const row=document.querySelector('.thumb[data-page="${anchor.page}"]');if(!row)return false;const r=row.getBoundingClientRect(),top=document.querySelector('.pdf-thumbs').getBoundingClientRect().top;return Math.abs((top-r.top)/r.height-${anchor.fraction})<.03})()`);
  await c.evaluate(win,"document.querySelector('.pdf-thumbs').scrollTop=0");
  await c.check(win,'first thumbnail repaints after returning to top',firstPainted);
  await c.click(win,'.thumb[data-page="1"]');
  await c.check(win,'first thumbnail click returns to first PDF page',"document.querySelector('.page-nav input').value==='1'&&document.querySelector('.pdf-page[data-page=\"0\"] canvas')?.width>0");
  await c.check(win,'renderer responds after clicking first thumbnail',"new Promise(resolve=>setTimeout(()=>resolve(true),150))");
  await c.evaluate(win,"(()=>{const handle=document.querySelector('.pdf-nav-resizer');for(let i=0;i<7;i++)handle.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))})()");
  await c.check(win,'first thumbnail survives size reset',firstPainted);
  await c.click(win,'.pdf-nav-tab','目录');
  await c.click(win,'.pdf-nav-tab','缩略图');
  await c.check(win,'first thumbnail survives navigation tab switch',firstPainted);
  await c.snapshot(win,'pdf-thumbnails-first-page');
  c.close(win);
  const short=await c.open('document.pdf');
  await c.evaluate(short,"(()=>{const p=document.querySelector('.page-nav input');p.value='2';p.dispatchEvent(new Event('change',{bubbles:true}))})()");
  await c.click(short,'.pdf-nav-toggle');
  await c.evaluate(short,`new Promise(resolve=>{[...document.querySelectorAll('.pdf-nav-tab')].find(b=>b.textContent.trim()==='缩略图').click();setTimeout(()=>{document.querySelector('.thumb[data-page="1"]')?.click();resolve(true)},0)})`);
  await c.check(short,'clicking first thumbnail during initial painting keeps navigation responsive',"document.querySelector('.page-nav input').value==='1'&&document.querySelector('.thumb[data-page=\"1\"].thumb-painted canvas')?.width>0");
  await c.check(short,'first thumbnail renders ink on a short text PDF',`(()=>{const canvas=document.querySelector('.thumb[data-page="1"] canvas');const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>200&&pixels[i]<200&&pixels[i+1]<200&&pixels[i+2]<200)return true;return false})()`);
  c.close(short);
};
export default suite;
