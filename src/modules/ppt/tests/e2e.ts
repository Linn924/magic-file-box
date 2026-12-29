import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type { Suite } from "../../../../tests/context";
import { checkContinuous } from "../../../../tests/continuous";
import { setZoom } from "../../../../tests/zoomHelper";
const suite: Suite = async (c) => {
  const markerName='audit-distinct-slides.pptx';
  if(!existsSync(c.fixture(markerName))){
    const zip=await JSZip.loadAsync(readFileSync(c.fixture('presentation.pptx')));
    for(const name of Object.keys(zip.files)){
      const match=name.match(/^ppt\/slides\/slide(\d+)\.xml$/);if(!match)continue;
      const source=await zip.file(name)!.async('string');zip.file(name,source.replace(/<a:t>[^<]*<\/a:t>/g,'<a:t>AUDIT-SLIDE-'+match[1]+'</a:t>'),{date:new Date('2026-01-01T00:00:00Z')});
    }
    writeFileSync(c.fixture(markerName),await zip.generateAsync({type:'nodebuffer'}));
  }
  const markers=await c.open(markerName);
  await setZoom(c,markers,25);
  await c.pause(600);
  const wrong=await c.evaluate(markers,"[...document.querySelector('.slide-host').shadowRoot.querySelectorAll('.slide-page')].filter(page=>page.firstElementChild&&page.textContent.includes('AUDIT-SLIDE-')&&!page.textContent.includes('AUDIT-SLIDE-'+(Number(page.dataset.page)+1))).map(page=>({page:page.dataset.page,text:page.textContent.slice(0,160)}))");
  assert.deepEqual(wrong,[],'concurrent lazy renders must not snapshot another slide');
  const total=await c.evaluate<number>(markers,"Number(document.querySelector('.page-nav input').max)");
  await c.evaluate(markers,`(()=>{const p=document.querySelector('.page-nav input');for(const n of [${total},2]){p.value=String(n);p.dispatchEvent(new Event('change',{bubbles:true}))}})()`);
  await c.check(markers,'latest rapid PPT page request wins',"document.querySelector('.page-nav input').value==='2'");await c.pause(500);assert.equal(await c.evaluate(markers,"document.querySelector('.page-nav input').value"),'2','late older jump cannot overwrite newer navigation');c.close(markers);
  for (const name of ["presentation.pptx", "legacy.ppt"]) {
    const win = await c.open(name);
    await c.check(
      win,
      "PPT pages coexist " + name,
      "document.querySelector('.slide-host').shadowRoot.querySelectorAll('.slide-page').length>=2",
    );
    await c.check(
      win,
      "PPT content survives " + name,
      "document.querySelector('.slide-host').shadowRoot.textContent.length>150",
    );
    // 第 1 页应为已渲染内容（不再是空占位）
    await c.check(
      win,
      "PPT first slide rendered immediately " + name,
      "!document.querySelector('.slide-host').shadowRoot.querySelector('.slide-page:first-of-type').classList.contains('slide-placeholder')",
    );
    // 总页数应全部创建（含占位）- input[max] 是总页数，Shadow DOM 节点数应相等
    await c.check(
      win,
      "PPT all page nodes created " + name,
      "(()=>{const inp=document.querySelector('.page-nav input[type=number]');const total=inp?Number(inp.max):0;const nodes=document.querySelector('.slide-host').shadowRoot.querySelectorAll('.slide-page').length;return total>0&&nodes===total;})()",
    );
    await checkContinuous(c, win, ".slide-scroll");
    await c.snapshot(win, name === "legacy.ppt" ? "ppt-legacy" : "pptx");
    c.close(win);
  }
  const pptTempDir = mkdtempSync(path.join(tmpdir(), 'mfb-ppt-meta-'));
  try {
    const zip = await JSZip.loadAsync(readFileSync(c.fixture('presentation.pptx')));
    for (const fileName of Object.keys(zip.files)) {
      const m = fileName.match(/^ppt\/slides\/slide(\d+)\.xml$/);
      if (!m) continue;
      const source = await zip.file(fileName)!.async('string');
      zip.file(
        fileName,
        source.replace(/<a:t>[^<]*<\/a:t>/g, `<a:t>AUDIT-SLIDE-${m[1]}</a:t>`),
      );
    }
    const pptPath = path.join(pptTempDir, 'nav-search-audit.pptx');
    writeFileSync(pptPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const pptWin = await c.program.openPath(pptPath);
    try {
      await c.check(
        pptWin,
        'PPT nav & search controls ready',
        "document.querySelector('.preview-body')?.dataset.loadPhase === 'ready' && !!document.querySelector('.ppt-nav-toggle') && !!document.querySelector('.ppt-search-toggle')",
      );
      await c.check(
        pptWin,
        'PPT omits notes UI when not needed',
        "!document.querySelector('.ppt-notes-toggle,.ppt-notes-panel')",
      );
      await c.click(pptWin, '.ppt-nav-toggle');
      await c.check(
        pptWin,
        'PPT thumbnail sidebar lists slides without height collapse or overlap',
        "(()=>{const items=[...document.querySelectorAll('.ppt-thumb-item')];if(items.length<2)return false;const r0=items[0].getBoundingClientRect(),r1=items[1].getBoundingClientRect();return r0.height>=60&&r1.height>=60&&r0.bottom<=r1.top+1&&items.every(it=>{const ir=it.getBoundingClientRect(),fr=it.querySelector('.ppt-thumb-frame')?.getBoundingClientRect();return fr&&fr.height>=50&&fr.bottom<=ir.bottom+1&&fr.right<=ir.right+1;});})()",
      );
      await c.evaluate(pptWin, "document.querySelectorAll('.ppt-thumb-item')[1]?.click()");
      await c.check(
        pptWin,
        'clicking PPT thumbnail jumps to target slide',
        "document.querySelector('.page-nav input')?.value === '2'",
      );
      await c.click(pptWin, '.ppt-nav-toggle');
      await c.click(pptWin, '.ppt-search-toggle');
      const searchPpt = async (val: string) =>
        c.evaluate(
          pptWin,
          `(()=>{const i=document.querySelector('.ppt-search-input');i.value=${JSON.stringify(val)};i.dispatchEvent(new Event('input',{bubbles:true}));})()`,
        );
      await searchPpt('AUDIT-SLIDE-2');
      await c.check(
        pptWin,
        'PPT search finds slide body text and navigates to matching slide',
        "document.querySelector('.ppt-search-count')?.textContent.includes('1 /') && document.querySelector('.page-nav input')?.value === '2'",
      );
    } finally {
      c.close(pptWin);
    }
  } finally {
    rmSync(pptTempDir, { recursive: true, force: true });
  }
};
export default suite;
